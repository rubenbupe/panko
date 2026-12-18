/**
 * Recipe Keeper: `recipes.html` (loose or in a zip with `images/`) — docs/IMPORTERS.md §7; vectors recipekeeper.json.
 * Non-strict HTML: read with core's tolerant parser and only through `itemprop`.
 */
import { decodeEntities, oneLine } from "../domain/text";
import { parseHtml, textOf, walk, type HtmlElement } from "../recipe/html";
import {
  blueTags, cleanIngredientLine, cleanStepLine, emptyRecipe, nativeRecipeId, nutritionText, parseDurationText, parseServingsText,
  ratingOf, recipeTimes, sectionHeader, source, uniqueNames, type NutritionKey,
} from "./common";
import type { ArchiveRecipe } from "./types";

export interface RecipeKeeperItem {
  recipe: ArchiveRecipe;
  /** Photo paths as they come in `src` (relative to the folder of `recipes.html`), in order. */
  photos: string[];
}

const NUTRITION: [string, NutritionKey, string][] = [
  ["recipeNutServingSize", "servingSize", ""],
  ["recipeNutCalories", "calories", ""],
  ["recipeNutTotalFat", "fat", "g"],
  ["recipeNutSaturatedFat", "saturatedFat", "g"],
  ["recipeNutTotalCarbohydrate", "carbohydrate", "g"],
  ["recipeNutSugars", "sugar", "g"],
  ["recipeNutDietaryFiber", "fiber", "g"],
  ["recipeNutProtein", "protein", "g"],
  ["recipeNutSodium", "sodium", "mg"],
  ["recipeNutCholesterol", "cholesterol", "mg"],
];

const propOf = (el: HtmlElement) => (el.attrs.itemprop ?? "").replace(/\/+$/, "").trim();
const text = (el: HtmlElement) => oneLine(decodeEntities(textOf(el)));
const valueOf = (el: HtmlElement) => (el.tag === "meta" ? oneLine(el.attrs.content ?? "") : text(el));
const classes = (el: HtmlElement) => (el.attrs.class ?? "").split(/\s+/);

/** Text outside `<b>`/`<strong>` (to tell whether a whole `<p>` is a header). */
function plainText(el: HtmlElement): string {
  let out = "";
  for (const c of el.children) {
    if (typeof c === "string") out += c;
    else if (c.tag !== "b" && c.tag !== "strong") out += plainText(c);
  }
  return out;
}
const hasBold = (el: HtmlElement): boolean => el.children.some((c) => typeof c !== "string" && (c.tag === "b" || c.tag === "strong" || hasBold(c)));

function blockLines(el: HtmlElement, kind: "ingredients" | "steps"): string[] {
  const clean = kind === "ingredients" ? cleanIngredientLine : cleanStepLine;
  const ps = [...walk(el)].filter((c) => c.tag === "p");
  if (!ps.length) {
    return decodeEntities(textOf(el, true))
      .split(/\r\n|\r|\n/)
      .map(clean)
      .filter((l): l is string => l !== null);
  }
  const out: string[] = [];
  for (const p of ps) {
    const t = text(p);
    if (!t) continue;
    const line = hasBold(p) && !oneLine(decodeEntities(plainText(p))) ? sectionHeader(t) : clean(t);
    if (line) out.push(line);
  }
  return out;
}

function readRecipe(block: HtmlElement): RecipeKeeperItem {
  const r = emptyRecipe("recipekeeper");
  const props = new Map<string, HtmlElement[]>();
  for (const el of walk(block)) {
    const p = propOf(el);
    if (!p) continue;
    if (!props.has(p)) props.set(p, []);
    props.get(p)!.push(el);
  }
  const first = (p: string) => props.get(p)?.[0];
  const values = (p: string) => (props.get(p) ?? []).map(valueOf).filter(Boolean);
  const one = (p: string) => {
    const el = first(p);
    return el ? valueOf(el) : "";
  };
  r.id = nativeRecipeId("recipekeeper", one("recipeId"));
  r.isFavorite = /^true$/i.test(one("recipeIsFavourite"));
  r.rating = ratingOf(one("recipeRating"));
  r.title = one("name");
  r.tags = blueTags([...values("recipeCourse"), ...values("recipeCategory")]);
  r.folders = uniqueNames(values("recipeCollection"));
  const src = one("recipeSource");
  Object.assign(r, source([src], src));
  r.servings = parseServingsText(one("recipeYield"));
  Object.assign(r, recipeTimes(parseDurationText(one("prepTime")), parseDurationText(one("cookTime")), null));
  const ing = first("recipeIngredients");
  if (ing) r.ingredientsText = blockLines(ing, "ingredients").join("\n");
  const dir = first("recipeDirections");
  if (dir) r.stepsText = blockLines(dir, "steps").join("\n");
  const notes = first("recipeNotes");
  if (notes) {
    const ps = [...walk(notes)].filter((c) => c.tag === "p");
    r.notes = ps.length
      ? ps.map(text).filter(Boolean).join("\n")
      : decodeEntities(textOf(notes)).replace(/\r\n?/g, "\n").trim();
  }
  const nut: Partial<Record<NutritionKey, string>> = {};
  for (const [prop, key, unit] of NUTRITION) {
    const v = one(prop);
    if (v) nut[key] = unit && /^\d+(?:[.,]\d+)?$/.test(v) ? `${v} ${unit}` : v;
  }
  r.nutrition = nutritionText(nut);
  const numbered: [number, string][] = [];
  for (const [p, els] of props) {
    const m = /^photo(\d+)$/.exec(p);
    if (!m) continue;
    for (const el of els) if (el.attrs.src) numbered.push([Number(m[1]), el.attrs.src]);
  }
  numbered.sort((a, b) => a[0] - b[0]);
  let photos = numbered.map(([, s]) => s);
  if (!photos.length) {
    const img = [...walk(block)].find((el) => el.tag === "img" && classes(el).includes("recipe-photo") && el.attrs.src);
    if (img) photos = [img.attrs.src!];
  }
  return { recipe: r, photos };
}

/** Every recipe in a `recipes.html`, in document order. */
export function recipeKeeperRecipes(html: string): RecipeKeeperItem[] {
  const root = parseHtml(html);
  const out: RecipeKeeperItem[] = [];
  const visit = (el: HtmlElement) => {
    for (const c of el.children) {
      if (typeof c === "string") continue;
      if (c.tag === "div" && classes(c).includes("recipe-details")) out.push(readRecipe(c));
      else visit(c);
    }
  };
  visit(root);
  return out;
}
