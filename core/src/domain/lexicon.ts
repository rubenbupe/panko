/**
 * Language data for recipe text (docs/I18N.md "Recipe-text languages"). Detection merges the lexicons of every
 * language (a recipe's language is not the UI's); display (unit names, nutrition labels, decimal separator) uses the
 * display locale, set by the app from its UI language with `setDisplayLocale`.
 *
 * Data: shared/data/lexicon/<lang>.json, units.json and languages.json, embedded by shared/lexicon/build_lexicon.py.
 */
import { LANGUAGES_DATA, LEXICONS, UNITS_DATA } from "./lexicon.generated";
import type { DurationUnit, Lexicon, NutritionField, PluralCategory } from "./lexicon-types";

export type { ConversionCandidate, DurationUnit, LanguagesData, Lexicon, NutritionField, PluralCategory, UnitsData } from "./lexicon-types";
export { LANGUAGES_DATA, LEXICONS, UNITS_DATA };

/** Languages with a lexicon (detection uses all of them). */
export const LEXICON_LANGUAGES: string[] = Object.keys(LEXICONS);
/** Languages of the apps' interface (shared/data/languages.json). */
export const UI_LANGUAGES: string[] = LANGUAGES_DATA.ui.map((l) => l.code);
/** Language when nothing is known. */
export const DEFAULT_LANGUAGE: string = LANGUAGES_DATA.default;
/** Language for an unsupported one. */
export const FALLBACK_LANGUAGE: string = LANGUAGES_DATA.fallback;

