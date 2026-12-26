/**
 * Edit history of records (`record_revisions`). Written from `RecordStore.putRecord` inside the sync/server-write
 * transaction; read by `GET /v1/spaces/{id}/records/{type}/{recordId}/revisions[/{revisionId}]`.
 *
 * - One revision per edit session: edits by the same user within `COALESCE_MS` are merged into the latest
 *   revision (union of `changed`, oldest `before`, newest `after`). Lifecycle revisions (`created`, `deleted`,
 *   `restored`) and restores (`restoredFrom`) are never merged into, nor merged with.
 * - `snapshot` (every field after the change) on creation and every `SNAPSHOT_EVERY`th revision, so any version is
 *   rebuilt from the nearest older snapshot plus `after` diffs (or, if pruning left none, backwards from the current
 *   record with `before` diffs).
 * - No retention: revisions are never pruned (they only go away with the record itself, see migration 003).
 */
import type { Database } from "bun:sqlite";
import type { RecordType } from "@panko/core/schema";
import { uuidv7 } from "@panko/core/sync";
import { json, parseJson } from "./util";

/** Record types with history. */
export const REVISIONED_TYPES: ReadonlySet<string> = new Set<RecordType>(["recipe"]);

/**
 * Bookkeeping / view-state fields that never produce a revision and are left out of `before`, `after` and the
 * reconstructed `fields`. `deleted` is handled as the `deleted` / `restored` lifecycle markers.
 */
export const REVISION_IGNORED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  recipe: ["createdAt", "isFavorite", "cutouts"],
};

/** Pseudo field names in `changed` for lifecycle events. */
export const LIFECYCLE = ["created", "deleted", "restored"] as const;

export const COALESCE_MS = 10 * 60_000;
export const SNAPSHOT_EVERY = 10;

type Values = Record<string, unknown>;

interface RevisionRow {
  id: string;
  space_id: string;
  type: string;
  record_id: string;
  user_id: string;
  device_id: string | null;
  created_at: number;
  updated_at: number;
  changed: string;
  before: string;
  after: string;
  snapshot: string | null;
  restored_from: string | null;
}

type ListedRow = RevisionRow & { user_name: string | null; device_name: string | null };

export interface RevisionItem {
  id: string;
  createdAt: number;
  updatedAt: number;
  user: { id: string; name: string | null };
  device: { id: string; name: string } | null;
  changed: string[];
  restoredFrom: string | null;
}

