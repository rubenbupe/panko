/** Shared importer functions (docs/IMPORTERS.md §1, §4.3–§4.6; vectors import-common.json). */
import { fold, normalizeTitle, oneLine } from "../domain/text";
import { parseMinutes } from "../domain/time";
import { alternation, DEFAULT_LANGUAGE, mergedLexicon, nutritionLabel, UNITS_DATA, type DurationUnit, type NutritionField } from "../domain/lexicon";
import { uuidv5 } from "../sync/ids";
import { hostOf, type TagColor } from "./rules";
import type { ArchiveFormat, ArchiveRecipe } from "./types";

/** Namespace for the ids of imported recipes without a UUID (§4.4). */
export const NS_IMPORT = "b3a0ab17-c776-49fb-8bb2-d7cb8ce56d52";

export type Json = Record<string, unknown>;
export const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
export const asArray = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const nonEmpty = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : null;
};

// ── Times ──

const NUM = String.raw`\d+(?:[.,]\d+)?`;
let durationRe: RegExp | null = null;
/** Folded duration word or symbol (every lexicon + units.json symbols, all units) → minutes. */
let durationMinutes: Map<string, number> | null = null;

function durationRegex(): RegExp {
  if (!durationRe) {
    const lex = mergedLexicon();
    durationMinutes = new Map();
    for (const [word, unit] of lex.durationWords) durationMinutes.set(word, UNITS_DATA.durations[unit].seconds / 60);
    for (const unit of Object.keys(UNITS_DATA.durations) as DurationUnit[]) {
      for (const s of UNITS_DATA.durations[unit].symbols) durationMinutes.set(s.toLowerCase(), UNITS_DATA.durations[unit].seconds / 60);
    }
    // number (optionally a range: the end counts) and a word, which must be a duration word (checked after).
    durationRe = new RegExp(String.raw`(?:${NUM}\s*(?:-|–|${alternation(lex.rangeWords)})\s*)?(${NUM})\s*(\p{L}+)(?!\p{L})`, "gu");
  }
  return durationRe;
}

const toNumber = (s: string) => Number(s.replace(",", "."));

/** Duration text (ISO 8601 or free-form, ES/EN) → minutes; null if there is no duration (§4.3). */
export function parseDurationText(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const t = text.trim();
  if (!t) return null;
  if (/^p/i.test(t)) {
    const iso = parseMinutes(t);
    if (iso !== null) return iso;
  }
  if (/^\d+([.,]\d+)?$/.test(t)) return Math.trunc(toNumber(t));
  let m = /^(\d+):(\d{2})$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(\d+)\s*h\s*(\d{1,2})$/.exec(t.toLowerCase());
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const f = fold(t);
  let total = 0;
  let found = false;
  for (const mm of f.matchAll(durationRegex())) {
    const factor = durationMinutes!.get(mm[2]!);
    if (factor === undefined) continue;
    found = true;
    total += toNumber(mm[1]!) * factor;
  }
  if (!found) return null;
  return Math.floor(Math.min(total, 366 * 1440));
}

/** prep/cook/total (text) → prep and cook minutes (§4.3 "Times"). */
export function recipeTimes(prep: number | null, cook: number | null, total: number | null): { prepMinutes: number; cookMinutes: number } {
  const p = prep ?? 0;
  let c = cook ?? 0;
  const tt = total ?? 0;
  if (c === 0 && tt > p) c = tt - p;
  return { prepMinutes: p, cookMinutes: c };
}

// ── Servings ──

function servingsFromText(s: string): number {
  for (const m of s.matchAll(/\d+/g)) {
    const n = Number(m[0]);
    if (n >= 1 && n <= 1000) return n;
  }
  return 0;
}

/** Servings from a number, text or array (§4.3). */
export function parseServingsText(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0;
    const n = Math.trunc(value);
    return n >= 1 && n <= 1000 ? n : 0;
  }
  if (typeof value === "string") return servingsFromText(value);
  if (Array.isArray(value)) {
    for (const v of value) {
      if (typeof v === "number") return parseServingsText(v);
      if (typeof v === "string" && /\d/.test(v)) return servingsFromText(v);
    }
  }
  return 0;
}

/** Round half up. */
export const roundHalfUp = (n: number) => Math.floor(n + 0.5);

/** Personal rating → 0–5 (§1). */
export function ratingOf(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.min(5, Math.max(0, roundHalfUp(n)));
}

// ── Dates ──

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

