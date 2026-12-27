/**
 * Sync server rules (AR §5.3–5.7) on top of an abstract synchronous store. Used by `FakeSyncServer`
 * (@panko/core/testing, in memory) and the real server (SQLite): a single implementation of validation, merge,
 * `seq`s, pagination and cursor/epoch errors.
 */
import { validateRecord } from "../schema/index";
import { RECORD_INFO, cloneJson, isRecordType, type RecordType } from "../schema/records";
import { HLC_ZERO, isHlc, parseHlc, type Hlc } from "./hlc";
import { canon, remoteWins, type FieldMap, type FieldValue } from "./merge";
import { coverHash, mergeCutouts, type CutoutEntry } from "../domain/cutout";

export type Role = "owner" | "editor" | "viewer";
export type RejectionReason =
  | "invalid_record" | "incomplete_record" | "unknown_type" | "unknown_field" | "read_only_field" | "clock_skew" | "forbidden" | "wrong_space";

export interface Rejection {
  type: string;
  id: string;
  reason: RejectionReason;
  fields?: string[];
  detail?: string;
}

export interface RecordMeta {
  createdBy: string | null;
  updatedBy: string | null;
  serverUpdatedAt: number;
}

export interface StoredRecord {
  type: RecordType;
  id: string;
  seq: number;
  fields: FieldMap;
  meta: RecordMeta;
  serverCreatedAt: number;
}

export interface SpaceRow {
  id: string;
  epoch: string;
  seq: number;
  gcSeq: number;
}

export interface SyncBackend {
  transaction<T>(fn: () => T): T;
  getSpace(spaceId: string): SpaceRow | null;
  /** Increments and returns the space's `seq`. */
  bumpSeq(spaceId: string): number;
  getRecord(spaceId: string, type: RecordType, id: string): StoredRecord | null;
  putRecord(spaceId: string, rec: StoredRecord, previous: StoredRecord | null): void;
  /** Records with seq > cursor in ascending order, at most `limit`. */
  listSince(spaceId: string, cursor: number, limit: number): StoredRecord[];
  /** Are there records with seq > cursor? */
  hasSince(spaceId: string, cursor: number): boolean;
}

export interface PushChange {
  type: string;
  id: string;
  fields: Record<string, FieldValue>;
  /** Revision this change restores (only labels the edit history entry; ignored by the merge). */
  restoredFrom?: string;
}

export interface SyncRequestBody {
  cursor: number;
  epoch: string | null;
  limit?: number;
  changes: PushChange[];
}

export interface RecordState {
  type: RecordType;
  id: string;
  seq: number;
  fields: FieldMap;
  meta: RecordMeta;
}

export interface SyncResponseBody {
  spaceId: string;
  epoch: string;
  serverTime: number;
  cursor: number;
  hasMore: boolean;
  accepted: number;
  rejected: Rejection[];
  changes: RecordState[];
}

export interface SyncError {
  status: number;
  code: string;
  message: string;
}

export interface SyncContext {
  userId: string;
  role: Role;
  /** The user's personal space (feedItemState is only valid there). */
  personalSpaceId: string | null;
  now: number;
  maxSkewMs: number;
  /** Server clock: observes every accepted HLC. */
  clock: Hlc;
}

/** Technical fallback texts; the server and the apps show their own translated message for each `code`. */
export const SYNC_ERROR_MESSAGES: Record<string, string> = {
  epoch_mismatch: "The local copy doesn't match the space's current history: a full sync is needed.",
  cursor_ahead: "The server has fewer changes than this device knows about: a full sync is needed.",
  cursor_expired: "This device hasn't synced for too long: the data needs to be reconciled.",
  forbidden: "Read-only access to this space.",
  space_not_found: "The space doesn't exist or you're no longer a member.",
};

const err = (status: number, code: string): SyncError => ({ status, code, message: SYNC_ERROR_MESSAGES[code] ?? code });

export type ChangeOutcome =
  | { ok: false; rejection: Rejection }
  | { ok: true; next: FieldMap; changed: string[]; isNew: boolean };

/** Top-level fields affected by the ajv errors. */
function issueFields(issues: { path: string; keyword: string; message: string }[], params: (Record<string, unknown> | undefined)[]): string[] {
  const out = new Set<string>();
  issues.forEach((i, idx) => {
    const top = i.path.split("/")[1];
    if (top) out.add(top.replace(/~1/g, "/").replace(/~0/g, "~"));
    else if (i.keyword === "required" && params[idx]?.missingProperty) out.add(String(params[idx]!.missingProperty));
  });
  return [...out].sort();
}

/**
 * Evaluates a change against the stored state (steps 1–5 of AR §5.3). `writer: "server"` allows server fields and
 * skips the clock skew check.
 */
