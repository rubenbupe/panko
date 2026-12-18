/**
 * Measurement system conversion on import (AR §8.7, AR §1.1 item 11; vectors `unit-convert.json`).
 *
 * - Masses and volumes: oz/lb ↔ g/kg; fl oz/cup/pint/quart ↔ ml/l (in metric, cups become ml).
 * - Temperatures: °F ↔ °C (to 5 °C or 25 °F). Lengths (pans): in ↔ cm.
 * - Tablespoons, teaspoons and countable units are not converted.
 * - Kitchen rounding (`kitchenRound`). Deterministic and idempotent: anything already in the target system is unchanged.
 */
import { parseIngredient } from "../domain/ingredient";
import type { PankoRecipe } from "../schema";
import { LEXICON_LANGUAGES, decimalSeparator, escapeRegExp, unitDisplayName } from "../domain/lexicon";
import { LEXICONS, UNITS_DATA } from "../domain/lexicon.generated";

export type MeasureSystem = "metric" | "imperial";

/** Regions that cook in US customary units (the United States, Liberia, Myanmar). */
const IMPERIAL_REGIONS = new Set(["US", "LR", "MM"]);

/**
 * Default system for a locale, by its region and whatever the language: imperial for US, LR and MM (`en-US`, `es-US`,
 * `en-Latn-US`); metric for every other region and for a tag without a region.
 */
export function defaultUnitsForLocale(locale: string | null | undefined): MeasureSystem {
  const region = (locale ?? "").split(/[-_]/).slice(1).find((part) => /^[A-Za-z]{2}$/.test(part));
  return region && IMPERIAL_REGIONS.has(region.toUpperCase()) ? "imperial" : "metric";
}

type Unit = "g" | "kg" | "ml" | "l" | "oz" | "lb" | "cup" | "floz" | "pint" | "quart" | "tbsp" | "tsp" | "cl" | "dl";

const G_PER_OZ = 28.349523125;
const G_PER_LB = 453.59237;
const ML_PER_CUP_METRIC = 240; // kitchen cup (the one used by Panko's conversion fixtures)
const ML_PER_US_CUP = 236.5882365;
const ML_PER_FLOZ = 29.5735295625;
const ML_PER_PINT = 473.176473;
const ML_PER_QUART = 946.352946;
const ML_PER_TBSP = 14.78676478125;
const ML_PER_TSP = 4.92892159375;

const near = (v: number, step: number) => Math.round(v / step) * step;
const fix = (v: number) => Math.round(v * 1000) / 1000;

const CUP_FRACTIONS = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];

/**
 * Kitchen rounding per unit:
 * g/ml: <5 → 0.5; <10 → 1; <250 → 5; <1000 → 10. kg/l: 0.05. oz: <1 → 0.25; otherwise → 0.5. lb: 0.25.
 * cup: quarters or thirds (whichever is closer); tbsp: 0.5; tsp: 0.25 (minimum ⅛). °C: 5. °F: 25. cm: 1. in: <5 → 0.5; otherwise → 1.
 */
export function kitchenRound(value: number, unit: string): number {
  if (!Number.isFinite(value) || value <= 0) return value;
  switch (unit) {
    case "g":
    case "ml":
      return fix(value < 5 ? Math.max(0.5, near(value, 0.5)) : value < 10 ? near(value, 1) : value < 250 ? near(value, 5) : near(value, 10));
    case "kg":
    case "l":
      return fix(Math.max(0.05, near(value, 0.05)));
    case "oz":
      return fix(value < 1 ? Math.max(0.25, near(value, 0.25)) : near(value, 0.5));
    case "lb":
      return fix(Math.max(0.25, near(value, 0.25)));
    case "cup": {
      const whole = Math.floor(value);
      const frac = value - whole;
      let best = 0;
      for (const f of CUP_FRACTIONS) if (Math.abs(f - frac) < Math.abs(best - frac)) best = f;
      const r = whole + best;
      return fix(r === 0 ? 1 / 4 : r);
    }
    case "tbsp":
      return fix(Math.max(0.5, near(value, 0.5)));
    case "tsp":
      return fix(Math.max(0.125, near(value, 0.25) || 0.125));
    case "C":
      return near(value, 5);
    case "F":
      return near(value, 25);
    case "cm":
      return Math.max(1, near(value, 1));
    case "in":
      return fix(value < 5 ? Math.max(0.5, near(value, 0.5)) : near(value, 1));
    default:
      return value;
  }
}

