/** Paprika 3: `.paprikarecipes` (zip of gzip) / `.paprikarecipe` (gzip or JSON) — docs/IMPORTERS.md §5; vectors paprika.json. */
import { oneLine } from "../domain/text";
import {
  blueTags, emptyRecipe, isObj, nativeRecipeId, notesText, parseDate, parseDurationText, parseServingsText, ratingOf, recipeTimes,
  source, textLines,
} from "./common";
import { base64ToBytes } from "./rules";
import type { ArchiveRecipe } from "./types";

const truthy = (v: unknown) => v === true || v === 1 || v === "1" || (typeof v === "string" && v.toLowerCase() === "true");

function decode(b64: unknown): Uint8Array | null {
  if (typeof b64 !== "string" || !b64.trim()) return null;
  try {
    return base64ToBytes(b64);
  } catch {
    return null;
  }
}

/** An already parsed Paprika JSON → recipe. */
export function paprikaRecipe(o: unknown): ArchiveRecipe {
  if (!isObj(o)) throw new Error("not_a_recipe");
  const r = emptyRecipe("paprika");
  r.id = nativeRecipeId("paprika", o.uid);
  r.title = oneLine(typeof o.name === "string" ? o.name : "");
  r.summary = notesText(o.description);
  r.ingredientsText = textLines(o.ingredients, "ingredients").join("\n");
  r.stepsText = textLines(o.directions, "steps").join("\n");
  r.notes = notesText(o.notes);
  r.nutrition = notesText(o.nutritional_info);
  r.servings = parseServingsText(o.servings);
  Object.assign(r, recipeTimes(parseDurationText(o.prep_time), parseDurationText(o.cook_time), parseDurationText(o.total_time)));
  Object.assign(r, source([o.source_url, o.source], o.source));
  r.rating = ratingOf(o.rating);
  r.tags = blueTags(Array.isArray(o.categories) ? o.categories : []);
  r.isFavorite = truthy(o.on_favorites);
  const used = new Set<string>();
  const main = decode(o.photo_data);
  if (main) {
    r.images.push(main);
    used.add(String(o.photo_data).replace(/\s+/g, ""));
  }
  for (const p of Array.isArray(o.photos) ? o.photos : []) {
    if (!isObj(p) || typeof p.data !== "string") continue;
    const key = p.data.replace(/\s+/g, "");
    if (used.has(key)) continue;
    const bytes = decode(p.data);
    if (!bytes) continue;
    used.add(key);
    r.images.push(bytes);
  }
  r.createdAt = parseDate(o.created);
  return r;
}
