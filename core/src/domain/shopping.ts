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

/** A recipe a shopping item is for; `id` null = a recipe that is not saved (e.g. a variation). */
export interface ShoppingRecipeRef {
  id: string | null;
  title: string;
}

/**
 * Recipes of a shopping item record: `recipes` when it has any, else the legacy `recipeId`/`recipeTitle` pair
 * (records written before `recipes` existed, or by older clients).
 */
export function shoppingItemRecipes(item: { recipes?: readonly ShoppingRecipeRef[] | null; recipeId?: string | null; recipeTitle?: string | null }): ShoppingRecipeRef[] {
  const list = (item.recipes ?? []).filter((r) => r && typeof r.title === "string" && r.title.trim().length > 0);
  if (list.length) return list.map((r) => ({ id: r.id ?? null, title: r.title }));
  const title = item.recipeTitle?.trim();
  return title ? [{ id: item.recipeId ?? null, title }] : [];
}

/** Same recipe: equal ids when both have one, else equal folded titles. */
export function sameShoppingRecipe(a: ShoppingRecipeRef, b: ShoppingRecipeRef): boolean {
  if (a.id && b.id) return a.id === b.id;
  return shoppingMergeKey(a.title) === shoppingMergeKey(b.title);
}

/** `list` with `recipe` appended unless it is already there (same list object if nothing changes). */
export function withShoppingRecipe(list: ShoppingRecipeRef[], recipe: ShoppingRecipeRef | null | undefined): ShoppingRecipeRef[] {
  if (!recipe || !recipe.title.trim() || list.some((r) => sameShoppingRecipe(r, recipe))) return list;
  return [...list, { id: recipe.id ?? null, title: recipe.title.trim().slice(0, 300) }].slice(0, 50);
}

/** The record fields for a recipe list: `recipes` plus the legacy pair (= the first recipe) older clients read. */
export function shoppingRecipeFields(list: ShoppingRecipeRef[]): { recipes: ShoppingRecipeRef[]; recipeId: string | null; recipeTitle: string | null } {
  return { recipes: list, recipeId: list[0]?.id ?? null, recipeTitle: list[0]?.title ?? null };
}

export interface ExistingShoppingItem {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  isChecked: boolean;
  deleted?: boolean;
  /** Its recipes (see `shoppingItemRecipes`); read from `recipeId`/`recipeTitle` when missing. */
  recipes?: readonly ShoppingRecipeRef[] | null;
  recipeId?: string | null;
  recipeTitle?: string | null;
}

export interface NewShoppingItem {
  name: string;
  quantity: number | null;
  unit: string | null;
  category: ShoppingCategoryId;
  /** Recipes the item is for (empty = added by hand). */
  recipes: ShoppingRecipeRef[];
}

export interface ShoppingMerge {
  id: string;
  name: string;
  /** Final quantity. */
  quantity: number | null;
  unit: string | null;
  /** Final recipe list. */
  recipes: ShoppingRecipeRef[];
  quantityChanged: boolean;
  recipesChanged: boolean;
}

export interface ShoppingAddition {
  /** New items to create (in order). */
  added: NewShoppingItem[];
  /** Existing items that change (quantity summed and/or a recipe appended). */
  merged: ShoppingMerge[];
}

/** Lines to add, scaled by `factor` and attributed to `recipe` (null = added by hand). */
export interface ShoppingGroup {
  lines: string[];
  factor?: number;
  recipe?: ShoppingRecipeRef | null;
}

/**
 * Add ingredients to the shopping list (same algorithm as the apps): each line is parsed (scaled by its group's
 * `factor`), sections are ignored; for ranges the maximum is bought; if there is already an UNCHECKED item with the
 * same normalized name and the same unit (existing or added earlier in this call), the quantities are added up and
 * the group's recipe is appended to that item's recipes (no duplicates: same id, else same folded title).
 */
export function addGroupsToShopping(groups: ShoppingGroup[], existing: ExistingShoppingItem[]): ShoppingAddition {
  const key = (name: string, unit: string | null) => `${shoppingMergeKey(name)}|${unit ?? ""}`;
  type Existing = { kind: "existing"; id: string; name: string; quantity: number | null; unit: string | null; recipes: ShoppingRecipeRef[]; quantityChanged: boolean; recipesChanged: boolean };
  type Slot = Existing | { kind: "new"; index: number };
  const byKey = new Map<string, Slot>();
  const order: Existing[] = [];
  for (const it of existing) {
    if (it.isChecked || it.deleted) continue;
    const slot: Existing = { kind: "existing", id: it.id, name: it.name, quantity: it.quantity, unit: it.unit, recipes: shoppingItemRecipes(it), quantityChanged: false, recipesChanged: false };
    byKey.set(key(it.name, it.unit), slot);
    order.push(slot);
  }
  const added: NewShoppingItem[] = [];
  for (const group of groups) {
    const factor = group.factor ?? 1;
    const recipe = group.recipe && group.recipe.title.trim() ? group.recipe : null;
    for (const line of group.lines) {
      const p = parseIngredient(line);
      if (p.isSection || p.name.length === 0) continue;
      const quantity = p.quantity === null ? null : Math.max(p.quantity, p.quantityMax ?? 0) * factor;
      const k = key(p.name, p.unit);
      const slot = byKey.get(k);
      if (slot?.kind === "existing") {
        if (quantity !== null) {
          slot.quantity = (slot.quantity ?? 0) + quantity;
          slot.quantityChanged = true;
        }
        const next = withShoppingRecipe(slot.recipes, recipe);
        if (next !== slot.recipes) {
          slot.recipes = next;
          slot.recipesChanged = true;
        }
      } else if (slot?.kind === "new") {
        const item = added[slot.index]!;
        if (quantity !== null) item.quantity = (item.quantity ?? 0) + quantity;
        item.recipes = withShoppingRecipe(item.recipes, recipe);
      } else {
        added.push({ name: p.name, quantity, unit: p.unit, category: categorize(p.name), recipes: withShoppingRecipe([], recipe) });
        byKey.set(k, { kind: "new", index: added.length - 1 });
      }
    }
  }
  const merged = order.flatMap((s) =>
    s.quantityChanged || s.recipesChanged
      ? [{ id: s.id, name: s.name, quantity: s.quantity, unit: s.unit, recipes: s.recipes, quantityChanged: s.quantityChanged, recipesChanged: s.recipesChanged }]
      : [],
  );
  return { added, merged };
}

/** `addGroupsToShopping` with a single group. */
export function addLinesToShopping(lines: string[], existing: ExistingShoppingItem[], factor = 1, recipe: ShoppingRecipeRef | null = null): ShoppingAddition {
  return addGroupsToShopping([{ lines, factor, recipe }], existing);
}

/** Scale factor to take a recipe of `original` servings to `servings` (1 when either is unknown). */
export function servingsFactor(original: number | null | undefined, servings: number | null | undefined): number {
  return servings && original ? servings / original : 1;
}

/** A recipe's ingredients (text of each item) scaled to `servings`. */
export function addRecipeToShopping(
  recipe: { ingredients: { name: string | null; items: { text: string }[] }[]; yield?: { servings: number | null } | null },
  existing: ExistingShoppingItem[],
  servings?: number | null,
  ref: ShoppingRecipeRef | null = null,
): ShoppingAddition {
  const lines = recipe.ingredients.flatMap((s) => s.items.map((i) => i.text));
  return addLinesToShopping(lines, existing, servingsFactor(recipe.yield?.servings, servings), ref);
}
