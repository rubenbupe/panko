/** Ingredient parser (docs/SPEC.md "Ingredient parser"; port of PankoKit IngredientParser). */
import { fold, isLetter } from "./text";
import { displayLanguage, mergedLexicon, unitDisplayName, UNITS_DATA } from "./lexicon";

export type CanonicalUnit =
  | "g" | "kg" | "ml" | "l" | "cup" | "tbsp" | "tsp" | "oz" | "lb" | "clove" | "pinch" | "can" | "slice" | "bunch" | "piece";

export interface ParsedIngredient {
  quantity: number | null;
  quantityMax: number | null;
  /** Canonical unit or null. */
  unit: CanonicalUnit | null;
  name: string;
  isSection: boolean;
  /** Trimmed line. */
  original: string;
  /** [start, end) of the quantity text within `original` (for scaling). */
  quantityRange: [number, number] | null;
}

const UNICODE_FRACTIONS: Record<string, number> = {
  "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875, "⅕": 0.2,
};
/** Canonical units (shared/data/units.json). */
export const CANONICAL_UNITS = Object.keys(UNITS_DATA.units) as CanonicalUnit[];

export function isSectionLine(line: string): boolean {
  const t = line.trim();
  return t.length > 0 && (t.endsWith(":") || t.startsWith("#"));
}

export function sectionTitle(line: string): string {
  let t = line.trim();
  while (t.startsWith("#")) t = t.slice(1);
  if (t.endsWith(":")) t = t.slice(0, -1);
  return t.trim();
}

function skipSpaces(s: string, i: number): number {
  while (i < s.length && (s[i] === " " || s[i] === "\t" || s[i] === " ")) i++;
  return i;
}

function matchWord(s: string, i: number, set: Set<string>): number | null {
  let end = i;
  while (end < s.length && isLetter(s[end])) end++;
  if (end === i) return null;
  return set.has(fold(s.slice(i, end))) ? end : null;
}

function readDigits(s: string, i: number): [string, number] | null {
  let end = i;
  while (end < s.length && s.charCodeAt(end) >= 48 && s.charCodeAt(end) <= 57) end++;
  return end > i ? [s.slice(i, end), end] : null;
}

/** Number at the start of `start`: integer, decimal, fraction, mixed or unicode fraction. */
function parseNumber(s: string, start: number): [number, number] | null {
  if (start >= s.length) return null;
  const first = s[start]!;
  const uf = UNICODE_FRACTIONS[first];
  if (uf !== undefined) return [uf, start + 1];
  const intRead = readDigits(s, start);
  if (!intRead) return null;
  const [intPart, afterInt] = intRead;
  const whole = Number(intPart);
  const i = afterInt;
  if (i < s.length && (s[i] === "," || s[i] === ".")) {
    const dec = readDigits(s, i + 1);
    if (dec) return [Number(`${intPart}.${dec[0]}`), dec[1]];
  }
  if (i < s.length && s[i] === "/") {
    const den = readDigits(s, i + 1);
    if (den && Number(den[0]) !== 0) return [whole / Number(den[0]), den[1]];
  }
  if (i < s.length) {
    const f = UNICODE_FRACTIONS[s[i]!];
    if (f !== undefined) return [whole + f, i + 1];
  }
  const afterSpace = skipSpaces(s, i);
  if (afterSpace > i && afterSpace < s.length) {
    const f = UNICODE_FRACTIONS[s[afterSpace]!];
    if (f !== undefined) return [whole + f, afterSpace + 1];
    const num = readDigits(s, afterSpace);
    if (num && num[1] < s.length && s[num[1]] === "/") {
      const den = readDigits(s, num[1] + 1);
      if (den && Number(den[0]) !== 0) return [whole + Number(num[0]) / Number(den[0]), den[1]];
    }
  }
  return [whole, afterInt];
}

export function parseIngredient(rawLine: string): ParsedIngredient {
  const line = rawLine.trim();
  if (isSectionLine(line)) {
    return { quantity: null, quantityMax: null, unit: null, name: sectionTitle(line), isSection: true, original: line, quantityRange: null };
  }
  let idx = 0;
  let quantity: number | null = null;
  let quantityMax: number | null = null;
  let quantityRange: [number, number] | null = null;
  const lexicon = mergedLexicon();

  const num = parseNumber(line, idx);
  if (num) {
    quantity = num[0];
    idx = num[1];
    let probe = skipSpaces(line, idx);
    let isRange = false;
    if (probe < line.length && "-–—".includes(line[probe]!)) {
      probe += 1;
      isRange = true;
    } else {
      const after = matchWord(line, probe, lexicon.rangeWords);
      if (after !== null) {
        probe = after;
        isRange = true;
      }
    }
    if (isRange) {
      const max = parseNumber(line, skipSpaces(line, probe));
      if (max) {
        quantityMax = max[0];
        idx = max[1];
      }
    }
    quantityRange = [0, idx];
  } else {
    const afterArticle = matchWord(line, idx, lexicon.articles);
    if (afterArticle !== null) {
      const rest = skipSpaces(line, afterArticle);
      if (rest < line.length && rest > afterArticle) {
        quantity = 1;
        quantityRange = [0, afterArticle];
        idx = afterArticle;
      }
    }
  }

  if (quantity === null) {
    return { quantity: null, quantityMax: null, unit: null, name: line, isSection: false, original: line, quantityRange: null };
  }

  let unit: CanonicalUnit | null = null;
  const unitStart = skipSpaces(line, idx);
  let wordEnd = unitStart;
  while (wordEnd < line.length && isLetter(line[wordEnd])) wordEnd++;
  if (wordEnd > unitStart) {
    const word = line.slice(unitStart, wordEnd);
    const canonical = (lexicon.caseSensitiveUnitAliases.get(word) ?? lexicon.unitAliases.get(fold(word))) as CanonicalUnit | undefined;
    if (canonical) {
      unit = canonical;
      idx = wordEnd;
      if (idx < line.length && line[idx] === ".") idx++;
      const afterSpaces = skipSpaces(line, idx);
      const afterDe = matchWord(line, afterSpaces, lexicon.ofWords);
      if (afterDe !== null) idx = afterDe;
    }
  }
  let name = line.slice(idx).trim();
  while (name.startsWith(",")) name = name.slice(1).trim();
  return { quantity, quantityMax, unit, name, isSection: false, original: line, quantityRange };
}

/** Display unit in the display language (setDisplayLocale), with its CLDR plural form; symbols (g, ml…) as is. */
export function displayUnit(unit: string | null | undefined, quantity: number | null | undefined, lang: string = displayLanguage()): string | null {
  if (unit == null) return null;
  return unitDisplayName(unit, quantity, lang) ?? unit;
}
