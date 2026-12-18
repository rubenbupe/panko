/**
 * `FakeSyncServer`: in-memory sync server with the same rules as the real one (AR §5.3–5.7, `sync/server-rules`).
 * It implements `HttpTransport`, so it plugs straight into `SyncEngine` in web and engine tests.
 */
import type { RecordType } from "../schema/records";
import { validators, issuesOf } from "../schema/index";
import { Hlc, isHlc, parseHlc } from "../sync/hlc";
import { uuidv4, uuidv7 } from "../sync/ids";
import { SyncHttpError, type HttpTransport } from "../sync/engine";
import {
  handleSync,
  serverWrite,
  type Role,
  type SpaceRow,
  type StoredRecord,
  type SyncBackend,
  type SyncRequestBody,
  type SyncResponseBody,
} from "../sync/server-rules";

interface FakeSpace {
  row: SpaceRow;
  records: Map<string, StoredRecord>;
  members: Map<string, Role>;
  blobs: Map<string, { bytes: Uint8Array; contentType: string }>;
}

export interface FakeSyncServerOptions {
  /** Server clock (ms). Date.now by default. */
  now?: () => number;
  maxSkewMs?: number;
  /** Server HLC node. */
  node?: string;
}

const rk = (type: string, id: string) => `${type}\u0000${id}`;

class MemoryBackend implements SyncBackend {
  constructor(private readonly spaces: Map<string, FakeSpace>) {}

  transaction<T>(fn: () => T): T {
    // In-memory transaction: copy of the state, restored on failure.
    const saved = new Map([...this.spaces].map(([id, s]) => [id, { row: { ...s.row }, records: new Map(s.records) }]));
    try {
      return fn();
    } catch (e) {
      for (const [id, s] of saved) {
        const sp = this.spaces.get(id);
        if (sp) {
          sp.row = s.row;
          sp.records = s.records;
        }
      }
      throw e;
    }
  }
  getSpace(spaceId: string): SpaceRow | null {
    const s = this.spaces.get(spaceId);
    return s ? { ...s.row } : null;
  }
  bumpSeq(spaceId: string): number {
    const s = this.spaces.get(spaceId)!;
    s.row.seq += 1;
    return s.row.seq;
  }
  getRecord(spaceId: string, type: RecordType, id: string): StoredRecord | null {
    return this.spaces.get(spaceId)?.records.get(rk(type, id)) ?? null;
  }
  putRecord(spaceId: string, rec: StoredRecord): void {
    this.spaces.get(spaceId)!.records.set(rk(rec.type, rec.id), rec);
  }
  listSince(spaceId: string, cursor: number, limit: number): StoredRecord[] {
    const recs = [...(this.spaces.get(spaceId)?.records.values() ?? [])].filter((r) => r.seq > cursor).sort((a, b) => a.seq - b.seq);
    return recs.slice(0, limit);
  }
  hasSince(spaceId: string, cursor: number): boolean {
    for (const r of this.spaces.get(spaceId)?.records.values() ?? []) if (r.seq > cursor) return true;
    return false;
  }
}

const deepCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class FakeSyncServer implements HttpTransport {
  readonly spaces = new Map<string, FakeSpace>();
  readonly clock: Hlc;
  /** User the transport acts as (`asUser`). */
  userId: string;
  maxSkewMs: number;
  now: () => number;
  /** Received requests (for assertions). */
  readonly log: { spaceId: string; request: SyncRequestBody; response?: SyncResponseBody; error?: SyncHttpError }[] = [];
  /** If set, the next request fails with this error (simulates a network outage/401…). */
  failNext: SyncHttpError | Error | null = null;
  private readonly backend: MemoryBackend;
  private readonly personal = new Map<string, string>();

  constructor(opts: FakeSyncServerOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.maxSkewMs = opts.maxSkewMs ?? 300_000;
    this.clock = new Hlc(opts.node ?? "5e5e5e5e5e5e5e5e");
    this.backend = new MemoryBackend(this.spaces);
    this.userId = "00000000-0000-4000-8000-000000000001";
  }

  /** Creates an empty space with a new epoch. `personalOf` marks the space as that user's personal space. */
  createSpace(opts: { id?: string; members?: Record<string, Role>; personalOf?: string } = {}): string {
    const id = opts.id ?? uuidv7(this.now());
    const members = new Map<string, Role>(Object.entries(opts.members ?? { [this.userId]: "owner" }));
    this.spaces.set(id, { row: { id, epoch: uuidv4(), seq: 0, gcSeq: 0 }, records: new Map(), members, blobs: new Map() });
    if (opts.personalOf) this.personal.set(opts.personalOf, id);
    return id;
  }

  /** Changes the user the transport acts as. */
  asUser(userId: string): this {
    this.userId = userId;
    return this;
  }

  setRole(spaceId: string, userId: string, role: Role | null): void {
    const s = this.space(spaceId);
    if (role) s.members.set(userId, role);
    else s.members.delete(userId);
  }

  epochOf(spaceId: string): string {
    return this.space(spaceId).row.epoch;
  }

  seqOf(spaceId: string): number {
    return this.space(spaceId).row.seq;
  }

  /** Stored state of a record (copy). */
  record(spaceId: string, type: RecordType, id: string): StoredRecord | null {
    const r = this.space(spaceId).records.get(rk(type, id));
    return r ? deepCopy(r) : null;
  }

  records(spaceId: string): StoredRecord[] {
    return [...this.space(spaceId).records.values()].map(deepCopy).sort((a, b) => a.seq - b.seq);
  }

  /** Values (without clocks) of the visible records of a type. */
  values(spaceId: string, type: RecordType, includeDeleted = false): Record<string, unknown>[] {
    return this.records(spaceId)
      .filter((r) => r.type === type && (includeDeleted || r.fields.deleted?.v !== true))
      .map((r) => ({ id: r.id, ...Object.fromEntries(Object.entries(r.fields).map(([k, f]) => [k, f.v])) }));
  }

  /** Server write (like MCP/import). */
  write(spaceId: string, type: RecordType, id: string, values: Record<string, unknown>, updatedBy: string | null = null) {
    const res = serverWrite(this.backend, spaceId, type, id, values, {
      clock: this.clock,
      now: this.now(),
      updatedBy,
      personalSpaceId: this.personalSpaceOf(updatedBy ?? this.userId),
    });
    if (!res.ok) throw new Error(`write rejected: ${JSON.stringify(res.rejection)}`);
    return res.record;
  }

  /** Simulates a space restore/reset: new epoch (clients get epoch_mismatch). */
  resetEpoch(spaceId: string, opts: { keepRecords?: boolean } = {}): void {
    const s = this.space(spaceId);
    s.row.epoch = uuidv4();
    if (!opts.keepRecords) {
      s.records.clear();
      s.row.seq = 0;
      s.row.gcSeq = 0;
    }
  }

  /** Backup of the space (for `restore`). */
  snapshot(spaceId: string): { row: SpaceRow; records: StoredRecord[] } {
    const s = this.space(spaceId);
    return { row: { ...s.row }, records: [...s.records.values()].map(deepCopy) };
  }

  /** Restores a backup (same epoch, lower seq → clients that are ahead get cursor_ahead). */
  restore(spaceId: string, snap: { row: SpaceRow; records: StoredRecord[] }): void {
    const s = this.space(spaceId);
    s.row = { ...snap.row };
    s.records = new Map(snap.records.map((r) => [rk(r.type, r.id), deepCopy(r)]));
  }

  /** Tombstone GC (AR §5.7): purges deleted records with `deleted.t.wall < olderThanMs`; advances gcSeq. */
  purgeTombstones(spaceId: string, olderThanMs: number): number {
    const s = this.space(spaceId);
    let n = 0;
    for (const [k, r] of s.records) {
      const del = r.fields.deleted;
      if (del?.v === true && isHlc(del.t) && parseHlc(del.t).wall < olderThanMs) {
        s.records.delete(k);
        s.row.gcSeq = Math.max(s.row.gcSeq, r.seq);
        n++;
      }
    }
    return n;
  }

  private space(spaceId: string): FakeSpace {
    const s = this.spaces.get(spaceId);
    if (!s) throw new Error(`unknown space: ${spaceId}`);
    return s;
  }

  private personalSpaceOf(userId: string): string | null {
    return this.personal.get(userId) ?? null;
  }

  /** Same as `POST /v1/spaces/{id}/sync`: returns `{status, body}` (useful for vector tests). */
  handle(spaceId: string, request: unknown): { status: number; body: unknown } {
    const v = validators.syncRequest;
    if (!v(request)) {
      const first = issuesOf(v)[0];
      return { status: 400, body: { error: { code: "invalid_request", message: first ? `${first.path || "/"} ${first.message}` : "petición no válida" } } };
    }
    const req = request as SyncRequestBody;
    const s = this.spaces.get(spaceId);
    const role = s?.members.get(this.userId);
    if (!s || !role) return { status: 404, body: { error: { code: "space_not_found", message: "El espacio no existe o ya no eres miembro." } } };
    const res = handleSync(this.backend, spaceId, { ...req, changes: req.changes ?? [] }, {
      userId: this.userId,
      role,
      personalSpaceId: this.personalSpaceOf(this.userId),
      now: this.now(),
      maxSkewMs: this.maxSkewMs,
      clock: this.clock,
    });
    if (!res.ok) return { status: res.error.status, body: { error: { code: res.error.code, message: res.error.message } } };
    return { status: 200, body: deepCopy(res.body) };
  }

  // ── HttpTransport ──

  async sync(spaceId: string, body: SyncRequestBody): Promise<SyncResponseBody> {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    const res = this.handle(spaceId, deepCopy(body));
    if (res.status !== 200) {
      const { code, message } = (res.body as { error: { code: string; message: string } }).error;
      const error = new SyncHttpError(res.status, code, message);
      this.log.push({ spaceId, request: body, error });
      throw error;
    }
    const response = res.body as SyncResponseBody;
    this.log.push({ spaceId, request: body, response });
    return response;
  }

  async headBlob(spaceId: string, hash: string): Promise<boolean> {
    return this.space(spaceId).blobs.has(hash);
  }

  async putBlob(spaceId: string, hash: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const role = this.space(spaceId).members.get(this.userId);
    if (role !== "owner" && role !== "editor") throw new SyncHttpError(403, "forbidden");
    this.space(spaceId).blobs.set(hash, { bytes: bytes.slice(), contentType });
  }

  blobHashes(spaceId: string): string[] {
    return [...this.space(spaceId).blobs.keys()].sort();
  }
}

