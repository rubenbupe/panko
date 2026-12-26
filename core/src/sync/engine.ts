/**
 * Client sync engine (AR §5.7–5.8). Independent of storage (`LocalStore`) and network (`HttpTransport`).
 * The web uses it with IndexedDB + fetch; tests with an in-memory store + `FakeSyncServer`.
 */
import type { RecordType } from "../schema/records";
import { Hlc, isHlc, parseHlc } from "./hlc";
import { mergeRecord, type FieldMap, type FieldValue } from "./merge";
import type { RecordMeta, Rejection, SyncRequestBody, SyncResponseBody } from "./server-rules";
import { cutoutBlobs } from "../domain/cutout";

export const SYNC_MAX_SKEW_MS = 300_000;
const MAX_ROUNDS = 50;
const PUSH_BATCH = 1000;
const PULL_LIMIT = 500;
const OFFSET_THRESHOLD_MS = 30_000;

export interface SyncIssue {
  reason: Rejection["reason"];
  fields?: string[];
  detail?: string;
  at: number;
}

export interface LocalRecord {
  type: RecordType;
  id: string;
  fields: FieldMap;
  /** Fields with local changes pending upload. */
  dirty: string[];
  meta?: RecordMeta | null;
  syncIssue?: SyncIssue | null;
}

export interface SpaceSyncState {
  cursor: number;
  epoch: string | null;
}

/** Operations inside a local transaction (may be sync or async). */
export interface LocalTx {
  get(type: RecordType, id: string): LocalRecord | null | Promise<LocalRecord | null>;
  put(rec: LocalRecord): void | Promise<void>;
  remove(type: RecordType, id: string): void | Promise<void>;
  setState(state: SpaceSyncState): void | Promise<void>;
}