const TO_BASE: Partial<Record<Unit, ["mass" | "vol", number, MeasureSystem]>> = {
  oz: ["mass", G_PER_OZ, "imperial"],
  lb: ["mass", G_PER_LB, "imperial"],
  cup: ["vol", ML_PER_CUP_METRIC, "imperial"],
  floz: ["vol", ML_PER_FLOZ, "imperial"],
  pint: ["vol", ML_PER_PINT, "imperial"],
  quart: ["vol", ML_PER_QUART, "imperial"],
  g: ["mass", 1, "metric"],
  kg: ["mass", 1000, "metric"],
  ml: ["vol", 1, "metric"],
  cl: ["vol", 10, "metric"],
  dl: ["vol", 100, "metric"],
  l: ["vol", 1000, "metric"],
};

/** Target unit for a quantity (in g or ml) in the given system. */
function targetUnit(dim: "mass" | "vol", base: number, system: MeasureSystem): [Unit, number] {
  if (system === "metric") {
    if (dim === "mass") return base >= 1000 ? ["kg", 1000] : ["g", 1];
    return base >= 1000 ? ["l", 1000] : ["ml", 1];
  }
  if (dim === "mass") return base / G_PER_OZ >= 16 ? ["lb", G_PER_LB] : ["oz", G_PER_OZ];
  if (base < ML_PER_TBSP - 0.5) return ["tsp", ML_PER_TSP];
  if (base < 59) return ["tbsp", ML_PER_TBSP];
  return ["cup", ML_PER_US_CUP];
}

/**
 * Converts a quantity (or a range, with `max`) to the given system; the larger end decides the target unit.
 * Returns null if the unit already belongs to the target system or is not converted (spoons, countables).
 */
export function convertQuantity(value: number, unit: Unit, system: MeasureSystem, max?: number | null): { value: number; max: number | null; unit: Unit } | null {
  const info = TO_BASE[unit];
  if (!info || info[2] === system) return null;
  const [dim, factor] = info;
  const base = value * factor;
  const baseMax = max != null ? max * factor : null;
  const [u, uf] = targetUnit(dim, baseMax ?? base, system);
  const v = kitchenRound(base / uf, u);
  const m = baseMax !== null ? kitchenRound(baseMax / uf, u) : null;
  return { value: v, max: m !== null && m !== v ? m : null, unit: u };
}

// ── Formatting ──