/** Primary language subtag of a BCP 47 tag, lowercase (`es-MX` → `es`, `pt_BR` → `pt`); "" if none. */
export function primaryLanguage(tag: string | null | undefined): string {
  return (tag ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? "";
}

/** Normalized BCP 47 tag: `pt_br` → `pt-BR`, `ES` → `es`. */
function normalizeTag(tag: string): string {
  const [lang = "", region] = tag.trim().split(/[-_]/);
  return region && /^[a-z]{2}$/i.test(region) ? `${lang.toLowerCase()}-${region.toUpperCase()}` : lang.toLowerCase();
}

/**
 * UI language for a tag: the entry with the same code (`pt-BR`), else the first entry of its language
 * (`pt-AO` → `pt-PT`, `es-MX` → `es`), else the fallback; null if the tag is empty.
 */
export function uiLanguageOf(tag: string | null | undefined): string | null {
  const lang = primaryLanguage(tag);
  if (!lang) return null;
  const full = normalizeTag(tag!);
  const exact = LANGUAGES_DATA.ui.find((l) => l.code === full);
  if (exact) return exact.code;
  return LANGUAGES_DATA.ui.find((l) => primaryLanguage(l.code) === lang)?.code ?? FALLBACK_LANGUAGE;
}

/** Name of a UI language in itself (`Español`), for pickers. */
export function languageName(code: string): string {
  return LANGUAGES_DATA.ui.find((l) => l.code === code)?.name ?? code;
}

/** BCP 47 tag for a UI language without a region (`es` → `es-ES`). */
export function defaultRegion(lang: string): string {
  return LANGUAGES_DATA.ui.find((l) => l.code === lang)?.region ?? lang;
}

/** Lexicon of a language, or of the fallback language if there is none. */
export function lexiconFor(lang: string | null | undefined): Lexicon {
  return LEXICONS[primaryLanguage(lang)] ?? LEXICONS[FALLBACK_LANGUAGE]!;
}

// ── Display locale ──

let displayTag: string = DEFAULT_LANGUAGE;

/** Locale of what the shared code writes (unit names, decimal separator): the app's UI locale. Default `es`. */
export function setDisplayLocale(tag: string): void {
  displayTag = tag.trim() || DEFAULT_LANGUAGE;
}

export function displayLocale(): string {
  return displayTag;
}

/**
 * Display language: the locale's language if it has a lexicon (its UI variant when it has several: `pt-PT`), else the
 * fallback language (empty → display locale).
 */
export function displayLanguage(locale?: string | null): string {
  const tag = locale || displayTag;
  const lang = primaryLanguage(tag);
  if (!LEXICONS[lang]) return FALLBACK_LANGUAGE;
  const ui = uiLanguageOf(tag);
  return ui && ui !== lang && primaryLanguage(ui) === lang ? ui : lang;
}

// ── CLDR plural rules (from the lexicons, so every platform picks the same form) ──

interface PluralOperands {
  n: number;
  i: number;
  v: number;
  w: number;
  f: number;
  t: number;
  e: number;
}

/** CLDR operands of a non-negative number written in plain decimal notation. */
export function pluralOperands(value: number): PluralOperands {
  const n = Math.abs(value);
  const s = n.toFixed(6).replace(/\.?0+$/, "");
  const [int = "0", frac = ""] = s.split(".");
  const fracTrimmed = frac.replace(/0+$/, "");
  return {
    n,
    i: Number(int),
    v: frac.length,
    w: fracTrimmed.length,
    f: frac ? Number(frac) : 0,
    t: fracTrimmed ? Number(fracTrimmed) : 0,
    e: 0,
  };
}

/** Does a CLDR rule ("i = 1 and v = 0", "n % 10 = 2..4 and n % 100 != 12..14") hold for these operands? */
export function pluralRuleMatches(rule: string, ops: PluralOperands): boolean {
  return rule.split(/\s+or\s+/).some((and) =>
    and.split(/\s+and\s+/).every((relation) => {
      const m = /^\s*([niwvfte])\s*(?:%\s*(\d+))?\s*(!?=)\s*([\d.,\s]+?)\s*$/.exec(relation);
      if (!m) throw new Error(`unsupported plural rule: ${relation}`);
      const operand = ops[m[1] as keyof PluralOperands];
      const x = m[2] ? operand % Number(m[2]) : operand;
      const inList = m[4]!.split(",").some((item) => {
        const [lo, hi] = item.trim().split("..").map(Number);
        if (hi === undefined) return x === lo;
        return Number.isInteger(x) && x >= lo! && x <= hi;
      });
      return m[3] === "=" ? inList : !inList;
    }),
  );
}

const PLURAL_ORDER: Exclude<PluralCategory, "other">[] = ["zero", "one", "two", "few", "many"];

/**
 * CLDR plural category of a quantity in a language (its lexicon's `pluralRules`). The quantity is rounded to 3
 * decimals (as displayed), and a fraction below one reads like one unit ("½ taza", "½ cup").
 */
export function pluralCategory(quantity: number | null | undefined, lang: string): PluralCategory {
  let n = Math.round(Math.abs(quantity ?? 1) * 1000) / 1000;
  if (n > 0 && n < 1) n = 1;
  const lexicon = lexiconFor(lang);
  const rules = lexicon.regionalPluralRules?.[normalizeTag(lang)] ?? lexicon.pluralRules;
  const ops = pluralOperands(n);
  for (const category of PLURAL_ORDER) {
    const rule = rules[category];
    if (rule && pluralRuleMatches(rule, ops)) return category;
  }
  return "other";
}

const decimalSeparators = new Map<string, string>();

/** Decimal separator of a locale ("," for es, "." for en); empty → display locale. */
export function decimalSeparator(locale?: string | null): string {
  locale ||= displayTag;
  let sep = decimalSeparators.get(locale);
  if (sep === undefined) {
    try {
      sep = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? ".";
    } catch {
      sep = ".";
    }
    decimalSeparators.set(locale, sep);
  }
  return sep;
}

// ── Merged lexicon (detection) ──

export interface MergedLexicon {
  /** Folded word → canonical unit (lexicon aliases and units.json symbols). */
  unitAliases: Map<string, string>;
  /** Exact-case word → canonical unit ("T" → tbsp). */
  caseSensitiveUnitAliases: Map<string, string>;
  articles: Set<string>;
  rangeWords: Set<string>;
  ofWords: Set<string>;
  /** Folded word → duration unit (lexicon words; symbols are in UNITS_DATA). */
  durationWords: Map<string, DurationUnit>;
  temperatureWords: Set<string>;
  stopwords: Set<string>;
  /** stopwords + ignoredWords. */
  ignoredWords: Set<string>;
  clauseWords: string[];
  qualifierWords: string[];
  stemRules: { suffix: string; minLength: number }[];
  pluralSuffixes: string[];
  addVerbs: Set<string>;
  listConjunctions: string[];
  ingredientHeaders: Set<string>;
  stepHeaders: Set<string>;
  noteHeaders: Set<string>;
  notInlineHeaders: Set<string>;
  servingsNouns: string[];
  servingsPrefixes: string[];
  yieldNouns: string[];
  stepWords: Set<string>;
  /** Folded label or alias → nutrition field. */
  nutritionLabels: Map<string, NutritionField>;
}

const uniq = (xs: string[]) => [...new Set(xs)];

function buildMerged(): MergedLexicon {
  const all = LEXICON_LANGUAGES.map((l) => LEXICONS[l]!);
  const flat = (pick: (l: Lexicon) => string[]) => uniq(all.flatMap(pick));
  const unitAliases = new Map<string, string>();
  for (const [unit, info] of Object.entries(UNITS_DATA.units)) for (const s of info.symbols) unitAliases.set(s.toLowerCase(), unit);
  const caseSensitive = new Map<string, string>();
  const durationWords = new Map<string, DurationUnit>();
  const nutritionLabels = new Map<string, NutritionField>();
  const stemRules: { suffix: string; minLength: number }[] = [];
  for (const lex of all) {
    for (const [unit, entry] of Object.entries(lex.units)) for (const a of entry.aliases) if (!unitAliases.has(a)) unitAliases.set(a, unit);
    for (const [word, unit] of Object.entries(lex.caseSensitiveUnitAliases)) if (!caseSensitive.has(word)) caseSensitive.set(word, unit);
    for (const [unit, ws] of Object.entries(lex.durations) as [DurationUnit, string[]][]) for (const w of ws) if (!durationWords.has(w)) durationWords.set(w, unit);
    for (const [field, entry] of Object.entries(lex.nutrition) as [NutritionField, { label: string; aliases: string[] }][]) {
      for (const w of [foldWord(entry.label), ...entry.aliases]) if (!nutritionLabels.has(w)) nutritionLabels.set(w, field);
    }
    for (const r of lex.stemRules) if (!stemRules.some((x) => x.suffix === r.suffix && x.minLength === r.minLength)) stemRules.push(r);
  }
  const stopwords = new Set(flat((l) => l.stopwords));
  return {
    unitAliases,
    caseSensitiveUnitAliases: caseSensitive,
    articles: new Set(flat((l) => l.articles)),
    rangeWords: new Set(flat((l) => l.rangeWords)),
    ofWords: new Set(flat((l) => l.ofWords)),
    durationWords,
    temperatureWords: new Set(flat((l) => l.temperatureWords)),
    stopwords,
    ignoredWords: new Set([...stopwords, ...flat((l) => l.ignoredWords)]),
    clauseWords: flat((l) => l.clauseWords),
    qualifierWords: flat((l) => l.qualifierWords),
    stemRules,
    pluralSuffixes: flat((l) => l.pluralSuffixes),
    addVerbs: new Set(flat((l) => l.addVerbs)),
    listConjunctions: flat((l) => l.listConjunctions),
    ingredientHeaders: new Set(flat((l) => l.textImport.ingredientHeaders)),
    stepHeaders: new Set(flat((l) => l.textImport.stepHeaders)),
    noteHeaders: new Set(flat((l) => l.textImport.noteHeaders)),
    notInlineHeaders: new Set(flat((l) => l.textImport.notInlineHeaders)),
    servingsNouns: flat((l) => l.textImport.servingsNouns),
    servingsPrefixes: flat((l) => l.textImport.servingsPrefixes),
    yieldNouns: flat((l) => l.textImport.yieldNouns),
    stepWords: new Set(flat((l) => l.textImport.stepWords)),
    nutritionLabels,
  };
}

/** Same as fold() in text.ts (kept here to avoid an import cycle). */
function foldWord(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().split(/\s+/u).filter(Boolean).join(" ");
}

let mergedCache: MergedLexicon | null = null;

/** Every lexicon merged (built once). */
export function mergedLexicon(): MergedLexicon {
  return (mergedCache ??= buildMerged());
}

/** Escapes a word for a RegExp alternation. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Alternation of words, longest first (so a prefix never shadows a longer word). */
export function alternation(words: Iterable<string>): string {
  return [...new Set(words)].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(escapeRegExp).join("|");
}

/** Display name of a unit in a language ("tazas"), or null if the unit is shown as its symbol. */
export function unitDisplayName(unit: string, quantity: number | null | undefined, lang: string): string | null {
  const display = lexiconFor(lang).units[unit]?.display ?? LEXICONS[FALLBACK_LANGUAGE]!.units[unit]?.display;
  if (!display) return null;
  return display[pluralCategory(quantity, lang)] ?? display.other;
}

/** Name written for an empty recipe title / folder or tag name, in a language ("Sin título"); fallback language if none. */
export function defaultName(kind: "untitledRecipe" | "unnamed", lang: string = displayLanguage()): string {
  return lexiconFor(lang).defaultNames?.[kind] ?? LEXICONS[FALLBACK_LANGUAGE]!.defaultNames![kind];
}

/** Label of a nutrition field in a language ("Calorías"). */
export function nutritionLabel(field: NutritionField, lang: string = displayLanguage()): string {
  return lexiconFor(lang).nutrition[field].label;
}

/** Nutrition field of a label ("Hidratos de carbono" → carbs), in any language; null if unknown. */
export function nutritionFieldOf(label: string): NutritionField | null {
  return mergedLexicon().nutritionLabels.get(foldWord(label)) ?? null;
}

// ── Compounds and inflections (languages that glue words or endings: de, nl, eu) ──

/** Languages whose lexicon has `compounds` or `inflectionSuffixes`, in lexicon order. */
export function morphologyLanguages(): string[] {
  return LEXICON_LANGUAGES.filter((l) => LEXICONS[l]!.compounds || LEXICONS[l]!.inflectionSuffixes);
}

/**
 * Whether the folded `word` contains the folded `keyword` under language `lang`'s rules: as the start or the end of a
 * compound (Knoblauchzehe ⊃ knoblauch, Bratkartoffeln ⊃ kartoffel + plural), or followed by an inflection ending
 * (tipularekin ⊃ tipula). Equal words are not "contained" (callers compare those first).
 */
export function containsKeyword(word: string, keyword: string, lang: string): boolean {
  const lex = LEXICONS[primaryLanguage(lang)];
  if (!lex || word === keyword) return false;
  const wl = [...word].length;
  const kl = [...keyword].length;
  const c = lex.compounds;
  if (c && kl >= c.minKeywordLength && wl > kl) {
    if (word.startsWith(keyword) && wl - kl >= c.minRestLength) return true;
    for (const suffix of ["", ...lex.pluralSuffixes]) {
      const tail = keyword + suffix;
      if (word.endsWith(tail) && wl - [...tail].length >= c.minRestLength) return true;
    }
  }
  const inf = lex.inflectionSuffixes;
  if (inf && kl >= inf.minStemLength && word.startsWith(keyword) && inf.suffixes.includes(word.slice(keyword.length))) return true;
  return false;
}

/**
 * The parts of a folded word that may be keywords under `lang`'s rules, with their character length: compound starts
 * and ends (with or without a plural ending) and the stem left by an inflection ending. For dictionary lookups.
 */
export function keywordCandidates(word: string, lang: string): string[] {
  const lex = LEXICONS[primaryLanguage(lang)];
  if (!lex) return [];
  const chars = [...word];
  const out = new Set<string>();
  const c = lex.compounds;
  if (c) {
    for (let i = c.minKeywordLength; i <= chars.length - c.minRestLength; i++) out.add(chars.slice(0, i).join(""));
    for (const suffix of ["", ...lex.pluralSuffixes]) {
      if (!word.endsWith(suffix)) continue;
      const body = chars.slice(0, chars.length - [...suffix].length);
      for (let j = c.minRestLength; j <= body.length - c.minKeywordLength; j++) out.add(body.slice(j).join(""));
    }
  }
  const inf = lex.inflectionSuffixes;
  if (inf) {
    for (const suffix of inf.suffixes) {
      if (!word.endsWith(suffix)) continue;
      const stem = chars.slice(0, chars.length - [...suffix].length);
      if (stem.length >= inf.minStemLength) out.add(stem.join(""));
    }
  }
  out.delete(word);
  return [...out].filter((k) => containsKeyword(word, k, lang));
}

let functionWords: { lang: string; words: Set<string> }[] | null = null;

/**
 * Language of a text from its folded words, by the function words of each lexicon (stopwords, articles, of/range/
 * clause words, list conjunctions): the language with the most hits, at least 2 and more than any other; null if unclear.
 */
export function guessLanguage(foldedWords: Iterable<string>): string | null {
  functionWords ??= LEXICON_LANGUAGES.map((lang) => {
    const l = LEXICONS[lang]!;
    return { lang, words: new Set([...l.stopwords, ...l.articles, ...l.ofWords, ...l.rangeWords, ...l.clauseWords, ...l.listConjunctions]) };
  });
  const counts = functionWords.map(() => 0);
  for (const w of foldedWords) functionWords.forEach((f, i) => { if (f.words.has(w)) counts[i]!++; });
  let best = -1;
  let second = 0;
  counts.forEach((n, i) => {
    if (best < 0 || n > counts[best]!) {
      if (best >= 0) second = Math.max(second, counts[best]!);
      best = i;
    } else second = Math.max(second, n);
  });
  return best >= 0 && counts[best]! >= 2 && counts[best]! > second ? functionWords[best]!.lang : null;
}

/** Words that decide an ingredient's keywords and how step words match them (highlights, tabular view). */
export interface KeywordWords {
  stopwords: ReadonlySet<string>;
  /** stopwords + ignoredWords. */
  ignoredWords: ReadonlySet<string>;
  clauseWords: string[];
  stemRules: { suffix: string; minLength: number }[];
}

const keywordWordsCache = new Map<string, KeywordWords>();

/**
 * Keyword words for a recipe language: those of the base languages (languages.json `default` and `fallback`, Spanish
 * and English), which always apply, plus those of `lang` (the recipe's guessed language) if it has a lexicon. Other
 * lexicons don't take part, so one language's stopwords or stem rules never change matching in another ("allo" is a
 * stopword in Italian and garlic in Galician; an Italian -o rule would make "pimiento" and "pimienta" one stem).
 */
export function keywordWords(lang: string | null): KeywordWords {
  const key = lang && LEXICONS[lang] ? lang : "";
  let out = keywordWordsCache.get(key);
  if (!out) {
    const langs = uniq([primaryLanguage(DEFAULT_LANGUAGE), primaryLanguage(FALLBACK_LANGUAGE), ...(key ? [key] : [])]).filter((l) => LEXICONS[l]);
    const lexs = langs.map((l) => LEXICONS[l]!);
    const stemRules: { suffix: string; minLength: number }[] = [];
    for (const lex of lexs) for (const r of lex.stemRules) if (!stemRules.some((x) => x.suffix === r.suffix && x.minLength === r.minLength)) stemRules.push(r);
    const stopwords = new Set(lexs.flatMap((l) => l.stopwords));
    out = {
      stopwords,
      ignoredWords: new Set([...stopwords, ...lexs.flatMap((l) => l.ignoredWords)]),
      clauseWords: uniq(lexs.flatMap((l) => l.clauseWords)),
      stemRules,
    };
    keywordWordsCache.set(key, out);
  }
  return out;
}
