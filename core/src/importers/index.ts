/**
 * @panko/core/importers — deterministic importers for exports from other apps (docs/IMPORTERS.md). Pure, no DOM:
 * the web runs them in a worker without an account; the server, as an archive import job.
 */
import { formatMinutes } from "../domain/time";
import { normalizeTitle } from "../domain/text";
import { splitLines, toSections } from "../domain/sections";
import { normalizeUrl } from "../recipe/url";
import { defaultName } from "../domain/lexicon";
import { nutritionFromText } from "./nutrition";
import type { PankoRecipe } from "../schema/generated/types/index";
import { fallbackRecipeId, isEmptyRecipe } from "./common";
import { croutonRecipe } from "./crouton";
import { archiveEntries, decodeText, detectFormat, findShallow, isGzip, type DetectedFormat } from "./detect";
import { mealieBackupRecipes, mealiePhotoPath, mealieRecipe } from "./mealie";
import { melaRecipe } from "./mela";
import { paprikaRecipe } from "./paprika";
import { recipeKeeperRecipes } from "./recipekeeper";
import { imageType } from "./rules";
import { findRecipes, htmlRecipes, schemaOrgRecipe } from "./schemaorg";
import type { ArchiveFormat, ArchiveRecipe } from "./types";
import { MAX_ENTRY_BYTES, gunzip, readZipEntry, type ZipEntry } from "./zip";

export * from "./rules";
export * from "./types";
export * from "./common";
export { croutonRecipe, croutonIngredientLine } from "./crouton";
export { paprikaRecipe } from "./paprika";
export { melaRecipe } from "./mela";
export { recipeKeeperRecipes, type RecipeKeeperItem } from "./recipekeeper";
export { findRecipes, htmlRecipes, schemaOrgRecipe } from "./schemaorg";
export { mealieRecipe, mealieBackupRecipes, mealieIngredientLines } from "./mealie";
export { detectFormat, classifyJson, isIgnoredEntry, archiveEntries, type DetectedFormat } from "./detect";
export { isZip, zipEntries, readZipEntry, readZipEntrySync, gunzip, MAX_ENTRY_BYTES, writeZip, crc32, type ZipInput } from "./zip";
export * from "./panko-archive";
export * from "./panko-export";

/** Display name of each format (the same in every language). */
export const FORMAT_NAMES: Record<ArchiveFormat, string> = {
  crouton: "Crouton",
  paprika: "Paprika",
  mela: "Mela",
  recipekeeper: "Recipe Keeper",
  schemaorg: "schema.org",
  mealie: "Mealie",
};

export interface ArchiveItem {
  /** Entry (or file) name; `"<entry>#<n>"` for entries with several recipes. */
  entry: string;
  recipe: ArchiveRecipe | null;
  /** Error code of the entry: `not_a_recipe`, `unreadable`, `unsupported_compression`, `too_large`. */
  error: string | null;
  /** Total recipes expected to be read (an estimate refined when opening entries with several recipes). */
  total: number;
}

const ENTRY_ERRORS = new Set(["not_a_recipe", "unreadable", "unsupported_compression", "too_large"]);
const errorCode = (e: unknown) => (e instanceof Error && ENTRY_ERRORS.has(e.message) ? e.message : "unreadable");

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(decodeText(bytes));
  } catch {
    throw new Error("unreadable");
  }
}

async function paprikaJson(bytes: Uint8Array): Promise<unknown> {
  if (!isGzip(bytes)) return parseJson(bytes);
  let raw: Uint8Array;
  try {
    raw = await gunzip(bytes);
  } catch {
    throw new Error("unreadable");
  }
  if (raw.length > MAX_ENTRY_BYTES) throw new Error("too_large");
  return parseJson(raw);
}

const dirOf = (name: string) => name.slice(0, name.lastIndexOf("/") + 1);

/**
 * Walks an export file recipe by recipe (docs/IMPORTERS.md §4): detects the format, reads the zip entry by
 * entry and assigns each recipe its stable id (§4.4). Throws `unknown_format` if not recognized and `unreadable_file` if the
 * container cannot be read.
 */