export interface LocalStore {
  getState(spaceId: string): Promise<SpaceSyncState>;
  /** Up to `limit` records of the space with a non-empty `dirty`. */
  dirtyRecords(spaceId: string, limit: number): Promise<LocalRecord[]>;
  /** Every record of the space (resyncs). */
  allRecords(spaceId: string): Promise<LocalRecord[]>;
  transaction<T>(spaceId: string, fn: (tx: LocalTx) => Promise<T>): Promise<T>;
  /** Bytes of a local blob (to upload it) or null if missing. */
  readBlob?(hash: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface HttpTransport {
  /** Throws `SyncHttpError` on error responses. */
  sync(spaceId: string, body: SyncRequestBody): Promise<SyncResponseBody>;
  headBlob?(spaceId: string, hash: string): Promise<boolean>;
  putBlob?(spaceId: string, hash: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export type SyncOutcome =
  | { status: "ok"; rounds: number; pushed: number; pulled: number; rejected: Rejection[] }
  | { status: "device_revoked" | "space_gone" | "read_only" | "error"; rounds: number; pushed: number; pulled: number; rejected: Rejection[]; error?: unknown };

export interface SyncEngineOptions {
  store: LocalStore;
  transport: HttpTransport;
  clock: Hlc;
  /** Physical clock (Date.now by default). */
  now?: () => number;
  clockOffsetMs?: number;
  /** Called when the clock state or the offset changes (to persist them). */
  onClockChange?: (clock: Hlc, clockOffsetMs: number) => void;
  /** The space role became viewer (403) or spaces need refreshing. */
  onForbidden?: (spaceId: string) => void;
}

/** Blob hashes referenced by a record (`images[].hash`, `steps[].items[].imageHash`, `cutouts[].hash`/`raw`). */
export function referencedBlobs(rec: { type: string; fields: FieldMap }): string[] {
  const out = new Set<string>();
  const images = rec.fields.images?.v;
  if (Array.isArray(images)) for (const i of images) if (i && typeof i === "object" && typeof (i as { hash?: unknown }).hash === "string") out.add((i as { hash: string }).hash);
  const steps = rec.fields.steps?.v;
  if (Array.isArray(steps))
    for (const s of steps)
      for (const it of ((s as { items?: unknown[] })?.items ?? []) as { imageHash?: unknown }[])
        if (typeof it?.imageHash === "string") out.add(it.imageHash);
  for (const h of cutoutBlobs(rec.fields.cutouts?.v)) out.add(h);
  return [...out];
}

const key = (type: string, id: string) => `${type}\u0000${id}`;

export class SyncEngine {
  readonly store: LocalStore;
  readonly transport: HttpTransport;
  readonly clock: Hlc;
  clockOffsetMs: number;
  private readonly physical: () => number;
  private readonly opts: SyncEngineOptions;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(opts: SyncEngineOptions) {
    this.opts = opts;
    this.store = opts.store;
    this.transport = opts.transport;
    this.clock = opts.clock;
    this.clockOffsetMs = opts.clockOffsetMs ?? 0;
    this.physical = opts.now ?? (() => Date.now());
  }

  /** Corrected physical time. */
  pt(): number {
    return this.physical() + this.clockOffsetMs;
  }

  /** New HLC for a local edit (every field of the edit shares the HLC). */
  stamp(): string {
    const t = this.clock.now(this.pt());
    this.opts.onClockChange?.(this.clock, this.clockOffsetMs);
    return t;
  }

  /**
   * Applies a local edit: only fields whose value changes get the new HLC and become dirty.
   * Returns the resulting record (or the same one if nothing changed).
   */
  static applyEdit(rec: LocalRecord | null, type: RecordType, id: string, values: Record<string, unknown>, t: string): LocalRecord {
    const base: LocalRecord = rec ?? { type, id, fields: {}, dirty: [] };
    const fields: FieldMap = { ...base.fields };
    const dirty = new Set(base.dirty);
    for (const [k, v] of Object.entries(values)) {
      const cur = fields[k];
      if (cur && JSON.stringify(cur.v) === JSON.stringify(v)) continue;
      fields[k] = { v, t };
      dirty.add(k);
    }
    return { ...base, fields, dirty: [...dirty].sort() };
  }

  /** Syncs a space (one mutex per space). */
  syncSpace(spaceId: string): Promise<SyncOutcome> {
    const prev = this.locks.get(spaceId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => this.run(spaceId));
    this.locks.set(spaceId, run);
    return run.finally(() => {
      if (this.locks.get(spaceId) === run) this.locks.delete(spaceId);
    });
  }

  private async run(spaceId: string): Promise<SyncOutcome> {
    let rounds = 0;
    let pushed = 0;
    let pulled = 0;
    let resyncs = 0;
    let readOnly = false;
    let reconcile: Set<string> | null = null;
    const rejectedAll: Rejection[] = [];
    const result = (status: SyncOutcome["status"], error?: unknown): SyncOutcome =>
      ({ status, rounds, pushed, pulled, rejected: rejectedAll, ...(error !== undefined ? { error } : {}) }) as SyncOutcome;

    while (rounds < MAX_ROUNDS) {
      rounds++;
      const state = await this.store.getState(spaceId);
      const dirtyRecs = readOnly ? [] : await this.store.dirtyRecords(spaceId, PUSH_BATCH);
      await this.uploadBlobs(spaceId, dirtyRecs);
      const sent = new Map<string, Record<string, string>>();
      const changes = dirtyRecs.map((r) => {
        const fields: Record<string, FieldValue> = {};
        const clocks: Record<string, string> = {};
        for (const f of r.dirty) {
          const fv = r.fields[f];
          if (!fv) continue;
          fields[f] = { v: fv.v, t: fv.t };
          clocks[f] = fv.t;
        }
        sent.set(key(r.type, r.id), clocks);
        return { type: r.type, id: r.id, fields };
      }).filter((c) => Object.keys(c.fields).length > 0);

      const tSend = this.physical();
      let resp: SyncResponseBody;
      try {
        resp = await this.transport.sync(spaceId, { cursor: state.cursor, epoch: state.epoch, limit: PULL_LIMIT, changes });
      } catch (e) {
        if (!(e instanceof SyncHttpError)) return result("error", e);
        if ((e.code === "epoch_mismatch" || e.code === "cursor_ahead") && resyncs < 3) {
          resyncs++;
          await this.resyncUploadAll(spaceId);
          continue;
        }
        if (e.code === "cursor_expired" && resyncs < 3) {
          resyncs++;
          reconcile = new Set();
          await this.store.transaction(spaceId, async (tx) => tx.setState({ cursor: 0, epoch: null }));
          continue;
        }
        if (e.code === "device_revoked" || e.status === 401) return result("device_revoked", e);
        if (e.code === "space_not_found" || e.status === 404) return result("space_gone", e);
        if (e.code === "forbidden" && !readOnly) {
          readOnly = true;
          this.opts.onForbidden?.(spaceId);
          continue;
        }
        return result("error", e);
      }
      pushed += changes.length;
      pulled += resp.changes.length;
      rejectedAll.push(...resp.rejected);
      const tResp = this.physical();
      const measured = resp.serverTime - (tSend + tResp) / 2;
      this.clockOffsetMs = Math.abs(measured) > OFFSET_THRESHOLD_MS ? Math.round(measured) : 0;

      let skew = false;
      let retry = false;
      await this.store.transaction(spaceId, async (tx) => {
        for (const r of resp.changes) {
          reconcile?.add(key(r.type, r.id));
          const local = await tx.get(r.type, r.id);
          const m = mergeRecord(local?.fields, local?.dirty ?? [], r.fields);
          for (const fv of Object.values(r.fields)) if (isHlc(fv.t)) this.clock.observe(fv.t);
          await tx.put({ type: r.type, id: r.id, fields: m.fields, dirty: m.dirty, meta: r.meta, syncIssue: local?.syncIssue ?? null });
        }
        const rejectedKeys = new Map(resp.rejected.map((j) => [key(j.type, j.id), j]));
        for (const [k, clocks] of sent) {
          if (rejectedKeys.has(k)) continue;
          const [type, id] = k.split("\u0000") as [RecordType, string];
          const local = await tx.get(type, id);
          if (!local) continue;
          const dirty = local.dirty.filter((f) => !(clocks[f] !== undefined && local.fields[f]?.t === clocks[f]));
          if (dirty.length !== local.dirty.length || local.syncIssue) await tx.put({ ...local, dirty, syncIssue: null });
        }
        for (const j of resp.rejected) {
          if (!sent.has(key(j.type, j.id))) continue;
          const local = await tx.get(j.type as RecordType, j.id);
          if (!local) continue;
          switch (j.reason) {
            case "clock_skew":
              skew = true;
              retry = true;
              break;
            case "incomplete_record":
              await tx.put({ ...local, dirty: Object.keys(local.fields).sort() });
              retry = true;
              break;
            default: {
              const affected = new Set(j.fields?.length ? j.fields : local.dirty);
              await tx.put({
                ...local,
                dirty: local.dirty.filter((f) => !affected.has(f)),
                syncIssue: { reason: j.reason, ...(j.fields ? { fields: j.fields } : {}), ...(j.detail ? { detail: j.detail } : {}), at: this.physical() },
              });
              if (j.reason === "forbidden") this.opts.onForbidden?.(spaceId);
            }
          }
        }
        await tx.setState({ cursor: resp.cursor, epoch: resp.epoch });
      });

      if (skew) await this.fixSkew(spaceId, resp.serverTime);
      this.opts.onClockChange?.(this.clock, this.clockOffsetMs);

      if (!resp.hasMore) {
        if (reconcile) {
          await this.finishReconcile(spaceId, reconcile);
          reconcile = null;
          continue;
        }
        const more = readOnly ? [] : await this.store.dirtyRecords(spaceId, 1);
        if (!retry && more.length === 0) return result(readOnly ? "read_only" : "ok");
        if (!retry && more.length > 0 && changes.length === 0) return result("ok");
      }
    }
    return result("ok");
  }

  private async uploadBlobs(spaceId: string, recs: LocalRecord[]): Promise<void> {
    const { readBlob } = this.store;
    const { headBlob, putBlob } = this.transport;
    if (!readBlob || !headBlob || !putBlob) return;
    const hashes = new Set(recs.flatMap((r) => referencedBlobs(r)));
    for (const h of hashes) {
      try {
        const blob = await readBlob.call(this.store, h);
        if (!blob) continue;
        if (await headBlob.call(this.transport, spaceId, h)) continue;
        await putBlob.call(this.transport, spaceId, h, blob.bytes, blob.contentType);
      } catch (e) {
        if (e instanceof SyncHttpError && (e.status === 400 || e.status === 413)) continue;
        throw e;
      }
    }
  }

  /** "Upload everything" resync: every field dirty, cursor 0, epoch null. */
  private async resyncUploadAll(spaceId: string): Promise<void> {
    const all = await this.store.allRecords(spaceId);
    await this.store.transaction(spaceId, async (tx) => {
      for (const r of all) await tx.put({ ...r, dirty: Object.keys(r.fields).sort(), syncIssue: null });
      await tx.setState({ cursor: 0, epoch: null });
    });
  }

  /** End of the "reconcile" resync: deletes non-dirty records not received and marks whole the dirty ones not received. */
  private async finishReconcile(spaceId: string, received: Set<string>): Promise<void> {
    const all = await this.store.allRecords(spaceId);
    await this.store.transaction(spaceId, async (tx) => {
      for (const r of all) {
        if (received.has(key(r.type, r.id))) continue;
        if (r.dirty.length === 0) await tx.remove(r.type, r.id);
        else await tx.put({ ...r, dirty: Object.keys(r.fields).sort() });
      }
    });
  }

  /** After `clock_skew`: resets the clock and re-stamps dirty fields that are too far ahead. */
  private async fixSkew(spaceId: string, serverTime: number): Promise<void> {
    this.clockOffsetMs = serverTime - this.physical();
    this.clock.reset(this.pt());
    const limit = serverTime + SYNC_MAX_SKEW_MS / 2;
    const dirty = await this.store.dirtyRecords(spaceId, Number.MAX_SAFE_INTEGER);
    await this.store.transaction(spaceId, async (tx) => {
      for (const r of dirty) {
        const ahead = r.dirty.filter((f) => r.fields[f] && parseHlc(r.fields[f]!.t).wall > limit);
        if (!ahead.length) continue;
        const t = this.clock.now(this.pt());
        const fields = { ...r.fields };
        for (const f of ahead) fields[f] = { v: fields[f]!.v, t };
        await tx.put({ ...r, fields });
      }
    });
  }
}
