/** `MemoryLocalStore`: in-memory local store for `SyncEngine` (web and engine tests). */
import type { RecordType } from "../schema/records";
import type { LocalRecord, LocalStore, LocalTx, SpaceSyncState } from "../sync/engine";

const rk = (type: string, id: string) => `${type}\u0000${id}`;
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class MemoryLocalStore implements LocalStore {
  readonly states = new Map<string, SpaceSyncState>();
  readonly records = new Map<string, Map<string, LocalRecord>>();
  readonly blobs = new Map<string, { bytes: Uint8Array; contentType: string }>();

  private space(spaceId: string): Map<string, LocalRecord> {
    let m = this.records.get(spaceId);
    if (!m) this.records.set(spaceId, (m = new Map()));
    return m;
  }

  async getState(spaceId: string): Promise<SpaceSyncState> {
    return { ...(this.states.get(spaceId) ?? { cursor: 0, epoch: null }) };
  }

  async dirtyRecords(spaceId: string, limit: number): Promise<LocalRecord[]> {
    return [...this.space(spaceId).values()].filter((r) => r.dirty.length > 0).slice(0, limit).map(copy);
  }

  async allRecords(spaceId: string): Promise<LocalRecord[]> {
    return [...this.space(spaceId).values()].map(copy);
  }

  async transaction<T>(spaceId: string, fn: (tx: LocalTx) => Promise<T>): Promise<T> {
    const m = this.space(spaceId);
    const working = new Map([...m].map(([k, v]) => [k, v]));
    let state = this.states.get(spaceId);
    const tx: LocalTx = {
      get: (type, id) => {
        const r = working.get(rk(type, id));
        return r ? copy(r) : null;
      },
      put: (rec) => {
        working.set(rk(rec.type, rec.id), copy(rec));
      },
      remove: (type, id) => {
        working.delete(rk(type, id));
      },
      setState: (s) => {
        state = { ...s };
      },
    };
    const out = await fn(tx);
    this.records.set(spaceId, working);
    if (state) this.states.set(spaceId, state);
    return out;
  }

  async readBlob(hash: string) {
    return this.blobs.get(hash) ?? null;
  }

  // ── test utilities ──

  get(spaceId: string, type: RecordType, id: string): LocalRecord | null {
    const r = this.space(spaceId).get(rk(type, id));
    return r ? copy(r) : null;
  }

  put(spaceId: string, rec: LocalRecord): void {
    this.space(spaceId).set(rk(rec.type, rec.id), copy(rec));
  }

  /** Values of the visible records of a type, sorted by id. */
  values(spaceId: string, type: RecordType, includeDeleted = false): Record<string, unknown>[] {
    return [...this.space(spaceId).values()]
      .filter((r) => r.type === type && (includeDeleted || r.fields.deleted?.v !== true))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((r) => ({ id: r.id, ...Object.fromEntries(Object.entries(r.fields).map(([k, f]) => [k, f.v])) }));
  }
}
