/** Mela: `.melarecipes` (zip of JSON) / `.melarecipe` (JSON) — docs/IMPORTERS.md §6; vectors mela.json. */
import { oneLine } from "../domain/text";
import {
  blueTags, emptyRecipe, isObj, melaDate, nativeRecipeId, notesText, parseDurationText, parseServingsText, recipeTimes, source,
  stripMarkdown, textLines,
} from "./common";
import { base64ToBytes } from "./rules";
import type { ArchiveRecipe } from "./types";

const md = (v: unknown) => notesText(typeof v === "string" ? stripMarkdown(v) : "");

/** An already parsed `.melarecipe` → recipe. */
export function melaRecipe(o: unknown): ArchiveRecipe {
  if (!isObj(o)) throw new Error("not_a_recipe");
  const r = emptyRecipe("mela");
  r.id = nativeRecipeId("mela", o.id);
  r.title = oneLine(typeof o.title === "string" ? o.title : "");
  r.summary = md(o.text);
  r.ingredientsText = textLines(o.ingredients, "ingredients").join("\n");
  r.stepsText = textLines(o.instructions, "steps").join("\n");
  r.notes = md(o.notes);
  r.nutrition = md(o.nutrition);
  r.servings = parseServingsText(o.yield);
  Object.assign(r, recipeTimes(parseDurationText(o.prepTime), parseDurationText(o.cookTime), parseDurationText(o.totalTime)));
  Object.assign(r, source([o.link], o.link));
  const cats = Array.isArray(o.categories) ? [...o.categories] : [];
  if (o.wantToCook === true) cats.push("Por probar");
  r.tags = blueTags(cats);
  r.isFavorite = o.favorite === true;
  r.createdAt = melaDate(o.date);
  for (const b64 of Array.isArray(o.images) ? o.images : []) {
    if (typeof b64 !== "string" || !b64.trim()) continue;
    try {
      r.images.push(base64ToBytes(b64));
    } catch {
      /* skipped */
    }
  }
  return r;
}
