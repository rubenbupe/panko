/** Panko Recipe JSON drafts: validation (AR §8.7), normalization and recipe ⇄ `recipe` record conversion. */
import { cleanHtml, decodeEntities, fold } from "../domain/text";
import { ingredientItem, type IngredientItem, type StepItem } from "../domain/sections";
import { parseIngredient } from "../domain/ingredient";
import { normalizeDuration, parseMinutes } from "../domain/time";
import { issuesOf, validators } from "../schema/index";
import type { PankoRecipe } from "../schema/generated/types/index";
import { normalizeUrl } from "./url";
import { defaultName } from "../domain/lexicon";

export interface DraftValidation {
  ok: boolean;
  /** Readable errors (schema + semantic rules), for AI escalation. */
  errors: string[];
}

const LEADING_NUMBER = /^\d+[.)]\s/;
const MAX_DURATION_MIN = 7 * 24 * 60;

/** `panko-recipe.schema.json` schema + semantic rules (AR §8.7). */
export function validateDraft(recipe: unknown, opts: { videoDurationSec?: number | null } = {}): DraftValidation {
  const errors: string[] = [];
  const v = validators.pankoRecipe;
  if (!v(recipe)) {
    for (const i of issuesOf(v).slice(0, 20)) errors.push(`${i.path || "/"} ${i.message}`);
    return { ok: false, errors };
  }
  const r = recipe as PankoRecipe;
  if (!r.title.trim()) errors.push("/title is empty");
  const ingredients = r.ingredients.flatMap((s) => s.items);
  const steps = r.steps.flatMap((s) => s.items);
  if (ingredients.length < 1) errors.push("/ingredients necesita al menos 1 ingrediente");
  if (steps.length < 1) errors.push("/steps necesita al menos 1 paso");
  if (r.yield?.servings !== null && r.yield?.servings !== undefined && (r.yield.servings < 1 || r.yield.servings > 1000)) errors.push("/yield/servings outside 1–1000");
  for (const k of ["prepTime", "cookTime", "totalTime"] as const) {
    const d = r[k];
    if (d === null || d === undefined) continue;
    const m = parseMinutes(d);
    if (m === null) errors.push(`/${k} is not a valid ISO 8601 duration`);
    else if (m > MAX_DURATION_MIN) errors.push(`/${k} exceeds 7 days`);
  }
  let lastStart = -1;
  const dur = opts.videoDurationSec ?? r.video?.durationSec ?? null;
  steps.forEach((s, i) => {
    if (LEADING_NUMBER.test(s.text)) errors.push(`/steps step ${i + 1} starts with numbering`);
    if (s.video) {
      if (dur !== null && s.video.start > dur + 1) errors.push(`/steps step ${i + 1}: video.start beyond the duration`);
      if (s.video.end !== null && s.video.end !== undefined && s.video.end < s.video.start) errors.push(`/steps paso ${i + 1}: video.end < start`);
      if (s.video.start < lastStart) errors.push(`/steps step ${i + 1}: non-increasing video timestamps`);
      lastStart = s.video.start;
    }
  });
  const seen = new Set<string>();
  ingredients.forEach((it, i) => {
    if (LEADING_NUMBER.test(it.text)) errors.push(`/ingredients ${i + 1} starts with numbering`);
    const k = it.text.trim().toLowerCase();
    if (seen.has(k)) errors.push(`/ingredients exact duplicate: "${it.text}"`);
    seen.add(k);
  });
  return { ok: errors.length === 0, errors };
}

const BULLET = /^(?:[-–—•·*▪◦●○✓✔]+\s*|\d+\s*[.)]\s+|paso\s+\d+\s*[:.)-]\s*|step\s+\d+\s*[:.)-]\s*)/i;
const tidy = (s: string) => decodeEntities(cleanHtml(s)).replace(/\s+/g, " ").trim();
const tidyLine = (s: string) => tidy(s).replace(BULLET, "").trim();
const tidyMultiline = (s: string) =>
  decodeEntities(s)
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

