/**
 * Mealie (v1–v3): recipe JSON (export, download, camelCase API) and backup (`database.json`) —
 * docs/IMPORTERS.md §9; vectors mealie.json.
 */
import { oneLine } from "../domain/text";
import {
  blueTags, cleanIngredientLine, cleanStepLine, emptyRecipe, isObj, nutritionText, nutritionValue, parseDate, parseDurationText,
  parseServingsText, ratingOf, recipeTimes, roundHalfUp, sectionHeader, source, sourceUuid, type Json, type NutritionKey,
} from "./common";
import { quantityText } from "./rules";
import type { ArchiveRecipe } from "./types";

const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
/** Value of a `snake_case` key or its camelCase API alias. */
const get = (o: Json, k: string): unknown => (o[k] !== undefined && o[k] !== null ? o[k] : o[camel(k)]);
const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : 0);
const objs = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);
/** Comparable ids: no hyphens, lowercase (§9.2). */
export const idKey = (v: unknown) => (typeof v === "string" ? v.replace(/-/g, "").toLowerCase() : typeof v === "number" ? String(v) : "");

const NUTRITION_KEYS: [string, string, NutritionKey][] = [
  ["calories", "calories", "calories"],
  ["fat_content", "fatContent", "fat"],
  ["saturated_fat_content", "saturatedFatContent", "saturatedFat"],
  ["carbohydrate_content", "carbohydrateContent", "carbohydrate"],
  ["sugar_content", "sugarContent", "sugar"],
  ["fiber_content", "fiberContent", "fiber"],
  ["protein_content", "proteinContent", "protein"],
  ["sodium_content", "sodiumContent", "sodium"],
  ["cholesterol_content", "cholesterolContent", "cholesterol"],
];

function nutrition(n: unknown): string {
  if (!isObj(n)) return "";
  const values: Partial<Record<NutritionKey, string>> = {};
  for (const [snake, camelKey, key] of NUTRITION_KEYS) {
    const v = nutritionValue(n[snake] ?? n[camelKey]);
    if (v) values[key] = v;
  }
  return nutritionText(values);
}

export interface MealieIngredient {
  title?: unknown;
  quantity?: unknown;
  unit?: unknown;
  food?: unknown;
  note?: unknown;
  display?: unknown;
  originalText?: unknown;
  referencedRecipeName?: unknown;
  disableAmount?: boolean;
}

/** Mealie ingredient → lines (optional header + the line) (§9.3). */
export function mealieIngredientLines(i: MealieIngredient): string[] {
  const out: string[] = [];
  const title = s(i.title);
  if (title) {
    const h = sectionHeader(title);
    if (h) out.push(h);
  }
  const unit = isObj(i.unit) ? i.unit : null;
  const food = isObj(i.food) ? i.food : null;
  let line: string;
  if (i.disableAmount || (!unit && !food)) {
    line = [i.note, i.display, i.originalText, i.referencedRecipeName].map(s).find(Boolean) ?? "";
  } else {
    const q = num(i.quantity);
    const many = q > 1;
    const parts: string[] = [];
    if (q > 0) parts.push(quantityText(q));
    if (unit) {
      const abbr = s(get(unit, "abbreviation"));
      const useAbbr = get(unit, "use_abbreviation") === true;
      const u = useAbbr && abbr ? (many && s(get(unit, "plural_abbreviation"))) || abbr : (many && s(get(unit, "plural_name"))) || s(unit.name);
      if (u) parts.push(u);
    }
    const f = food ? (many && s(get(food, "plural_name"))) || s(food.name) : "";
    if (f) parts.push(f);
    line = parts.join(" ");
    const note = s(i.note);
    if (note) line = f ? `${line}, ${note}` : `${line} ${note}`.trim();
  }
  const clean = line ? cleanIngredientLine(line) : null;
  if (clean) out.push(clean);
  return out;
}

function stepLines(steps: Json[]): string[] {
  const out: string[] = [];
  for (const st of steps) {
    const title = s(st.title);
    if (title) {
      const h = sectionHeader(title);
      if (h) out.push(h);
    }
    const t = cleanStepLine(typeof st.text === "string" ? st.text : "");
    if (t) out.push(t);
  }
  return out;
}

