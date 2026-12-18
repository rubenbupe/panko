/** Generic schema.org: `.json`, `.html` with JSON-LD/microdata, `.zip` of `.json` — docs/IMPORTERS.md §8; vectors schemaorg-archive.json. */
import { cleanHtml } from "../domain/text";
import { extractJsonLdBlocks } from "../recipe/html";
import { extractMicrodata } from "../recipe/schemaorg";
import {
  asArray, blueTags, cleanIngredientLine, cleanStepLine, emptyRecipe, isObj, nutritionText, nutritionValue, parseDate, parseDurationText,
  parseServingsText, recipeTimes, sectionHeader, source, sourceUuid, type Json, type NutritionKey,
} from "./common";
import { base64ToBytes } from "./rules";
import type { ArchiveRecipe } from "./types";

const typesOf = (o: Json): string[] =>
  asArray(o["@type"]).filter((t): t is string => typeof t === "string").map((t) => t.replace(/^https?:\/\/schema\.org\//i, ""));

/** Recipe object: `@type` includes Recipe, or no `@type` but with ingredients or instructions. */
const isRecipe = (o: Json) =>
  typesOf(o).includes("Recipe") || (o["@type"] === undefined && (o.recipeIngredient !== undefined || o.recipeInstructions !== undefined));

/** Every recipe in a JSON-LD value, depth-first and in order (does not descend into a recipe). */
export function findRecipes(value: unknown, out: Json[] = [], depth = 0): Json[] {
  if (depth > 20) return out;
  if (Array.isArray(value)) {
    for (const v of value) findRecipes(v, out, depth + 1);
  } else if (isObj(value)) {
    if (isRecipe(value)) out.push(value);
    else for (const v of Object.values(value)) if (isObj(v) || Array.isArray(v)) findRecipes(v, out, depth + 1);
  }
  return out;
}

/** Recipes of an HTML page: JSON-LD and, if there is none, microdata. */
export function htmlRecipes(html: string): Json[] {
  const out: Json[] = [];
  for (const block of extractJsonLdBlocks(html)) findRecipes(block, out);
  if (out.length) return out;
  const micro = extractMicrodata(html);
  return micro ? [micro] : [];
}

const firstString = (v: unknown): string => {
  for (const x of asArray(v)) if (typeof x === "string") return x;
  return "";
};
const clean = (v: unknown) => cleanHtml(firstString(v));
const splitClean = (s: string) => cleanHtml(s, true).split(/\r\n|\r|\n/);

function instructionLines(v: unknown, out: string[], depth = 0): void {
  if (depth > 10) return;
  for (const x of asArray(v)) {
    if (typeof x === "string") {
      for (const l of splitClean(x)) {
        const c = cleanStepLine(l);
        if (c) out.push(c);
      }
    } else if (isObj(x)) {
      const types = typesOf(x);
      if (types.includes("HowToSection")) {
        const h = sectionHeader(clean(x.name));
        if (h) out.push(h);
        instructionLines(x.itemListElement, out, depth + 1);
      } else if (types.includes("ItemList") || (x.itemListElement !== undefined && x.text === undefined)) {
        instructionLines(x.itemListElement, out, depth + 1);
      } else {
        const t = cleanHtml(firstString(x.text) || firstString(x.name) || firstString(x.item));
        const c = t ? cleanStepLine(t) : null;
        if (c) out.push(c);
      }
    }
  }
}

function tagNames(v: unknown): string[] {
  return asArray(v).flatMap((x) => (typeof x === "string" ? x.split(",").map((s) => cleanHtml(s)) : []));
}

function nameOf(v: unknown): string {
  for (const x of asArray(v)) {
    if (typeof x === "string" && x.trim()) return cleanHtml(x);
    if (isObj(x)) {
      const n = clean(x.name);
      if (n) return n;
    }
  }
  return "";
}

function urlOf(v: unknown): string {
  for (const x of asArray(v)) {
    if (typeof x === "string") return x;
    if (isObj(x) && typeof x["@id"] === "string") return x["@id"];
    if (isObj(x) && typeof x.url === "string") return x.url;
  }
  return "";
}

const NUTRITION_KEYS: [string, NutritionKey][] = [
  ["servingSize", "servingSize"],
  ["calories", "calories"],
  ["fatContent", "fat"],
  ["saturatedFatContent", "saturatedFat"],
  ["carbohydrateContent", "carbohydrate"],
  ["sugarContent", "sugar"],
  ["fiberContent", "fiber"],
  ["proteinContent", "protein"],
  ["sodiumContent", "sodium"],
  ["cholesterolContent", "cholesterol"],
];

function dataImages(v: unknown): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const x of asArray(v)) {
    const u = typeof x === "string" ? x : isObj(x) ? firstString(x.url) || firstString(x.contentUrl) : "";
    if (!/^data:image\/[^;,]+;base64,/i.test(u.trim())) continue;
    try {
      out.push(base64ToBytes(u.trim()));
    } catch {
      /* skipped */
    }
  }
  return out;
}

/** A schema.org/Recipe object → recipe (`image` URLs are not downloaded). */
export function schemaOrgRecipe(o: Json): ArchiveRecipe {
  const r = emptyRecipe("schemaorg");
  for (const c of [o["@id"], ...asArray(o.identifier)]) {
    const id = sourceUuid(isObj(c) ? c.value : c);
    if (id) {
      r.id = id;
      break;
    }
  }
  r.title = clean(o.name) || clean(o.headline);
  r.summary = clean(o.description);
  r.servings = parseServingsText(o.recipeYield);
  Object.assign(r, recipeTimes(parseDurationText(firstString(o.prepTime)), parseDurationText(firstString(o.cookTime)), parseDurationText(firstString(o.totalTime))));
  const ingredients: string[] = [];
  for (const x of asArray(o.recipeIngredient ?? o.ingredients)) {
    if (typeof x !== "string") continue;
    for (const l of splitClean(x)) {
      const c = cleanIngredientLine(l);
      if (c) ingredients.push(c);
    }
  }
  r.ingredientsText = ingredients.join("\n");
  const steps: string[] = [];
  instructionLines(o.recipeInstructions, steps);
  r.stepsText = steps.join("\n");
  Object.assign(r, source([urlOf(o.url), urlOf(o.mainEntityOfPage)], nameOf(o.publisher)));
  r.tags = blueTags([...tagNames(o.recipeCategory), ...tagNames(o.recipeCuisine), ...tagNames(o.keywords)]);
  const n = isObj(o.nutrition) ? o.nutrition : null;
  if (n) {
    const values: Partial<Record<NutritionKey, string>> = {};
    for (const [k, key] of NUTRITION_KEYS) {
      const v = nutritionValue(Array.isArray(n[k]) ? n[k][0] : n[k], (s) => cleanHtml(s));
      if (v) values[key] = v;
    }
    r.nutrition = nutritionText(values);
  }
  r.images = dataImages(o.image);
  r.createdAt = parseDate(firstString(o.dateCreated));
  return r;
}