const FRACTION_GLYPHS: [number, string][] = [
  [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [3 / 8, "⅜"], [1 / 2, "½"], [5 / 8, "⅝"], [2 / 3, "⅔"], [3 / 4, "¾"], [7 / 8, "⅞"],
];

function langOf(lang: string | null | undefined): string {
  return (lang ?? "es").toLowerCase().split(/[-_]/)[0] || "es";
}

function formatNumber(v: number, lang: string, fractions: boolean): string {
  if (fractions) {
    const whole = Math.floor(v + 1e-9);
    const frac = v - whole;
    if (frac < 0.01) return String(whole);
    const g = FRACTION_GLYPHS.find(([f]) => Math.abs(f - frac) < 0.01);
    if (g) return whole ? `${whole}${g[1]}` : g[1];
  }
  const s = String(fix(v));
  return decimalSeparator(lang) === "." ? s : s.replace(".", ",");
}

/** Name of a converted unit in the recipe's language (lexicon `display`: "tazas", "EL"), or its symbol. */
function unitLabel(unit: Unit, value: number, lang: string): string {
  return unitDisplayName(unit, value, lang) ?? unit;
}

// ── Recognition in text ──

const FRAC_CHARS = "½⅓⅔¼¾⅛⅜⅝⅞⅕";
const NUM = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+\\s?[${FRAC_CHARS}]|[${FRAC_CHARS}]|\\d+(?:[.,]\\d+)?)`;
// Words come from every lexicon (shared/data/lexicon/<lang>.json): unit aliases and `conversionText`, so a recipe in
// any lexicon language is converted. Lexicon words are folded; `wordPattern` matches them with or without accents and
// in any case ("Tasse", "xícara", "centímetros").
const ACCENTED: Record<string, string> = { a: "aàáâãäå", e: "eèéêë", i: "iìíîï", o: "oòóôõöø", u: "uùúûü", c: "cç", n: "nñ", y: "yý", s: "sß" };

function wordPattern(word: string): string {
  return [...word]
    .map((ch) => {
      if (ch === " ") return "[\\s'’]+";
      const variants = ACCENTED[ch];
      if (variants) return `[${variants}${variants.toUpperCase()}]`;
      if (/\p{L}/u.test(ch)) return `[${ch}${ch.toUpperCase()}]`;
      return escapeRegExp(ch);
    })
    .join("");
}

/** Alternation of folded words, longest first; `dot` = these words may end with an abbreviation period ("oz."). */
function wordsPattern(words: Iterable<string>, dot: (w: string) => boolean = () => false): string {
  return [...new Set(words)]
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
    .map((w) => wordPattern(w) + (dot(w) ? "\\.?" : ""))
    .join("|");
}

const lexicons = () => LEXICON_LANGUAGES.map((l) => LEXICONS[l]!);
const conversionWords = (key: "rangeWords" | "byWords" | "degreeWords" | "celsius" | "fahrenheit") => lexicons().flatMap((l) => l.conversionText?.[key] ?? []);

/** Units recognized in text, in matching order (fl oz before oz). */
const CONVERTIBLE: Unit[] = ["floz", "oz", "lb", "cup", "pint", "quart", "kg", "g", "ml", "cl", "dl", "l"];
/** Imperial abbreviations that may carry a period ("oz.", "lbs.", "qt."). */
const DOTTED: Set<Unit> = new Set(["floz", "oz", "lb", "quart"]);

/** Words of a unit: its symbols (units.json), every lexicon's aliases and `conversionText.units` entries. */
function unitWords(unit: Unit | "inch" | "cm"): string[] {
  const out = new Set<string>(UNITS_DATA.units[unit]?.symbols ?? []);
  for (const l of lexicons()) {
    for (const w of l.units[unit]?.aliases ?? []) if (w.length >= 2) out.add(w); // "c" (cup) would read "200 C"
    for (const w of (l.conversionText?.units as Record<string, string[]> | undefined)?.[unit] ?? []) out.add(w);
  }
  return [...out];
}

let patterns: { qty: RegExp; units: Unit[]; temp: RegExp; lenImperial: RegExp; lenMetric: RegExp } | null = null;

function textPatterns() {
  if (patterns) return patterns;
  const range = `\\s*(?:-|–|—|${wordsPattern(conversionWords("rangeWords"))})\\s*`;
  const unitRe = CONVERTIBLE.map((u) => `(${wordsPattern(unitWords(u), (w) => DOTTED.has(u) && w.length <= 5)})`).join("|");
  const qty = new RegExp(`(?<![\\p{L}\\d.,/])(${NUM})(?:(${range})(${NUM}))?\\s?(?:${unitRe})(?![\\p{L}\\d])`, "gu");
  // One-letter scale words (C, F) only in capitals and only after a degree sign or word: "2 c" is a cup.
  const scaleWords = [...conversionWords("celsius"), ...conversionWords("fahrenheit")];
  const scale = `${wordsPattern(scaleWords.filter((w) => w.length > 1))}|F|C`;
  const temp = new RegExp(
    `(?<![\\p{L}\\d])(\\d{2,3})(?:${range}(\\d{2,3}))?\\s*(?:(°|º|˚)\\s*|\\s?(?:${wordsPattern(conversionWords("degreeWords"))})\\s+)(${scale})?(?![\\p{L}])` +
      `|(?<![\\p{L}\\d])(\\d{2,3})\\s?(F|C)(?![\\p{L}\\d])`,
    "gu",
  );
  const by = `(?:\\s*(?:×|${wordsPattern(conversionWords("byWords"))})\\s*(\\d+(?:[.,]\\d+)?))?`;
  // "in" is an English word: only "in." (or a longer word, or an inch mark) is an inch.
  const inch = unitWords("inch").filter((w) => w.length > 2);
  const lenImperial = new RegExp(`(?<![\\p{L}\\d.,])(\\d+(?:[.,]\\d+)?)${by}(?:\\s*-\\s*|\\s?)(?:${wordsPattern(inch)}|in\\.|"|″)(?![\\p{L}])`, "gu");
  const lenMetric = new RegExp(`(?<![\\p{L}\\d.,])(\\d+(?:[.,]\\d+)?)${by}\\s?(?:${wordsPattern(unitWords("cm"))})(?![\\p{L}])`, "gu");
  return (patterns = { qty, units: CONVERTIBLE, temp, lenImperial, lenMetric });
}

function parseNum(s: string): number {
  const t = s.trim();
  let m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(t);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = /^(\d+)\/(\d+)$/.exec(t);
  if (m) return Number(m[1]) / Number(m[2]);
  const last = t[t.length - 1]!;
  if (FRAC_CHARS.includes(last)) {
    const map: Record<string, number> = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875, "⅕": 0.2 };
    const whole = t.slice(0, -1).trim();
    return (whole ? Number(whole) : 0) + map[last]!;
  }
  return Number(t.replace(",", "."));
}