function notesOf(notes: Json[]): string {
  return notes
    .map((n) => [s(n.title), s(n.text)].filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n");
}

const minutes = (o: Json, k: string): number | null => {
  const secs = num(get(o, `${k}_seconds`));
  return secs > 0 ? Math.floor(secs / 60) : parseDurationText(get(o, k));
};

/** Scalar fields of a Mealie recipe (JSON or `recipes` row). */
function base(o: Json): ArchiveRecipe {
  const r = emptyRecipe("mealie");
  r.id = sourceUuid(o.id);
  r.title = oneLine(s(o.name));
  r.summary = s(o.description);
  const n = [num(get(o, "recipe_servings")), num(get(o, "recipe_yield_quantity"))].find((x) => x > 0);
  r.servings = n !== undefined ? Math.min(1000, roundHalfUp(n)) : parseServingsText(get(o, "recipe_yield") ?? null);
  const perform = minutes(o, "perform_time");
  Object.assign(r, recipeTimes(minutes(o, "prep_time"), perform ?? minutes(o, "cook_time"), minutes(o, "total_time")));
  Object.assign(r, source([get(o, "org_url") ?? o.orgURL], null));
  r.rating = ratingOf(o.rating);
  r.createdAt = parseDate(get(o, "created_at")) ?? parseDate(get(o, "date_added"));
  return r;
}

/** A Mealie recipe JSON (export, download or API) → recipe. */
export function mealieRecipe(o: unknown): ArchiveRecipe {
  if (!isObj(o)) throw new Error("not_a_recipe");
  const r = base(o);
  const names = (v: unknown) => objs(v).map((x) => x.name);
  r.tags = blueTags([...names(get(o, "recipe_category")), ...names(o.tags)]);
  const settings = isObj(o.settings) ? o.settings : {};
  const disableAll = get(settings, "disable_amount") === true;
  r.ingredientsText = objs(get(o, "recipe_ingredient"))
    .flatMap((i) => {
      const ref = get(i, "referenced_recipe");
      return mealieIngredientLines({
        title: i.title, quantity: i.quantity, unit: i.unit, food: i.food, note: i.note, display: i.display,
        originalText: get(i, "original_text"), referencedRecipeName: isObj(ref) ? ref.name : null,
        disableAmount: disableAll || get(i, "disable_amount") === true,
      });
    })
    .join("\n");
  r.stepsText = stepLines(objs(get(o, "recipe_instructions"))).join("\n");
  r.notes = notesOf(objs(o.notes));
  r.nutrition = nutrition(o.nutrition);
  return r;
}

/** Backup: one recipe per `recipes` row, with its related tables (§9.2). */
export function mealieBackupRecipes(db: unknown): ArchiveRecipe[] {
  if (!isObj(db)) throw new Error("unreadable");
  const table = (name: string) => objs(db[name]);
  const byId = (name: string) => new Map(table(name).map((row) => [idKey(row.id), row]));
  const groupBy = (name: string) => {
    const m = new Map<string, Json[]>();
    for (const row of table(name)) {
      const k = idKey(row.recipe_id);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(row);
    }
    return m;
  };
  const byPosition = (rows: Json[]) => rows.map((row, i) => ({ row, i })).sort((a, b) => num(a.row.position) - num(b.row.position) || a.i - b.i).map((x) => x.row);
  const recipes = table("recipes");
  const recipeNames = new Map(recipes.map((row) => [idKey(row.id), row.name]));
  const units = byId("ingredient_units");
  const foods = byId("ingredient_foods");
  const tags = byId("tags");
  const categories = byId("categories");
  const ingredients = groupBy("recipes_ingredients");
  const instructions = groupBy("recipe_instructions");
  const toTags = groupBy("recipes_to_tags");
  const toCategories = groupBy("recipes_to_categories");
  const notes = groupBy("notes");
  const nutritionRows = groupBy("recipe_nutrition");
  const settings = groupBy("recipe_settings");
  const users = groupBy("users_to_recipes");
  const favorites = groupBy("users_to_favorites");

  return recipes.map((row) => {
    const k = idKey(row.id);
    const r = base(row);
    r.tags = blueTags([
      ...(toCategories.get(k) ?? []).map((x) => categories.get(idKey(x.category_id))?.name),
      ...(toTags.get(k) ?? []).map((x) => tags.get(idKey(x.tag_id))?.name),
    ]);
    const disableAll = (settings.get(k) ?? []).some((x) => x.disable_amount === true);
    r.ingredientsText = byPosition(ingredients.get(k) ?? [])
      .flatMap((i) =>
        mealieIngredientLines({
          title: i.title, quantity: i.quantity, unit: units.get(idKey(i.unit_id)), food: foods.get(idKey(i.food_id)), note: i.note,
          display: i.display, originalText: i.original_text, referencedRecipeName: i.referenced_recipe_id ? recipeNames.get(idKey(i.referenced_recipe_id)) : null,
          disableAmount: disableAll || i.disable_amount === true,
        }),
      )
      .join("\n");
    r.stepsText = stepLines(byPosition(instructions.get(k) ?? [])).join("\n");
    r.notes = notesOf(notes.get(k) ?? []);
    r.nutrition = nutrition(nutritionRows.get(k)?.[0]);
    const ur = users.get(k) ?? [];
    r.isFavorite = ur.some((x) => x.is_favorite === true || x.is_favorite === 1) || (favorites.get(k) ?? []).length > 0;
    if (r.rating === 0) {
      const ratings = ur.map((x) => num(x.rating)).filter((x) => x > 0);
      if (ratings.length) r.rating = ratingOf(ratings.reduce((a, b) => a + b, 0) / ratings.length);
    }
    return r;
  });
}

const PHOTO_NAMES = ["original", "min-original", "tiny-original"];
const PHOTO_EXTS = ["webp", "jpg", "jpeg", "png"];

/** Path of a recipe's photo among the zip entries (`dirs` in search order, with a trailing "/" or empty). */
export function mealiePhotoPath(dirs: string[], has: (path: string) => boolean): string | null {
  for (const name of PHOTO_NAMES) for (const dir of dirs) for (const ext of PHOTO_EXTS) if (has(`${dir}${name}.${ext}`)) return `${dir}${name}.${ext}`;
  return null;
}