/** `YYYY-MM-DD[THH:MM[:SS[.f]]][Z|±HH:MM|±HHMM]` → ms epoch (no zone = UTC); null if invalid (§4.3). */
export function parseDate(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const m = DATE_RE.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h = "0", mi = "0", s = "0"] = [m[1]!, m[2]!, m[3]!, m[4], m[5], m[6]];
  const Y = Number(y), M = Number(mo), D = Number(d), H = Number(h), MI = Number(mi), S = Number(s);
  if (M < 1 || M > 12 || D < 1 || H > 23 || MI > 59 || S > 59) return null;
  const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, "0")) : 0;
  const base = Date.UTC(Y, M - 1, D, H, MI, S, ms);
  if (new Date(base).getUTCDate() !== D) return null; // February 31st…
  let offset = 0;
  const z = m[8];
  if (z && z.toUpperCase() !== "Z") {
    const zm = /^([+-])(\d{2}):?(\d{2})$/.exec(z)!;
    offset = (zm[1] === "-" ? -1 : 1) * (Number(zm[2]) * 60 + Number(zm[3]));
  }
  return base - offset * 60000;
}

/** Mela date: seconds since 2001-01-01 UTC → ms epoch. */
export function melaDate(n: unknown): number | null {
  return typeof n === "number" && Number.isFinite(n) ? Math.floor((n + 978307200) * 1000) : null;
}

// ── Source ──

const HTTP_RE = /^https?:\/\//i;

/** `sourceURL` = first http(s) candidate; `sourceName` = the name if it is not a URL, otherwise the host (§4.3 "Source"). */
export function source(urlCandidates: unknown[], nameCandidate: unknown): { sourceURL: string | null; sourceName: string | null } {
  let sourceURL: string | null = null;
  for (const c of urlCandidates) {
    const t = typeof c === "string" ? c.trim() : "";
    if (HTTP_RE.test(t)) {
      sourceURL = t;
      break;
    }
  }
  const name = typeof nameCandidate === "string" ? nameCandidate.trim() : "";
  const sourceName = name && !HTTP_RE.test(name) ? name : sourceURL ? (hostOf(sourceURL)?.toLowerCase() ?? null) : null;
  return { sourceURL, sourceName };
}

// ── Nutrition ──

/** Importer nutrition keys (§4.3 order) → lexicon nutrition field whose label is written (sodium is written as salt). */
export const NUTRITION_FIELDS = [
  ["servingSize", "servingSize"],
  ["calories", "calories"],
  ["fat", "fat"],
  ["saturatedFat", "saturatedFat"],
  ["carbohydrate", "carbs"],
  ["sugar", "sugar"],
  ["fiber", "fiber"],
  ["protein", "protein"],
  ["sodium", "salt"],
  ["cholesterol", "cholesterol"],
] as const satisfies readonly (readonly [string, NutritionField])[];
export type NutritionKey = (typeof NUTRITION_FIELDS)[number][0];

/** Nutrition value as text: numbers with a dot and no superfluous zeros. */
export function nutritionValue(v: unknown, clean: (s: string) => string = oneLine): string {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string") return clean(v);
  return "";
}

/** One `Label: value` line per present value, in the order of §4.3, with the labels of `lang` (default: es). */
export function nutritionText(values: Partial<Record<NutritionKey, string>>, lang: string = DEFAULT_LANGUAGE): string {
  return NUTRITION_FIELDS.filter(([k]) => values[k])
    .map(([k, field]) => `${nutritionLabel(field, lang)}: ${values[k]}`)
    .join("\n");
}

// ── Ids ──

const UUID_DASHED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_HEX = /^[0-9a-f]{32}$/i;

/** Source UUID in canonical form (lowercase, with hyphens); null if not a UUID or the nil UUID (§4.4). */
export function sourceUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let s = value.trim().replace(/^urn:uuid:/i, "");
  if (s.startsWith("{") && s.endsWith("}")) s = s.slice(1, -1);
  let hex: string;
  if (UUID_DASHED.test(s)) hex = s.replace(/-/g, "");
  else if (UUID_HEX.test(s)) hex = s;
  else return null;
  hex = hex.toLowerCase();
  if (/^0+$/.test(hex)) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Id of a recipe with a native id: UUID → as is; any other non-empty string → UUIDv5 of format + id (§4.4 steps 1–2). */
export function nativeRecipeId(format: ArchiveFormat, native: unknown): string | null {
  const uuid = sourceUuid(native);
  if (uuid) return uuid;
  const s = typeof native === "string" ? native.trim() : typeof native === "number" && Number.isFinite(native) ? String(native) : "";
  return s ? uuidv5(NS_IMPORT, `${format}\n${s}`) : null;
}

/** Id of a recipe without a native id (§4.4 step 3); `occurrence` > 0 if the key already appeared in the same file. */
export function fallbackRecipeId(format: ArchiveFormat, title: string, sourceURL: string | null, occurrence = 0): string {
  const key = `${format}\n${normalizeTitle(title)}\n${sourceURL ?? ""}`;
  return uuidv5(NS_IMPORT, occurrence > 0 ? `${key}\n${occurrence}` : key);
}

// ── Lines (§4.5) ──

/** Markdown links → text, and no `**`. */
export function stripMarkdown(s: string): string {
  return s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*/g, "");
}

