/**
 * RecordStore: SQLite record store and the only write path (AR §5.3). Implements `@panko/core/sync`'s
 * `SyncBackend`, so the server and `FakeSyncServer` share the rules.
 */
import type { Database } from "bun:sqlite";
import {
  Hlc,
  handleSync,
  randomNodeId,
  serverWrite,
  type FieldMap,
  type SpaceRow,
  type StoredRecord,
  type SyncBackend,
  type SyncContext,
  type SyncRequestBody,
  storedValues,
} from "@panko/core/sync";
import type { RecordType } from "@panko/core/schema";
import { fold } from "@panko/core/domain";
import { getMeta, setMeta } from "./db/index";
import { RevisionStore } from "./revisions";
import { json, parseJson } from "./util";

interface RecordRow {
  space_id: string;
  type: string;
  id: string;
  seq: number;
  deleted: number;
  fields: string;
  clocks: string;
  created_by: string | null;
  updated_by: string | null;
  server_created_at: number;
  server_updated_at: number;
}

function rowToStored(r: RecordRow): StoredRecord {
  const values = parseJson<Record<string, unknown>>(r.fields, {});
  const clocks = parseJson<Record<string, string>>(r.clocks, {});
  const fields: FieldMap = {};
  for (const [k, t] of Object.entries(clocks)) fields[k] = { v: values[k] ?? null, t };
  return {
    type: r.type as RecordType,
    id: r.id,
    seq: r.seq,
    fields,
    meta: { createdBy: r.created_by, updatedBy: r.updated_by, serverUpdatedAt: r.server_updated_at },
    serverCreatedAt: r.server_created_at,
  };
}

export type WriteListener = (spaceId: string, records: StoredRecord[], originDeviceId: string | null) => void;

export class RecordStore implements SyncBackend {
  readonly clock: Hlc;
  private listeners: WriteListener[] = [];
  private inTx = 0;
  private pending = new Map<string, StoredRecord[]>();
  private pendingOrigin: string | null = null;
  /** `restoredFrom` of the changes of the sync push in progress, by `type:id`. */
  private pendingRestored = new Map<string, string>();
  readonly revisions: RevisionStore;

  constructor(readonly db: Database) {
    this.revisions = new RevisionStore(db);
    let node = getMeta(db, "server_node_id");
    if (!node) {
      node = randomNodeId();
      setMeta(db, "server_node_id", node);
    }
    this.clock = new Hlc(node);
    const wall = Number(getMeta(db, "hlc_wall") ?? 0);
    const counter = Number(getMeta(db, "hlc_counter") ?? 0);
    this.clock.wall = wall;
    this.clock.counter = counter;
  }

  onWrite(l: WriteListener): void {
    this.listeners.push(l);
  }

  // ── SyncBackend ──

  transaction<T>(fn: () => T): T {
    if (this.inTx > 0) {
      this.inTx++;
      try {
        return fn();
      } finally {
        this.inTx--;
      }
    }
    this.inTx++;
    let out: T;
    try {
      out = this.db.transaction(() => {
        const r = fn();
        setMeta(this.db, "hlc_wall", String(this.clock.wall));
        setMeta(this.db, "hlc_counter", String(this.clock.counter));
        return r;
      })();
    } catch (e) {
      this.pending.clear();
      this.pendingOrigin = null;
      this.pendingRestored.clear();
      throw e;
    } finally {
      this.inTx--;
    }
    this.pendingRestored.clear();
    const pending = this.pending;
    const origin = this.pendingOrigin;
    this.pending = new Map();
    this.pendingOrigin = null;
    for (const [spaceId, recs] of pending) for (const l of this.listeners) l(spaceId, recs, origin);
    return out;
  }

  getSpace(spaceId: string): SpaceRow | null {
    const r = this.db
      .query<{ id: string; epoch: string; seq: number; gc_seq: number }, [string]>("SELECT id, epoch, seq, gc_seq FROM spaces WHERE id = ?1")
      .get(spaceId);
    return r ? { id: r.id, epoch: r.epoch, seq: r.seq, gcSeq: r.gc_seq } : null;
  }