/** JSON with sorted object keys: value equality regardless of key order. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Values)[k]])) : x,
  );
}
const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);

export class RevisionStore {
  constructor(private readonly db: Database) {}

  /** Visible fields of a reconstructed version (without bookkeeping, view state or the tombstone). */
  static visibleFields(type: string, values: Values): Values {
    const skip = new Set([...(REVISION_IGNORED_FIELDS[type] ?? []), "deleted"]);
    return Object.fromEntries(Object.entries(values).filter(([k]) => !skip.has(k)));
  }

  /** Records a change of a record (`prev` = null on creation). No-op for types without history and no-op writes. */
  record(
    spaceId: string,
    type: string,
    recordId: string,
    prev: Values | null,
    next: Values,
    opts: { userId: string; deviceId: string | null; now: number; restoredFrom?: string | null },
  ): void {
    if (!REVISIONED_TYPES.has(type)) return;
    const ignored = new Set(REVISION_IGNORED_FIELDS[type] ?? []);
    const before: Values = {};
    const after: Values = {};
    let marker: (typeof LIFECYCLE)[number] | null = null;
    const diff: string[] = [];
    if (prev === null) {
      marker = "created";
    } else {
      const wasDeleted = prev.deleted === true;
      const isDeleted = next.deleted === true;
      if (wasDeleted !== isDeleted) {
        marker = isDeleted ? "deleted" : "restored";
        before.deleted = wasDeleted;
        after.deleted = isDeleted;
      }
      const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
      for (const k of keys) {
        if (k === "deleted" || ignored.has(k) || same(prev[k], next[k])) continue;
        diff.push(k);
        before[k] = prev[k] ?? null;
        after[k] = next[k] ?? null;
      }
      if (!marker && diff.length === 0) return;
    }
    const changed = marker ? [marker, ...diff] : diff;
    const restoredFrom = opts.restoredFrom && this.belongs(spaceId, type, recordId, opts.restoredFrom) ? opts.restoredFrom : null;
    const now = opts.now;
    const latest = this.db
      .query<RevisionRow, [string, string, string]>(
        "SELECT * FROM record_revisions WHERE space_id = ?1 AND type = ?2 AND record_id = ?3 ORDER BY created_at DESC LIMIT 1",
      )
      .get(spaceId, type, recordId);

    const latestChanged = latest ? parseJson<string[]>(latest.changed, []) : [];
    const coalesce =
      !!latest &&
      !marker &&
      !restoredFrom &&
      latest.restored_from === null &&
      latest.user_id === opts.userId &&
      now - latest.updated_at < COALESCE_MS &&
      now >= latest.updated_at - COALESCE_MS &&
      !latestChanged.some((c) => (LIFECYCLE as readonly string[]).includes(c));

    if (coalesce && latest) {
      const mergedBefore = parseJson<Values>(latest.before, {});
      const mergedAfter = parseJson<Values>(latest.after, {});
      const mergedChanged = [...latestChanged];
      for (const k of diff) {
        if (!mergedChanged.includes(k)) mergedChanged.push(k);
        if (!(k in mergedBefore)) mergedBefore[k] = before[k];
        mergedAfter[k] = after[k];
      }
      this.db
        .query(
          `UPDATE record_revisions SET updated_at = ?2, device_id = COALESCE(?3, device_id), changed = ?4, before = ?5, after = ?6,
             snapshot = CASE WHEN snapshot IS NULL THEN NULL ELSE ?7 END WHERE id = ?1`,
        )
        .run(latest.id, Math.max(now, latest.updated_at), opts.deviceId, json(mergedChanged), json(mergedBefore), json(mergedAfter), json(next));
    } else {
      // created_at strictly increasing per record: it is the chronological order and the list cursor.
      const createdAt = latest ? Math.max(now, latest.created_at + 1) : now;
      const snap = this.db
        .query<{ last: number | null; n: number }, [string, string, string]>(
          `SELECT (SELECT MAX(created_at) FROM record_revisions WHERE space_id = ?1 AND type = ?2 AND record_id = ?3 AND snapshot IS NOT NULL) AS last,
                  (SELECT COUNT(*) FROM record_revisions WHERE space_id = ?1 AND type = ?2 AND record_id = ?3
                     AND created_at > COALESCE((SELECT MAX(created_at) FROM record_revisions WHERE space_id = ?1 AND type = ?2 AND record_id = ?3 AND snapshot IS NOT NULL), -1)) AS n`,
        )
        .get(spaceId, type, recordId)!;
      const withSnapshot = marker === "created" || snap.last === null || snap.n >= SNAPSHOT_EVERY - 1;
      this.db
        .query(
          `INSERT INTO record_revisions (id, space_id, type, record_id, user_id, device_id, created_at, updated_at, changed, before, after, snapshot, restored_from)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?9, ?10, ?11, ?12)`,
        )
        .run(
          uuidv7(now),
          spaceId,
          type,
          recordId,
          opts.userId,
          opts.deviceId,
          createdAt,
          json(changed),
          json(before),
          json(after),
          withSnapshot ? json(next) : null,
          restoredFrom,
        );
    }
  }

  private belongs(spaceId: string, type: string, recordId: string, revisionId: string): boolean {
    return !!this.db
      .query("SELECT 1 FROM record_revisions WHERE id = ?1 AND space_id = ?2 AND type = ?3 AND record_id = ?4")
      .get(revisionId.toLowerCase(), spaceId, type, recordId);
  }

  private static item(r: ListedRow): RevisionItem {
    return {
      id: r.id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      user: { id: r.user_id, name: r.user_name },
      device: r.device_id && r.device_name !== null ? { id: r.device_id, name: r.device_name } : null,
      changed: parseJson<string[]>(r.changed, []),
      restoredFrom: r.restored_from,
    };
  }

  private static readonly SELECT = `SELECT r.*, u.name AS user_name, d.name AS device_name FROM record_revisions r
    LEFT JOIN users u ON u.id = r.user_id LEFT JOIN devices d ON d.id = r.device_id`;

  /** Newest first. `before` = exclusive `created_at` cursor. */
  list(spaceId: string, type: string, recordId: string, opts: { before: number | null; limit: number }): { items: RevisionItem[]; next: number | null } {
    const rows = this.db
      .query<ListedRow, [string, string, string, number, number]>(
        `${RevisionStore.SELECT} WHERE r.space_id = ?1 AND r.type = ?2 AND r.record_id = ?3 AND r.created_at < ?4 ORDER BY r.created_at DESC LIMIT ?5`,
      )
      .all(spaceId, type, recordId, opts.before ?? Number.MAX_SAFE_INTEGER, opts.limit + 1);
    const page = rows.slice(0, opts.limit);
    return { items: page.map(RevisionStore.item), next: rows.length > opts.limit ? page[page.length - 1]!.created_at : null };
  }

  /**
   * One revision with its diff and the record's visible fields as of that revision. `current` = current values of
   * the record (fallback when there is no snapshot at or before the revision).
   */
  get(
    spaceId: string,
    type: string,
    recordId: string,
    revisionId: string,
    current: Values | null,
  ): { revision: RevisionItem; before: Values; after: Values; fields: Values } | null {
    const target = this.db
      .query<ListedRow, [string, string, string, string]>(`${RevisionStore.SELECT} WHERE r.id = ?1 AND r.space_id = ?2 AND r.type = ?3 AND r.record_id = ?4`)
      .get(revisionId.toLowerCase(), spaceId, type, recordId);
    if (!target) return null;
    const where = "space_id = ?1 AND type = ?2 AND record_id = ?3";
    const base = this.db
      .query<{ created_at: number; snapshot: string }, [string, string, string, number]>(
        `SELECT created_at, snapshot FROM record_revisions WHERE ${where} AND created_at <= ?4 AND snapshot IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
      )
      .get(spaceId, type, recordId, target.created_at);
    let state: Values;
    if (base) {
      // Forward: nearest older snapshot + `after` of every later revision up to the target.
      state = parseJson<Values>(base.snapshot, {});
      const diffs = this.db
        .query<{ after: string }, [string, string, string, number, number]>(
          `SELECT after FROM record_revisions WHERE ${where} AND created_at > ?4 AND created_at <= ?5 ORDER BY created_at ASC`,
        )
        .all(spaceId, type, recordId, base.created_at, target.created_at);
      for (const d of diffs) Object.assign(state, parseJson<Values>(d.after, {}));
    } else {
      // No snapshot before it (history recorded after the record existed): backwards from the current record.
      state = { ...(current ?? {}) };
      const diffs = this.db
        .query<{ before: string }, [string, string, string, number]>(
          `SELECT before FROM record_revisions WHERE ${where} AND created_at > ?4 ORDER BY created_at DESC`,
        )
        .all(spaceId, type, recordId, target.created_at);
      for (const d of diffs) Object.assign(state, parseJson<Values>(d.before, {}));
    }
    return {
      revision: RevisionStore.item(target),
      before: parseJson<Values>(target.before, {}),
      after: parseJson<Values>(target.after, {}),
      fields: RevisionStore.visibleFields(type, state),
    };
  }
}