function headerLine(t: string): string | null | undefined {
  if (!t.startsWith("#")) return undefined;
  const h = t.replace(/^#+/, "").replace(/:$/, "").trim();
  return h ? `# ${h}` : null;
}

/** Structural header from the source → `# title` (without a trailing ":"); null if it ends up empty. */
export function sectionHeader(title: string): string | null {
  const h = oneLine(title).replace(/:$/, "").trim();
  return h ? `# ${h}` : null;
}

export function cleanIngredientLine(line: string): string | null {
  const t = oneLine(stripMarkdown(line));
  const h = headerLine(t);
  if (h !== undefined) return h;
  const out = t.replace(/^[-*•·]\s+/u, "");
  return out || null;
}

export function cleanStepLine(line: string): string | null {
  const t = oneLine(stripMarkdown(line));
  const h = headerLine(t);
  if (h !== undefined) return h;
  let out = t;
  // "Paso 3:", "Step 3." — the word must be a step word of some lexicon.
  const step = /^(\p{L}+)\s*\d{1,3}\s*[:.)\-–]?\s*/u.exec(out);
  if (step && mergedLexicon().stepWords.has(fold(step[1]!))) out = out.slice(step[0].length);
  else if (/^\d{1,3}\s*[.)]\s+/.test(out)) out = out.replace(/^\d{1,3}\s*[.)]\s+/, "");
  else out = out.replace(/^[-*•·]\s+/u, "");
  return out || null;
}

/** Text block → clean lines (split on `\r\n`, `\r`, `\n`). */
export function textLines(block: unknown, kind: "ingredients" | "steps"): string[] {
  if (typeof block !== "string") return [];
  const clean = kind === "ingredients" ? cleanIngredientLine : cleanStepLine;
  return block
    .split(/\r\n|\r|\n/)
    .map(clean)
    .filter((l): l is string => l !== null);
}

/** Notes: trimmed, `\r\n` → `\n`. */
export function notesText(v: unknown): string {
  return typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";
}

// ── Tags and recipe ──

/** No duplicates by `normalizeTitle` (the first spelling wins), no empties. */
export function uniqueNames(names: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    const name = typeof n === "string" ? oneLine(n) : "";
    if (!name) continue;
    const k = normalizeTitle(name);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(name);
  }
  return out;
}

export function blueTags(names: unknown[]): { name: string; color: TagColor }[] {
  return uniqueNames(names).map((name) => ({ name, color: "blue" as const }));
}

/** Empty recipe with the default values of §4.1. */
export function emptyRecipe(format: ArchiveFormat): ArchiveRecipe {
  return {
    format, id: null, title: "", summary: "", servings: 0, prepMinutes: 0, cookMinutes: 0, sourceURL: null, sourceName: null,
    notes: "", nutrition: "", isFavorite: false, rating: 0, createdAt: null, tags: [], folders: [], ingredientsText: "", stepsText: "",
    images: [],
  };
}

/** `not_a_recipe`: no title, ingredients or steps. */
export function isEmptyRecipe(r: ArchiveRecipe): boolean {
  return !r.title && !r.ingredientsText && !r.stepsText;
}


// ── Duplicates (§1, §4.6) ──

export type DedupeDecision = "import" | "skip" | "restore";

const urlKey = (u: string | null | undefined) => (u ?? "").trim().replace(/\/+$/, "");

/**
 * Decides what to do with each recipe read (§1): same id → skip (or restore if it is in the trash); same URL as a
 * non-deleted one → skip; same normalized title as a non-deleted one from before the import, with either of them lacking
 * a URL → skip; otherwise, import. Recipes imported in the same import only count for id and URL.
 */
export class ImportDeduper {
  private byId = new Map<string, boolean>(); // id → deleted
  private urls = new Set<string>();
  private titles = new Map<string, boolean>(); // title → some without URL

  constructor(existing: Iterable<{ id: string; title: string; sourceURL: string | null; deleted: boolean }>) {
    for (const e of existing) {
      this.byId.set(e.id.toLowerCase(), e.deleted);
      if (e.deleted) continue;
      const u = urlKey(e.sourceURL);
      if (u) this.urls.add(u);
      const k = normalizeTitle(e.title);
      this.titles.set(k, (this.titles.get(k) ?? false) || !u);
    }
  }

  decide(r: { id: string; title: string; sourceURL: string | null }): DedupeDecision {
    const id = r.id.toLowerCase();
    const u = urlKey(r.sourceURL);
    let out: DedupeDecision;
    const deleted = this.byId.get(id);
    if (deleted === false) out = "skip";
    else if (deleted === true) out = "restore";
    else if (u && this.urls.has(u)) out = "skip";
    else {
      const k = normalizeTitle(r.title);
      const noUrl = this.titles.get(k);
      out = noUrl !== undefined && (noUrl || !u) ? "skip" : "import";
    }
    if (out !== "skip") {
      this.byId.set(id, false);
      if (u) this.urls.add(u);
    }
    return out;
  }
}