  bumpSeq(spaceId: string): number {
    return this.db.query<{ seq: number }, [string]>("UPDATE spaces SET seq = seq + 1 WHERE id = ?1 RETURNING seq").get(spaceId)!.seq;
  }

  getRecord(spaceId: string, type: RecordType, id: string): StoredRecord | null {
    const r = this.db.query<RecordRow, [string, string, string]>("SELECT * FROM records WHERE space_id = ?1 AND type = ?2 AND id = ?3").get(spaceId, type, id);
    return r ? rowToStored(r) : null;
  }

  putRecord(spaceId: string, rec: StoredRecord, previous: StoredRecord | null = null): void {
    const values: Record<string, unknown> = {};
    const clocks: Record<string, string> = {};
    for (const [k, f] of Object.entries(rec.fields)) {
      values[k] = f.v;
      clocks[k] = f.t;
    }
    this.db
      .query(
        `INSERT INTO records (space_id, type, id, seq, deleted, fields, clocks, created_by, updated_by, server_created_at, server_updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(space_id, type, id) DO UPDATE SET seq = excluded.seq, deleted = excluded.deleted, fields = excluded.fields,
           clocks = excluded.clocks, updated_by = excluded.updated_by, server_updated_at = excluded.server_updated_at`,
      )
      .run(
        spaceId,
        rec.type,
        rec.id,
        rec.seq,
        values.deleted === true ? 1 : 0,
        json(values),
        json(clocks),
        rec.meta.createdBy,
        rec.meta.updatedBy,
        rec.serverCreatedAt,
        rec.meta.serverUpdatedAt,
      );
    if (rec.type === "recipe" || rec.type === "tag") this.indexRecipe(spaceId, rec, values);
    // Edit history: only writes made by (or on behalf of) a user.
    if (rec.meta.updatedBy) {
      this.revisions.record(spaceId, rec.type, rec.id, previous ? storedValues(previous) : null, values, {
        userId: rec.meta.updatedBy,
        deviceId: this.pendingOrigin,
        now: rec.meta.serverUpdatedAt,
        restoredFrom: this.pendingRestored.get(`${rec.type}:${rec.id}`) ?? null,
      });
    }
    const list = this.pending.get(spaceId) ?? [];
    list.push(rec);
    this.pending.set(spaceId, list);
  }

  listSince(spaceId: string, cursor: number, limit: number): StoredRecord[] {
    return this.db
      .query<RecordRow, [string, number, number]>("SELECT * FROM records WHERE space_id = ?1 AND seq > ?2 ORDER BY seq ASC LIMIT ?3")
      .all(spaceId, cursor, limit)
      .map(rowToStored);
  }

  hasSince(spaceId: string, cursor: number): boolean {
    return !!this.db.query("SELECT 1 FROM records WHERE space_id = ?1 AND seq > ?2 LIMIT 1").get(spaceId, cursor);
  }

  // ── Writes ──

  /** `POST /v1/spaces/{id}/sync`. */
  sync(spaceId: string, body: SyncRequestBody, ctx: Omit<SyncContext, "clock">, originDeviceId: string | null) {
    this.pendingOrigin = originDeviceId;
    for (const ch of body.changes) if (ch.restoredFrom) this.pendingRestored.set(`${ch.type}:${ch.id.toLowerCase()}`, ch.restoredFrom.toLowerCase());
    return handleSync(this, spaceId, body, { ...ctx, clock: this.clock });
  }

  /** Server write (MCP, import, feeds, migrations). */
  write(
    spaceId: string,
    type: RecordType,
    id: string,
    values: Record<string, unknown>,
    opts: { updatedBy: string | null; personalSpaceId?: string | null; hlc?: string; now?: number; restoredFrom?: string | null },
  ) {
    // A restore of an old version (MCP): labels the revision like a sync push with `restoredFrom` does.
    if (opts.restoredFrom) this.pendingRestored.set(`${type}:${id.toLowerCase()}`, opts.restoredFrom.toLowerCase());
    return serverWrite(this, spaceId, type, id, values, { clock: this.clock, now: opts.now ?? Date.now(), updatedBy: opts.updatedBy, personalSpaceId: opts.personalSpaceId, hlc: opts.hlc });
  }

