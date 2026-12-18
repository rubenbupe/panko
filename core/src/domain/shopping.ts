/** Shopping list: aisles, categories, text to copy and adding recipes (SPEC.md; fixture categories.json). */
import { displayUnit, parseIngredient } from "./ingredient";
import { formatQuantity } from "./quantity";
import { words } from "./text";
import { AISLE_DATA } from "./aisles.generated";
import { displayLanguage, keywordCandidates, mergedLexicon, morphologyLanguages } from "./lexicon";

export type ShoppingCategoryId = "produce" | "meat" | "dairy" | "bakery" | "pantry" | "spices" | "frozen" | "drinks" | "other";

/** Aisles in display order. Titles are UI text: each app translates `id` with its own i18n. */
export const SHOPPING_CATEGORIES: readonly { id: ShoppingCategoryId }[] = [
  { id: "produce" },
  { id: "meat" },
  { id: "dairy" },
  { id: "bakery" },
  { id: "pantry" },
  { id: "spices" },
  { id: "frozen" },
  { id: "drinks" },
  { id: "other" },
];

/** Terms of every language merged by aisle (each language's terms are in AISLE_DATA[key][lang]). */
function mergeLanguages(byLang: Record<string, Record<string, string[]>>): Partial<Record<ShoppingCategoryId, string[]>> {
  const out: Partial<Record<ShoppingCategoryId, Set<string>>> = {};
  for (const byAisle of Object.values(byLang)) {
    for (const [aisle, terms] of Object.entries(byAisle)) {
      const set = (out[aisle as ShoppingCategoryId] ??= new Set());
      for (const t of terms) set.add(t);
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v!]]));
}

/**
 * Aisle dictionary generated from the Open Food Facts ingredients taxonomy (shared/data/aisles.json, ODbL 1.0;
 * regenerate with shared/aisles/build_aisles.py), every language merged. Terms are already normalized like `words()`.
 */
export const AISLE_TERMS = mergeLanguages(AISLE_DATA.aisles) as Record<Exclude<ShoppingCategoryId, "other">, string[]>;
/** Terms that decide the aisle whatever else the name says ("espinacas congeladas", "atún en lata"). */
export const FORCED_AISLE_TERMS = mergeLanguages(AISLE_DATA.forced);

interface AisleTerm {
  words: string[];
  length: number;
  category: ShoppingCategoryId;
}
type AisleIndex = Map<string, AisleTerm[]>;

/** Terms indexed by their first word (built lazily, once). */
function buildIndex(source: Partial<Record<ShoppingCategoryId, string[]>>): AisleIndex {
  const index: AisleIndex = new Map();
  for (const [category, terms] of Object.entries(source)) {
    for (const term of terms ?? []) {
      const ws = term.split(" ");
      const entry = { words: ws, length: term.length, category: category as ShoppingCategoryId };
      const list = index.get(ws[0]!);
      if (list) list.push(entry);
      else index.set(ws[0]!, [entry]);
    }
  }
  return index;
}

/** One-word terms of each language that glues words (compounds, inflections), for matching inside a word. */
type MorphologyIndex = { lang: string; terms: Map<string, ShoppingCategoryId> }[];

function buildMorphologyIndex(byLang: Record<string, Record<string, string[]>>): MorphologyIndex {
  return morphologyLanguages()
    .filter((lang) => byLang[lang])
    .map((lang) => {
      const terms = new Map<string, ShoppingCategoryId>();
      for (const [aisle, list] of Object.entries(byLang[lang]!)) for (const t of list) if (!t.includes(" ") && !terms.has(t)) terms.set(t, aisle as ShoppingCategoryId);
      return { lang, terms };
    });
}


/** A word matches a term word as is or with a plural suffix of any lexicon ("tomates" → "tomate"). */
const wordMatches = (word: string, term: string) => word === term || mergedLexicon().pluralSuffixes.some((s) => word === term + s);

/**
 * Longest term that appears as whole words (each word may carry a plural -s/-es) or, for a language that glues words,
 * as part of one word (Knoblauchzehen ⊃ knoblauch, tipularekin ⊃ tipula); ties go to the earliest.
 */
function longestMatch(ws: string[], index: AisleIndex, parts: MorphologyIndex): ShoppingCategoryId | null {
  let best: { category: ShoppingCategoryId; length: number } | null = null;
  for (let start = 0; start < ws.length; start++) {
    const w = ws[start]!;
    for (const { lang, terms } of parts) {
      for (const part of keywordCandidates(w, lang)) {
        const category = terms.get(part);
        if (category && part.length > (best?.length ?? 0)) best = { category, length: part.length };
      }
    }
    const keys = new Set([w]);
    for (const suffix of mergedLexicon().pluralSuffixes) if (w.endsWith(suffix)) keys.add(w.slice(0, -suffix.length));
    for (const key of keys) {
      for (const entry of index.get(key) ?? []) {
        if (entry.length <= (best?.length ?? 0) || start + entry.words.length > ws.length) continue;
        let ok = true;
        for (let j = 0; j < entry.words.length; j++) if (!wordMatches(ws[start + j]!, entry.words[j]!)) { ok = false; break; }
        if (ok) best = { category: entry.category, length: entry.length };
      }
    }
  }
  return best?.category ?? null;
}

/**
 * Categorizer over some aisle data (shape of shared/data/aisles.json): a forced term wins; otherwise the longest
 * dictionary term found; otherwise "other". Tests use it with a subset of the languages.
 */
