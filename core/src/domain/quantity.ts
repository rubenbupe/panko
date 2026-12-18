/** Quantity formatting, scaling and unit conversion (SPEC.md; port of PankoKit Scaling/UnitConverter). */
import { displayUnit, parseIngredient } from "./ingredient";
import { decimalSeparator, displayLanguage, displayLocale, UNITS_DATA, type ConversionCandidate } from "./lexicon";

export type QuantityStyle = "fractions" | "decimals";
export type UnitSystem = "original" | "metric" | "imperial";

const FRACTION_GLYPHS: [number, string][] = [
  [0, ""], [0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"], [1, ""],
];

function nearestGlyph(frac: number): [number, string] {
  let best = FRACTION_GLYPHS[0]!;
  for (const g of FRACTION_GLYPHS) if (Math.abs(g[0] - frac) < Math.abs(best[0] - frac)) best = g;
  return best;
}

/** Decimal with the locale's separator (default: display locale) and no trailing zeros (up to `maxFractionDigits`). */
export function decimal(value: number, maxFractionDigits: number, locale: string = displayLocale()): string {
  const factor = 10 ** maxFractionDigits;
  const rounded = roundHalfAway(value * factor) / factor;
  let s = rounded.toFixed(maxFractionDigits);
  if (s.includes(".")) {
    s = s.replace(/0+$/, "");
    if (s.endsWith(".")) s = s.slice(0, -1);
  }
  if (s === "-0") s = "0";
  return s.replace(".", decimalSeparator(locale));
}

function roundHalfAway(x: number): number {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

function pretty(value: number, locale: string): string {
  const whole = Math.floor(value);
  const frac = value - whole;
  const [v, glyph] = nearestGlyph(frac);
  if (Math.abs(v - frac) >= 0.05) return decimal(value, 2, locale);
  const wholeInt = whole + (v === 1 ? 1 : 0);
  if (glyph === "") return String(wholeInt);
  return wholeInt === 0 ? glyph : `${wholeInt}${glyph}`;
}

/**
 * Formats a quantity according to the canonical unit (SPEC.md "Scaling and formatting"): units with a decimal
 * `format` in shared/data/units.json (g, ml, kg, l) as decimals, the rest as fractions or two decimals by style.
 */
export function formatQuantity(value: number, unit: string | null | undefined, style: QuantityStyle = "fractions", locale: string = displayLocale()): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) >= 1e12) return value.toFixed(0);
  const format = unit ? UNITS_DATA.units[unit]?.format : undefined;
  if (format) {
    if (format.wholeFrom !== undefined && value >= format.wholeFrom) return String(roundHalfAway(value));
    return decimal(value, format.maxFractionDigits, locale);
  }
  return style === "decimals" ? decimal(value, 2, locale) : pretty(value, locale);
}

const FRACTION_CHARS = "¼½¾⅓⅔⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚";

/** The line with the quantity multiplied by `factor`; the rest of the text is kept. */
export function scaled(line: string, factor: number, style: QuantityStyle = "fractions"): string {
  const p = parseIngredient(line);
  if (p.isSection || p.quantity === null || !p.quantityRange) return p.original;
  const [start, end] = p.quantityRange;
  if (factor === 1) {
    const written = p.original.slice(start, end);
    const isFraction = written.includes("/") || [...written].some((c) => FRACTION_CHARS.includes(c));
    if (!(style === "decimals" && isFraction)) return p.original;
  }
  let text = formatQuantity(p.quantity * factor, p.unit, style);
  if (p.quantityMax !== null) text += "–" + formatQuantity(p.quantityMax * factor, p.unit, style);
  return p.original.slice(0, start) + text + p.original.slice(end);
}

/** Scale factor: chosen servings / original servings (1 if either is ≤ 0). */
export function scaleFactor(original: number | null | undefined, selected: number | null | undefined): number {
  if (!original || !selected || original <= 0 || selected <= 0) return 1;
  return selected / original;
}

/** First candidate of shared/data/units.json `conversions` that applies to `value` (in `unit`). */
function conversionFor(value: number, unit: string, system: "metric" | "imperial"): ConversionCandidate | null {
  const candidates = UNITS_DATA.conversions[system][unit];
  if (!candidates) return null;
  for (const c of candidates) {
    const v = applyConversion(value, c);
    if ((c.min === undefined || v >= c.min) && (c.below === undefined || v < c.below)) return c;
  }
  return null;
}

function applyConversion(value: number, c: ConversionCandidate): number {
  let v = c.multiply !== undefined ? value * c.multiply : value;
  for (const d of c.divide ?? []) v /= d;
  return v;
}

/** Converts a quantity to another system; null if it has no rule (already in that system, spoons, countables). */
export function convertQuantityTo(
  value: number,
  max: number | null,
  unit: string,
  system: "metric" | "imperial",
): { value: number; max: number | null; unit: string } | null {
  const c = conversionFor(value, unit, system);
  if (!c) return null;
  return { value: applyConversion(value, c), max: max === null ? null : applyConversion(max, c), unit: c.unit };
}

/** Converts the line to the given system (SPEC.md "Unit conversion"). */
export function convert(line: string, system: UnitSystem, style: QuantityStyle = "fractions"): string {
  if (system === "original") return line;
  const p = parseIngredient(line);
  if (p.isSection || p.quantity === null || p.unit === null) return line;
  const converted = convertQuantityTo(p.quantity, p.quantityMax, p.unit, system);
  if (!converted) return line;
  const { value, max: maxValue, unit } = converted;
  let text = formatQuantity(value, unit, style);
  if (maxValue !== null) text += "–" + formatQuantity(maxValue, unit, style);
  const display = displayUnit(unit, maxValue ?? value, displayLanguage()) ?? unit;
  return [text, display, p.name].filter((s) => s.length > 0).join(" ");
}

/** Metric equivalent ("2 tazas de harina" → "480 ml") or null if already metric or not convertible. */
export function metricEquivalent(line: string): string | null {
  const p = parseIngredient(line);
  if (p.isSection || p.quantity === null || p.unit === null) return null;
  const c = convertQuantityTo(p.quantity, p.quantityMax, p.unit, "metric");
  if (!c) return null;
  let text = formatQuantity(c.value, c.unit);
  if (c.max !== null) text += "–" + formatQuantity(c.max, c.unit);
  return `${text} ${c.unit}`;
}