  /** Values of a record (without clocks) or null. */
  values(spaceId: string, type: RecordType, id: string): Record<string, unknown> | null {
    const r = this.db.query<{ fields: string }, [string, string, string]>("SELECT fields FROM records WHERE space_id = ?1 AND type = ?2 AND id = ?3").get(spaceId, type, id);
    return r ? parseJson(r.fields, {}) : null;
  }

  /** Visible records of a type (values). */
  list(spaceId: string, type: RecordType, opts: { includeDeleted?: boolean } = {}): { id: string; values: Record<string, unknown>; seq: number; updatedAt: number }[] {
    return this.db
      .query<{ id: string; fields: string; seq: number; server_updated_at: number }, [string, string, number]>(
        "SELECT id, fields, seq, server_updated_at FROM records WHERE space_id = ?1 AND type = ?2 AND (deleted = 0 OR ?3 = 1)",
      )
      .all(spaceId, type, opts.includeDeleted ? 1 : 0)
      .map((r) => ({ id: r.id, values: parseJson(r.fields, {}), seq: r.seq, updatedAt: r.server_updated_at }));
  }

  // ── FTS ──

  private indexRecipe(spaceId: string, rec: StoredRecord, values: Record<string, unknown>): void {
    if (rec.type === "tag") {
      // Renaming a tag reindexes the recipes that use it.
      const recipes = this.db
        .query<{ id: string; fields: string }, [string, string]>("SELECT id, fields FROM records WHERE space_id = ?1 AND type = 'recipe' AND deleted = 0 AND fields LIKE ?2")
        .all(spaceId, `%${rec.id}%`);
      for (const r of recipes) this.indexRecipeValues(spaceId, r.id, parseJson(r.fields, {}));
      return;
    }
    this.indexRecipeValues(spaceId, rec.id, values);
  }

  indexRecipeValues(spaceId: string, id: string, values: Record<string, unknown>): void {
    this.db.query("DELETE FROM recipes_fts WHERE space_id = ?1 AND id = ?2").run(spaceId, id);
    if (values.deleted === true) return;
    const ingredients = ((values.ingredients as { items: { name?: string | null; text: string }[] }[] | undefined) ?? [])
      .flatMap((s) => s.items.map((i) => i.name || i.text))
      .join(" ");
    const tagIds = (values.tagIds as string[] | undefined) ?? [];
    const tags = tagIds
      .map((t) => this.values(spaceId, "tag", t))
      .filter((t): t is Record<string, unknown> => !!t && t.deleted !== true)
      .map((t) => String(t.name ?? ""))
      .join(" ");
    this.db
      .query("INSERT INTO recipes_fts (space_id, id, title, ingredients, tags, summary, notes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
      .run(spaceId, id, String(values.title ?? ""), ingredients, tags, String(values.summary ?? ""), String(values.notes ?? ""));
  }

  /** FTS5 search (AR §6.10). */
  search(spaceId: string, q: string, limit: number, offset: number): { id: string; score: number }[] {
    const terms = fold(q)
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter(Boolean);
    if (!terms.length) return [];
    const match = terms.map((t, i) => (i === terms.length - 1 ? `"${t}"*` : `"${t}"`)).join(" ");
    return this.db
      .query<{ id: string; score: number }, [string, string, number, number]>(
        `SELECT id, -bm25(recipes_fts, 0, 0, 4.0, 2.0, 2.0, 1.0, 1.0) AS score FROM recipes_fts
         WHERE recipes_fts MATCH ?2 AND space_id = ?1 ORDER BY score DESC, id LIMIT ?3 OFFSET ?4`,
      )
      .all(spaceId, match, limit, offset);
  }
}