export function evaluateChange(
  stored: FieldMap | null,
  change: PushChange,
  opts: {
    writer: "client" | "server";
    now: number;
    maxSkewMs: number;
    isPersonalSpace: boolean;
    /** A fresh server clock, newer than the change's: stamps a value the server merged (see recipe `cutouts`). */
    stamp?: () => string;
  },
): ChangeOutcome {
  const reject = (reason: RejectionReason, fields?: string[], detail?: string): ChangeOutcome => ({
    ok: false,
    rejection: { type: change.type, id: change.id, reason, ...(fields ? { fields } : {}), ...(detail ? { detail } : {}) },
  });
  if (!isRecordType(change.type)) return reject("unknown_type");
  const type = change.type;
  if (type === "feedItemState" && !opts.isPersonalSpace) return reject("wrong_space");
  const info = RECORD_INFO[type];
  const names = Object.keys(change.fields);
  const unknown = names.filter((f) => !info.fields.includes(f)).sort();
  if (unknown.length) return reject("unknown_field", unknown);
  if (opts.writer === "client") {
    const ro = names.filter((f) => info.serverFields.includes(f)).sort();
    if (ro.length) return reject("read_only_field", ro);
    const limit = opts.now + opts.maxSkewMs;
    for (const f of names) {
      const wall = parseHlc(change.fields[f]!.t).wall;
      if (wall > limit) return reject("clock_skew", undefined, `hlc ${Math.round((wall - opts.now) / 1000)} s por delante`);
    }
  }
  const isNew = stored === null;
  const next: FieldMap = { ...(stored ?? {}) };
  const changed: string[] = [];
  for (const f of names) {
    const rv = change.fields[f]!;
    if (remoteWins(next[f], rv)) {
      next[f] = { v: rv.v, t: rv.t };
      changed.push(f);
    }
  }
  // A recipe's `cutouts` is a list several writers add to (each device, the server's AI): merged entry by entry instead
  // of last-writer-wins, so a device that was offline can't drop an AI result written meanwhile (or lose its own).
  // When the merge differs from what the writer sent, it gets a fresh server clock so the writer takes it on its pull.
  const storedCutouts = stored?.cutouts;
  const sentCutouts = change.fields.cutouts;
  if (type === "recipe" && storedCutouts && sentCutouts && opts.stamp) {
    const cover = coverHash({ images: next.images?.v as { hash?: string | null }[] | undefined });
    const merged = mergeCutouts(storedCutouts.v as CutoutEntry[] | null, sentCutouts.v as CutoutEntry[] | null, cover);
    const current = canon(next.cutouts!.v);
    if (canon(merged) !== current) {
      next.cutouts = { v: merged, t: opts.stamp() };
      if (!changed.includes("cutouts")) changed.push("cutouts");
    }
  }
  if (isNew) {
    const missing = info.requiredWithoutDefault.filter((f) => !(f in next));
    if (missing.length) return reject("incomplete_record", missing);
    for (const f of info.fields) {
      if (!(f in next) && f in info.defaults) next[f] = { v: cloneJson(info.defaults[f]), t: HLC_ZERO };
    }
  }
  const values: Record<string, unknown> = {};
  for (const [k, fv] of Object.entries(next)) values[k] = fv.v;
  const result = validateRecord(type, values);
  if (!result.ok) {
    const fields = issueFields(result.issues, result.issues.map(() => undefined));
    const first = result.issues[0];
    return reject("invalid_record", fields.length ? fields : undefined, first ? `${first.path || "/"} ${first.message}` : undefined);
  }
  return { ok: true, next, changed, isNew };
}

function toState(r: StoredRecord): RecordState {
  return { type: r.type, id: r.id, seq: r.seq, fields: r.fields, meta: r.meta };
}

/** Writes an already evaluated change: new `seq`, meta and persistence. Returns the stored record or null if nothing changed. */
function commit(
  backend: SyncBackend,
  spaceId: string,
  change: PushChange,
  outcome: Extract<ChangeOutcome, { ok: true }>,
  previous: StoredRecord | null,
  updatedBy: string | null,
  now: number,
): StoredRecord | null {
  if (outcome.changed.length === 0 && !outcome.isNew) return null;
  if (outcome.changed.length === 0 && outcome.isNew) {
    // New record whose fields match the defaults: it is stored anyway.
  }
  const seq = backend.bumpSeq(spaceId);
  const rec: StoredRecord = {
    type: change.type as RecordType,
    id: change.id,
    seq,
    fields: outcome.next,
    meta: {
      createdBy: previous ? previous.meta.createdBy : updatedBy,
      updatedBy,
      serverUpdatedAt: now,
    },
    serverCreatedAt: previous?.serverCreatedAt ?? now,
  };
  backend.putRecord(spaceId, rec, previous);
  return rec;
}