function convertTemperatures(text: string, system: MeasureSystem): string {
  return text.replace(textPatterns().temp, (whole, a, b, deg, unitWord, c, cu) => {
    const v1 = a ?? c;
    const u = (unitWord ?? cu ?? "") as string;
    if (!u) return whole; // "180°" without a unit: not guessed.
    const isF = new RegExp(`^(?:${wordsPattern(conversionWords("fahrenheit"))})$`, "u").test(u);
    if (system === "metric" && !isF) return whole;
    if (system === "imperial" && isF) return whole;
    if (!deg && !unitWord && Number(v1) < 90) return whole; // "2 C" is not a temperature
    const conv = (n: number) => (isF ? kitchenRound(((n - 32) * 5) / 9, "C") : kitchenRound((n * 9) / 5 + 32, "F"));
    const sym = isF ? "°C" : "°F";
    const lo = conv(Number(v1));
    const hi = b ? conv(Number(b)) : null;
    return hi !== null && hi !== lo ? `${lo}–${hi} ${sym}` : `${lo} ${sym}`;
  });
}

function convertLengths(text: string, system: MeasureSystem, lang: string): string {
  if (system === "metric") {
    return text.replace(textPatterns().lenImperial, (_w, a: string, b: string | undefined) => {
      const x = kitchenRound(parseNum(a) * 2.54, "cm");
      return b ? `${x} x ${kitchenRound(parseNum(b) * 2.54, "cm")} cm` : `${x} cm`;
    });
  }
  return text.replace(textPatterns().lenMetric, (_w, a: string, b: string | undefined) => {
    const x = formatNumber(kitchenRound(parseNum(a) / 2.54, "in"), lang, true);
    return b ? `${x} x ${formatNumber(kitchenRound(parseNum(b) / 2.54, "in"), lang, true)} in` : `${x} in`;
  });
}

function convertMassVolume(text: string, system: MeasureSystem, lang: string): string {
  const { qty, units } = textPatterns();
  return text.replace(qty, (whole: string, a: string, _sep: string | undefined, b: string | undefined, ...groups: unknown[]) => {
    const idx = groups.slice(0, units.length).findIndex((g) => g !== undefined);
    if (idx < 0) return whole;
    const r = convertQuantity(parseNum(a), units[idx]!, system, b !== undefined ? parseNum(b) : null);
    if (!r) return whole;
    const fractions = r.unit === "cup" || r.unit === "tbsp" || r.unit === "tsp";
    const num = formatNumber(r.value, lang, fractions) + (r.max !== null ? `–${formatNumber(r.max, lang, fractions)}` : "");
    return `${num} ${unitLabel(r.unit, r.max ?? r.value, lang)}`;
  });
}

/** Converts quantities, temperatures and lengths in free text to the given system. */
export function convertText(text: string, system: MeasureSystem, lang?: string | null): string {
  if (!text) return text;
  const l = langOf(lang);
  return convertLengths(convertTemperatures(convertMassVolume(text, system, l), system), system, l);
}

type Draft = Pick<PankoRecipe, "ingredients" | "steps"> & { notes?: string | null; language?: string | null };

/**
 * Converts a full draft (ingredients, steps and notes) and recomputes the structured fields of the ingredients that
 * change. Leaves title and summary untouched.
 */
export function convertDraftUnits<T extends Draft>(recipe: T, system: MeasureSystem, lang?: string | null): T {
  const l = lang ?? recipe.language ?? "es";
  const ingredients = recipe.ingredients.map((sec) => ({
    ...sec,
    items: sec.items.map((it) => {
      const text = convertText(it.text, system, l);
      const note = it.note ? convertText(it.note, system, l) : it.note;
      if (text === it.text) return note === it.note ? it : { ...it, note };
      const p = parseIngredient(text);
      return { ...it, text, note, quantity: p.quantity, quantityMax: p.quantityMax, unit: p.unit };
    }),
  }));
  const steps = recipe.steps.map((sec) => ({
    ...sec,
    items: sec.items.map((st) => {
      const text = convertText(st.text, system, l);
      return text === st.text ? st : { ...st, text };
    }),
  }));
  const notes = typeof recipe.notes === "string" ? convertText(recipe.notes, system, l) : recipe.notes;
  return { ...recipe, ingredients, steps, notes } as T;
}