function dedupe<T>(xs: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = key(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Common draft post-processing (AR §8.7). Does not mutate the input. */
export function normalizeDraft(input: PankoRecipe, opts: { language?: string | null } = {}): PankoRecipe {
  const r: PankoRecipe = JSON.parse(JSON.stringify(input));
  r.title = tidy(r.title).slice(0, 300) || defaultName("untitledRecipe", opts.language || undefined);
  r.summary = tidyMultiline(r.summary ?? "").slice(0, 5000);
  r.notes = tidyMultiline(r.notes ?? "").slice(0, 20000);
  r.ingredients = r.ingredients
    .map((s) => ({
      name: s.name ? tidy(s.name).replace(/:$/, "").trim() || null : null,
      items: s.items
        .map((it): IngredientItem | null => {
          const text = tidyLine(it.text);
          if (!text) return null;
          const parsed = ingredientItem(text);
          const out: IngredientItem = { ...it, text };
          if (out.quantity === undefined) out.quantity = parsed.quantity ?? null;
          if (out.quantityMax === undefined) out.quantityMax = parsed.quantityMax ?? null;
          if (out.unit === undefined) out.unit = parsed.unit ?? null;
          if (out.name === undefined || out.name === null || !String(out.name).trim()) out.name = parsed.name ?? (parseIngredient(text).name || null);
          return out;
        })
        .filter((x): x is IngredientItem => x !== null),
    }))
    .filter((s) => s.items.length > 0) as PankoRecipe["ingredients"];
  r.steps = r.steps
    .map((s) => ({
      name: s.name ? tidy(s.name).replace(/:$/, "").trim() || null : null,
      items: s.items
        .map((it): StepItem | null => {
          const text = tidyLine(it.text);
          return text ? ({ ...it, text } as StepItem) : null;
        })
        .filter((x): x is StepItem => x !== null),
    }))
    .filter((s) => s.items.length > 0) as PankoRecipe["steps"];
  for (const k of ["prepTime", "cookTime", "totalTime"] as const) r[k] = r[k] ? normalizeDuration(r[k]) : null;
  if (r.totalTime && (r.prepTime || r.cookTime)) {
    const sum = (parseMinutes(r.prepTime) ?? 0) + (parseMinutes(r.cookTime) ?? 0);
    if (parseMinutes(r.totalTime) === sum) r.totalTime = null;
  }
  r.images = dedupe(r.images ?? [], (i) => (i as { hash?: string }).hash ?? (i as { url?: string }).url ?? "");
  r.tags = dedupe((r.tags ?? []).map((t) => tidy(t).slice(0, 60)).filter(Boolean), (t) => fold(t));
  r.categories = dedupe((r.categories ?? []).map(tidy).filter(Boolean), (t) => fold(t));
  r.cuisines = dedupe((r.cuisines ?? []).map(tidy).filter(Boolean), (t) => fold(t));
  if (r.source?.url) {
    const n = normalizeUrl(r.source.url);
    if (n) r.source = { ...r.source, url: n.url };
  }
  if (r.video?.url) {
    const n = normalizeUrl(r.video.url);
    if (n) r.video = { ...r.video, url: n.url, platform: r.video.platform ?? n.platform };
  }
  if (!r.language && opts.language) r.language = opts.language;
  return r;
}

/** Fields of a `recipe` record from a Panko Recipe JSON (without `deleted`/`createdAt` unless given). */
export function recipeToRecord(
  recipe: PankoRecipe,
  opts: { tagIds?: string[]; collectionIds?: string[]; createdAt?: number } = {},
): Record<string, unknown> {
  const images = (recipe.images ?? [])
    .filter((i): i is typeof i & { hash: string } => typeof (i as { hash?: unknown }).hash === "string")
    .map((i) => {
      const out: Record<string, unknown> = { hash: i.hash };
      for (const k of ["url", "width", "height", "alt"] as const) if (i[k] !== undefined) out[k] = i[k];
      if (typeof out.url === "string" && (out.url as string).startsWith("data:")) delete out.url;
      return out;
    });
  const values: Record<string, unknown> = {
    title: recipe.title,
    summary: recipe.summary ?? "",
    language: recipe.language ?? null,
    source: recipe.source ?? null,
    author: recipe.author ?? null,
    yield: recipe.yield ?? null,
    prepTime: recipe.prepTime ?? null,
    cookTime: recipe.cookTime ?? null,
    totalTime: recipe.totalTime ?? null,
    ingredients: recipe.ingredients,
    steps: recipe.steps,
    notes: recipe.notes ?? "",
    nutrition: recipe.nutrition ?? null,
    images,
    video: recipe.video ?? null,
    categories: recipe.categories ?? [],
    cuisines: recipe.cuisines ?? [],
    rating: recipe.rating ?? 0,
    isFavorite: recipe.isFavorite ?? false,
    collectionIds: opts.collectionIds ?? [],
    tagIds: opts.tagIds ?? [],
    deleted: false,
  };
  if (opts.createdAt !== undefined) values.createdAt = opts.createdAt;
  else if (recipe.createdAt !== undefined) values.createdAt = recipe.createdAt;
  return values;
}

/** Panko Recipe JSON from the values of a `recipe` record (`tagNames` resolves tagIds → names). */
export function recordToRecipe(
  id: string,
  values: Record<string, unknown>,
  opts: { tagNames?: (id: string) => string | null; updatedAt?: number; blobUrl?: (hash: string) => string } = {},
): PankoRecipe {
  const images = ((values.images as { hash: string; url?: string }[] | undefined) ?? []).map((i) => {
    const out: Record<string, unknown> = { ...i };
    if (!out.url && opts.blobUrl) out.url = opts.blobUrl(i.hash);
    return out;
  });
  const r: Record<string, unknown> = {
    format: "panko.recipe",
    formatVersion: 1,
    id,
    title: values.title,
    summary: values.summary ?? "",
    language: values.language ?? null,
    source: values.source ?? null,
    author: values.author ?? null,
    yield: values.yield ?? null,
    prepTime: values.prepTime ?? null,
    cookTime: values.cookTime ?? null,
    totalTime: values.totalTime ?? null,
    ingredients: values.ingredients ?? [],
    steps: values.steps ?? [],
    notes: values.notes ?? "",
    nutrition: values.nutrition ?? null,
    images,
    video: values.video ?? null,
    categories: values.categories ?? [],
    cuisines: values.cuisines ?? [],
    tags: ((values.tagIds as string[] | undefined) ?? []).map((t) => opts.tagNames?.(t) ?? null).filter((t): t is string => !!t),
    rating: values.rating ?? 0,
    isFavorite: values.isFavorite ?? false,
  };
  if (typeof values.createdAt === "number") r.createdAt = values.createdAt;
  if (opts.updatedAt !== undefined) r.updatedAt = opts.updatedAt;
  return r as unknown as PankoRecipe;
}