/** `POST /v1/spaces/{spaceId}/sync` (AR §5.5) on a backend. The body is already validated against the schema. */
export function handleSync(
  backend: SyncBackend,
  spaceId: string,
  body: SyncRequestBody,
  ctx: SyncContext,
): { ok: true; body: SyncResponseBody; written: StoredRecord[] } | { ok: false; error: SyncError } {
  return backend.transaction(() => {
    const space = backend.getSpace(spaceId);
    if (!space) return { ok: false as const, error: err(404, "space_not_found") };
    if (body.epoch !== null && body.epoch !== space.epoch) return { ok: false as const, error: err(409, "epoch_mismatch") };
    if (body.epoch === null && body.cursor > 0) return { ok: false as const, error: err(409, "epoch_mismatch") };
    if (body.cursor > space.seq) return { ok: false as const, error: err(409, "cursor_ahead") };
    if (body.cursor > 0 && body.cursor < space.gcSeq) return { ok: false as const, error: err(410, "cursor_expired") };
    if (body.changes.length > 0 && ctx.role === "viewer") return { ok: false as const, error: err(403, "forbidden") };

    let accepted = 0;
    const rejected: Rejection[] = [];
    const written: StoredRecord[] = [];
    for (const change of body.changes) {
      const id = change.id.toLowerCase();
      const typed = isRecordType(change.type) ? change.type : null;
      const previous = typed ? backend.getRecord(spaceId, typed, id) : null;
      const outcome = evaluateChange(previous?.fields ?? null, { ...change, id }, {
        writer: "client",
        now: ctx.now,
        maxSkewMs: ctx.maxSkewMs,
        isPersonalSpace: spaceId === ctx.personalSpaceId,
        stamp: () => {
          for (const f of Object.values(change.fields)) if (isHlc(f.t)) ctx.clock.observe(f.t);
          return ctx.clock.now(ctx.now);
        },
      });
      if (!outcome.ok) {
        rejected.push(outcome.rejection);
        continue;
      }
      accepted++;
      for (const f of Object.values(change.fields)) if (isHlc(f.t)) ctx.clock.observe(f.t);
      const rec = commit(backend, spaceId, { ...change, id }, outcome, previous, ctx.userId, ctx.now);
      if (rec) written.push(rec);
    }
    const limit = Math.min(1000, Math.max(1, body.limit ?? 500));
    const rows = backend.listSince(spaceId, body.cursor, limit);
    const cursor = rows.length ? rows[rows.length - 1]!.seq : body.cursor;
    const after = backend.getSpace(spaceId)!;
    return {
      ok: true as const,
      written,
      body: {
        spaceId,
        epoch: after.epoch,
        serverTime: ctx.now,
        cursor,
        hasMore: backend.hasSince(spaceId, cursor),
        accepted,
        rejected,
        changes: rows.map(toState),
      },
    };
  });
}

export interface ServerWriteResult {
  ok: boolean;
  record: StoredRecord | null;
  rejection?: Rejection;
}

/**
 * Server write (MCP, import with `save`, feeds, migrations): same steps as a push, with an HLC from the server
 * clock and `updatedBy` = the user on whose behalf it acts (or null). `values` = fields to write (partial).
 */
export function serverWrite(
  backend: SyncBackend,
  spaceId: string,
  type: RecordType,
  id: string,
  values: Record<string, unknown>,
  opts: { clock: Hlc; now: number; updatedBy: string | null; personalSpaceId?: string | null; hlc?: string },
): ServerWriteResult {
  return backend.transaction(() => {
    const t = opts.hlc ?? opts.clock.now(opts.now);
    const fields: Record<string, FieldValue> = {};
    for (const [k, v] of Object.entries(values)) fields[k] = { v, t };
    const previous = backend.getRecord(spaceId, type, id);
    const change = { type, id, fields };
    const outcome = evaluateChange(previous?.fields ?? null, change, {
      writer: "server",
      now: opts.now,
      maxSkewMs: Number.MAX_SAFE_INTEGER,
      isPersonalSpace: opts.personalSpaceId === undefined ? true : spaceId === opts.personalSpaceId,
      stamp: () => opts.clock.now(opts.now),
    });
    if (!outcome.ok) return { ok: false, record: null, rejection: outcome.rejection };
    const rec = commit(backend, spaceId, change, outcome, previous, opts.updatedBy, opts.now);
    return { ok: true, record: rec ?? previous };
  });
}

/** Values of a stored record. */
export function storedValues(r: { fields: FieldMap }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(r.fields)) out[k] = f.v;
  return out;
}
