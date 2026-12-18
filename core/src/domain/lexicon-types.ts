/** Shapes of shared/data/lexicon/<lang>.json, units.json and languages.json (schemas in shared/schema/). */

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";
export type DurationUnit = "day" | "hour" | "minute" | "second";
export type NutritionField =
  | "servingSize" | "calories" | "fat" | "saturatedFat" | "unsaturatedFat" | "transFat" | "carbs" | "sugar" | "fiber"
  | "protein" | "sodium" | "salt" | "cholesterol";

export interface Lexicon {
  language: string;
  /** CLDR plural rules by category (`other` implied). */
  pluralRules: Partial<Record<Exclude<PluralCategory, "other">, string>>;
  units: Record<string, { aliases: string[]; display?: Partial<Record<PluralCategory, string>> & { other: string } }>;
  caseSensitiveUnitAliases: Record<string, string>;
  articles: string[];
  rangeWords: string[];
  ofWords: string[];
  durations: Record<DurationUnit, string[]>;
  temperatureWords: string[];
  stopwords: string[];
  ignoredWords: string[];
  clauseWords: string[];
  qualifierWords: string[];
  stemRules: { suffix: string; minLength: number }[];
  pluralSuffixes: string[];
  addVerbs: string[];
  listConjunctions: string[];
  textImport: {
    ingredientHeaders: string[];
    stepHeaders: string[];
    noteHeaders: string[];
    notInlineHeaders: string[];
    servingsNouns: string[];
    servingsPrefixes: string[];
    yieldNouns: string[];
    stepWords: string[];
  };
  nutrition: Record<NutritionField, { label: string; aliases: string[] }>;
  /** Names written when the person left one empty. */
  defaultNames?: { untitledRecipe: string; unnamed: string };
  /** Plural rules of a regional variant (`pt-PT`) that differs from `pluralRules`. */
  regionalPluralRules?: Record<string, Partial<Record<Exclude<PluralCategory, "other">, string>>>;
  /** Compound nouns written as one word (de, nl): keywords match at the start or end of a longer word. */
  compounds?: { minKeywordLength: number; minRestLength: number; linkingElements?: string[] };
  /** Endings glued to nouns (eu): a keyword matches keyword + ending. */
  inflectionSuffixes?: { suffixes: string[]; minStemLength: number };
  /** Words of the import-time measurement converter (core/src/recipe/units.ts). */
  conversionText?: {
    rangeWords?: string[];
    byWords?: string[];
    degreeWords?: string[];
    celsius?: string[];
    fahrenheit?: string[];
    units?: Partial<Record<"floz" | "pint" | "quart" | "cl" | "dl" | "inch" | "cm", string[]>>;
  };
}

export interface ConversionCandidate {
  unit: string;
  multiply?: number;
  divide?: number[];
  min?: number;
  below?: number;
}

export interface UnitsData {
  units: Record<
    string,
    {
      dimension: "mass" | "volume" | "count";
      system: "metric" | "us" | "none";
      toBase?: number;
      symbols: string[];
      format?: { maxFractionDigits: number; wholeFrom?: number };
    }
  >;
  conversions: { metric: Record<string, ConversionCandidate[]>; imperial: Record<string, ConversionCandidate[]> };
  durations: Record<DurationUnit, { seconds: number; inSteps: boolean; symbols: string[]; stepSymbols: string[] }>;
}

export interface LanguagesData {
  ui: { code: string; region: string; name: string }[];
  default: string;
  fallback: string;
}