export function aisleCategorizer(data: Pick<typeof AISLE_DATA, "aisles" | "forced">): (name: string) => ShoppingCategoryId {
  const forced = buildIndex(mergeLanguages(data.forced));
  const regular = buildIndex(mergeLanguages(data.aisles));
  const forcedParts = buildMorphologyIndex(data.forced);
  const regularParts = buildMorphologyIndex(data.aisles);
  return (name) => {
    const ws = words(name);
    return longestMatch(ws, forced, forcedParts) ?? longestMatch(ws, regular, regularParts) ?? "other";
  };
}

let defaultCategorizer: ((name: string) => ShoppingCategoryId) | null = null;

/** Aisle of an item, with every language's terms: a forced term wins; otherwise the longest term; otherwise "other". */
export function categorize(name: string): ShoppingCategoryId {
  return (defaultCategorizer ??= aisleCategorizer(AISLE_DATA))(name);
}

/** Key used to merge identical items. */
export function shoppingMergeKey(name: string): string {
  return words(name).join(" ");
}

export interface ShoppingLineItem {
  name: string;
  quantity: number | null;
  unit: string | null;
  category: string;
  isChecked: boolean;
}

/** `"200 g harina"`, `"2 tazas leche"` or just `"sal"`; quantity and unit in `locale` (default: the display locale). */
export function shoppingLine(name: string, quantity: number | null | undefined, unit: string | null | undefined, locale?: string): string {
  if (quantity == null) return name;
  const parts = [formatQuantity(quantity, unit, "fractions", locale)];
  const d = displayUnit(unit, quantity, displayLanguage(locale));
  if (d) parts.push(d);
  parts.push(name);
  return parts.join(" ");
}

/** Text to copy: unchecked items grouped by aisle, with the aisle title (`titleOf`, the app's i18n) as header. */
export function shoppingText(items: ShoppingLineItem[], titleOf: (id: ShoppingCategoryId) => string, locale?: string): string {
  const known = new Set(SHOPPING_CATEGORIES.map((c) => c.id as string));
  return SHOPPING_CATEGORIES.map((c) => {
    const lines = items
      .filter((i) => !i.isChecked && (i.category === c.id || (c.id === "other" && !known.has(i.category))))
      .map((i) => shoppingLine(i.name, i.quantity, i.unit, locale));
    return lines.length ? [titleOf(c.id), ...lines].join("\n") : null;
  })
    .filter((s): s is string => s !== null)
    .join("\n\n");
}

export interface ExistingShoppingItem {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  isChecked: boolean;
  deleted?: boolean;
}

export interface NewShoppingItem {
  name: string;
  quantity: number | null;
  unit: string | null;
  category: ShoppingCategoryId;
}

export interface ShoppingAddition {
  /** New items to create (in order). */
  added: NewShoppingItem[];
  /** Existing items whose quantity changes: `quantity` is the final quantity. */
  merged: { id: string; name: string; quantity: number | null; unit: string | null }[];
}

/**
 * Add ingredients to the shopping list (same algorithm as the apps): each line is parsed (scaled by `factor`),
 * sections are ignored; for ranges the maximum is bought; if there is already an UNCHECKED item with the same
 * normalized name and the same unit, the quantities are added up.
 */
export function addLinesToShopping(lines: string[], existing: ExistingShoppingItem[], factor = 1): ShoppingAddition {
  const key = (name: string, unit: string | null) => `${shoppingMergeKey(name)}|${unit ?? ""}`;
  type Slot = { kind: "existing"; id: string; name: string; quantity: number | null; unit: string | null; changed: boolean } | { kind: "new"; index: number };
  const byKey = new Map<string, Slot>();
  for (const it of existing) if (!it.isChecked && !it.deleted) byKey.set(key(it.name, it.unit), { kind: "existing", id: it.id, name: it.name, quantity: it.quantity, unit: it.unit, changed: false });
  const added: NewShoppingItem[] = [];
  for (const line of lines) {
    const p = parseIngredient(line);
    if (p.isSection || p.name.length === 0) continue;
    const quantity = p.quantity === null ? null : Math.max(p.quantity, p.quantityMax ?? 0) * factor;
    const k = key(p.name, p.unit);
    const slot = byKey.get(k);
    if (slot?.kind === "existing") {
      if (quantity !== null) {
        slot.quantity = (slot.quantity ?? 0) + quantity;
        slot.changed = true;
      }
    } else if (slot?.kind === "new") {
      const item = added[slot.index]!;
      if (quantity !== null) item.quantity = (item.quantity ?? 0) + quantity;
    } else {
      added.push({ name: p.name, quantity, unit: p.unit, category: categorize(p.name) });
      byKey.set(k, { kind: "new", index: added.length - 1 });
    }
  }
  const merged = [...byKey.values()].flatMap((s) =>
    s.kind === "existing" && s.changed ? [{ id: s.id, name: s.name, quantity: s.quantity, unit: s.unit }] : [],
  );
  return { added, merged };
}

/** A recipe's ingredients (text of each item) scaled to `servings`. */
export function addRecipeToShopping(
  recipe: { ingredients: { name: string | null; items: { text: string }[] }[]; yield?: { servings: number | null } | null },
  existing: ExistingShoppingItem[],
  servings?: number | null,
): ShoppingAddition {
  const original = recipe.yield?.servings ?? 0;
  const factor = servings && original ? servings / original : 1;
  const lines = recipe.ingredients.flatMap((s) => s.items.map((i) => i.text));
  return addLinesToShopping(lines, existing, factor);
}