export async function* importArchive(fileName: string, bytes: Uint8Array, detected?: DetectedFormat): AsyncGenerator<ArchiveItem> {
  const det = detected ?? detectFormat(fileName, bytes);
  if (det.format === "unknown") throw new Error(det.container === null ? "unreadable_file" : "unknown_format");
  const format = det.format;
  const seen = new Map<string, number>();
  let total = 0;
  const item = (entry: string, recipe: ArchiveRecipe | null, error?: unknown): ArchiveItem => {
    if (recipe && isEmptyRecipe(recipe)) return { entry, recipe: null, error: "not_a_recipe", total };
    if (!recipe) return { entry, recipe: null, error: errorCode(error), total };
    if (!recipe.id) {
      const key = `${normalizeTitle(recipe.title)}\n${recipe.sourceURL ?? ""}`;
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      recipe.id = fallbackRecipeId(format, recipe.title, recipe.sourceURL, n);
    }
    return { entry, recipe, error: null, total };
  };

  if (det.container === "file") {
    total = 1;
    let recipes: ArchiveRecipe[];
    let multi = false;
    try {
      switch (format) {
        case "crouton":
          recipes = [croutonRecipe(parseJson(bytes))];
          break;
        case "paprika":
          recipes = [paprikaRecipe(await paprikaJson(bytes))];
          break;
        case "mela":
          recipes = [melaRecipe(parseJson(bytes))];
          break;
        case "mealie":
          recipes = [mealieRecipe(parseJson(bytes))];
          break;
        case "recipekeeper":
          multi = true;
          recipes = recipeKeeperRecipes(decodeText(bytes)).map((x) => x.recipe);
          break;
        case "schemaorg": {
          multi = true;
          const text = decodeText(bytes);
          recipes = (text.startsWith("<") ? htmlRecipes(text) : findRecipes(parseJson(bytes))).map(schemaOrgRecipe);
          break;
        }
        default:
          recipes = [];
      }
    } catch (e) {
      yield item(fileName, null, e);
      return;
    }
    total = recipes.length;
    for (const [i, r] of recipes.entries()) yield item(multi ? `${fileName}#${i}` : fileName, r);
    return;
  }

  let entries: ZipEntry[];
  try {
    entries = archiveEntries(bytes);
  } catch {
    throw new Error("unreadable_file");
  }
  const byName = new Map(entries.map((e) => [e.name, e]));
  const byLower = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  const find = (path: string) => byName.get(path) ?? byLower.get(path.toLowerCase());
  const has = (path: string) => find(path) !== undefined;
  const read = (e: ZipEntry) => readZipEntry(bytes, e);
  const readPhoto = async (path: string | null): Promise<Uint8Array | null> => {
    const e = path ? find(path) : undefined;
    if (!e) return null;
    try {
      return await read(e);
    } catch {
      return null;
    }
  };
  const withExt = (...exts: string[]) => entries.filter((e) => exts.some((x) => e.name.toLowerCase().endsWith(x)));

  // Formats with one recipe per entry.
  const single: Partial<Record<ArchiveFormat, [string, (b: Uint8Array) => Promise<ArchiveRecipe>]>> = {
    crouton: [".crumb", async (b) => croutonRecipe(parseJson(b))],
    paprika: [".paprikarecipe", async (b) => paprikaRecipe(await paprikaJson(b))],
    mela: [".melarecipe", async (b) => melaRecipe(parseJson(b))],
  };
  const one = single[format];
  if (one) {
    const list = withExt(one[0]);
    total = list.length;
    for (const e of list) {
      let r: ArchiveRecipe;
      try {
        r = await one[1](await read(e));
      } catch (err) {
        yield item(e.name, null, err);
        continue;
      }
      yield item(e.name, r);
    }
    return;
  }

  if (format === "recipekeeper") {
    const html = findShallow(entries, "recipes.html")!;
    total = 1;
    let list: ReturnType<typeof recipeKeeperRecipes>;
    try {
      list = recipeKeeperRecipes(decodeText(await read(html)));
    } catch (err) {
      yield item(html.name, null, err);
      return;
    }
    total = list.length;
    const dir = dirOf(html.name);
    for (const [i, { recipe, photos }] of list.entries()) {
      for (const src of photos) {
        const rel = src.trim().replace(/^\.\//, "");
        if (!rel || rel.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.split(/[\\/]/).includes("..")) continue;
        let decoded = rel;
        try {
          decoded = decodeURIComponent(rel);
        } catch {
          /* as is */
        }
        const photo = (await readPhoto(dir + rel)) ?? (decoded !== rel ? await readPhoto(dir + decoded) : null);
        if (photo) recipe.images.push(photo);
      }
      yield item(`${html.name}#${i}`, recipe);
    }
    return;
  }

  if (format === "mealie") {
    const db = findShallow(entries, "database.json");
    if (db) {
      total = 1;
      let list: ArchiveRecipe[];
      try {
        list = mealieBackupRecipes(parseJson(await read(db)));
      } catch (err) {
        yield item(db.name, null, err);
        return;
      }
      total = list.length;
      const root = dirOf(db.name);
      for (const [i, r] of list.entries()) {
        const ids = [r.id, r.id?.replace(/-/g, "")].filter((x): x is string => !!x);
        const photo = await readPhoto(mealiePhotoPath(ids.map((id) => `${root}data/recipes/${id}/images/`), has));
        if (photo) r.images.push(photo);
        yield item(`${db.name}#${i}`, r);
      }
      return;
    }
    const list = withExt(".json");
    total = list.length;
    for (const e of list) {
      let r: ArchiveRecipe;
      try {
        r = mealieRecipe(parseJson(await read(e)));
      } catch (err) {
        yield item(e.name, null, err);
        continue;
      }
      const dir = dirOf(e.name);
      const photo = await readPhoto(mealiePhotoPath([`${dir}images/`, dir], has));
      if (photo) r.images.push(photo);
      yield item(e.name, r);
    }
    return;
  }

  // schema.org: zip of .json files (Nextcloud Cookbook: <Recipe>/recipe.json + full.jpg).
  const list = withExt(".json");
  total = list.length;
  for (const e of list) {
    let objs: ReturnType<typeof findRecipes>;
    try {
      objs = findRecipes(parseJson(await read(e)));
    } catch (err) {
      yield item(e.name, null, err);
      continue;
    }
    total += objs.length - 1;
    const dir = dirOf(e.name);
    const fullPath = ["jpg", "jpeg", "png", "webp"].map((x) => `${dir}full.${x}`).find(has) ?? null;
    for (const [i, o] of objs.entries()) {
      const r = schemaOrgRecipe(o);
      const full = await readPhoto(fullPath);
      if (full) r.images.unshift(full);
      yield item(`${e.name}#${i}`, r);
    }
  }
}

/** Valid photos of an imported recipe (image signature; max. 20, §1): original bytes and their type. */
export function archiveImages(r: ArchiveRecipe): { bytes: Uint8Array; type: NonNullable<ReturnType<typeof imageType>> }[] {
  const out: { bytes: Uint8Array; type: NonNullable<ReturnType<typeof imageType>> }[] = [];
  for (const bytes of r.images) {
    const type = imageType(bytes);
    if (type) out.push({ bytes, type });
    if (out.length >= 20) break;
  }
  return out;
}

/** Stable id of the imported recipe (`importArchive` already fills it in; §4.4). */
export function archiveRecipeId(r: ArchiveRecipe): string {
  return r.id ?? fallbackRecipeId(r.format, r.title, r.sourceURL);
}

/** Imported recipe → Panko Recipe JSON (images are added when saved as blobs). */
export function archiveToPankoRecipe(r: ArchiveRecipe): PankoRecipe {
  const url = r.sourceURL ? normalizeUrl(r.sourceURL) : null;
  return {
    title: r.title || defaultName("untitledRecipe"),
    summary: r.summary,
    language: null,
    source: url
      ? url.platform
        ? { kind: "video", url: url.url, name: r.sourceName, platform: url.platform }
        : { kind: "web", url: url.url, name: r.sourceName }
      : r.sourceName
        ? { kind: "manual", url: null, name: r.sourceName }
        : null,
    author: null,
    yield: r.servings > 0 ? { servings: Math.min(1000, r.servings), text: null } : null,
    prepTime: r.prepMinutes > 0 ? formatMinutes(r.prepMinutes) : null,
    cookTime: r.cookMinutes > 0 ? formatMinutes(r.cookMinutes) : null,
    totalTime: null,
    ingredients: toSections(splitLines(r.ingredientsText), "ingredients") as PankoRecipe["ingredients"],
    steps: toSections(splitLines(r.stepsText), "steps") as PankoRecipe["steps"],
    notes: r.notes,
    nutrition: nutritionFromText(r.nutrition),
    images: [],
    video: url?.platform ? { url: url.url, platform: url.platform } : null,
    categories: [],
    cuisines: [],
    tags: r.tags.map((t) => t.name),
    rating: r.rating,
    isFavorite: r.isFavorite,
    ...(r.createdAt !== null ? { createdAt: r.createdAt } : {}),
  };
}
