/** Canonical JSON and per-field merge (AR §5.4; vectors merge.json). */

export interface FieldValue<V = unknown> {
  v: V;
  t: string;
}
export type FieldMap = Record<string, FieldValue>;

function canonString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (c === 0x08) out += "\\b";
    else if (c === 0x0c) out += "\\f";
    else if (c === 0x0a) out += "\\n";
    else if (c === 0x0d) out += "\\r";
    else if (c === 0x09) out += "\\t";
    else if (c < 0x20) out += "\\u" + c.toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + '"';
}

function compareCodePoints(a: string, b: string): number {
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next();
    const y = ib.next();
    if (x.done || y.done) return x.done && y.done ? 0 : x.done ? -1 : 1;
    const d = x.value.codePointAt(0)! - y.value.codePointAt(0)!;
    if (d !== 0) return d;
  }
}

/** Canonical JSON: keys sorted by code point, no whitespace, minimal escaping, non-ASCII unescaped. */
export function canon(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return canonString(v);
  if (typeof v === "number") return Number.isFinite(v) ? JSON.stringify(v) : "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (typeof v === "object") {
    const keys = Object.keys(v as object).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort(compareCodePoints);
    return "{" + keys.map((k) => canonString(k) + ":" + canon((v as Record<string, unknown>)[k])).join(",") + "}";
  }
  return "null";
}

const encoder = new TextEncoder();
function compareUtf8(a: string, b: string): number {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

/** Does `remote` win over `local`? (AR §5.4) */
export function remoteWins(local: FieldValue | undefined, remote: FieldValue): boolean {
  if (!local) return true;
  if (remote.t > local.t) return true;
  if (remote.t < local.t) return false;
  const a = canon(remote.v);
  const b = canon(local.v);
  if (a === b) return false;
  return compareUtf8(a, b) > 0;
}

export interface MergeResult {
  fields: FieldMap;
  /** Fields that stay dirty (sorted). */
  dirty: string[];
  /** Fields that took the remote value (sorted). */
  changed: string[];
  /** deleted.v == false; null if there is no deleted field. */
  visible: boolean | null;
}

/** Per-field merge of a record. Does not mutate its inputs. */
export function mergeRecord(local: FieldMap | null | undefined, localDirty: Iterable<string>, remote: FieldMap): MergeResult {
  const fields: FieldMap = { ...(local ?? {}) };
  const dirty = new Set(localDirty);
  const changed: string[] = [];
  for (const [name, rv] of Object.entries(remote)) {
    if (remoteWins(fields[name], rv)) {
      fields[name] = { v: rv.v, t: rv.t };
      changed.push(name);
      dirty.delete(name);
    }
  }
  const del = fields.deleted;
  return {
    fields,
    dirty: [...dirty].sort(),
    changed: changed.sort(),
    visible: del ? del.v === false : null,
  };
}

/** Values without clocks. */
export function fieldValues(fields: FieldMap): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(fields)) out[k] = f.v;
  return out;
}

/** Highest `wall` (ms) among a record's clocks (for the local `updatedAt`). */
export function maxWall(fields: FieldMap): number {
  let max = 0;
  for (const f of Object.values(fields)) max = Math.max(max, Number(f.t.slice(0, 13)));
  return max;
}
