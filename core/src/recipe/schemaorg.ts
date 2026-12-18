/** schema.org/Recipe ⇄ Panko Recipe JSON (AR §9; vectors schemaorg-to-panko.json and panko-to-schemaorg.json). */
import { cleanHtml, decodeEntities } from "../domain/text";
import { normalizeDuration, parseMinutes, formatMinutes } from "../domain/time";
import { toSections, type IngredientSection, type StepItem, type StepSection } from "../domain/sections";
import type { PankoRecipe } from "../schema/generated/types/index";
import { extractJsonLdBlocks, parseHtml, textOf, walk, type HtmlElement } from "./html";
import { hostWithoutWww, normalizeUrl, videoPlatform } from "./url";

type Json = Record<string, unknown>;

const NUTRITION_KEYS = [
  "servingSize", "calories", "fatContent", "saturatedFatContent", "unsaturatedFatContent", "transFatContent", "cholesterolContent",
  "carbohydrateContent", "sugarContent", "fiberContent", "proteinContent", "sodiumContent",
] as const;

const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const typesOf = (o: Json): string[] => asArray(o["@type"]).filter((t): t is string => typeof t === "string").map((t) => t.replace(/^https?:\/\/schema\.org\//, ""));
const clean = (v: unknown): string => (typeof v === "string" ? cleanHtml(v) : typeof v === "number" ? String(v) : "");

/** First Recipe object inside a JSON-LD value (arrays and `@graph`). */
export function findRecipeObject(value: unknown, depth = 0): Json | null {
  if (depth > 12) return null;
  if (Array.isArray(value)) {
    for (const v of value) {
      const r = findRecipeObject(v, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (!isObj(value)) return null;
  if (typesOf(value).includes("Recipe")) return value;
  if (value["@graph"]) return findRecipeObject(value["@graph"], depth + 1);
  for (const k of ["mainEntity", "mainEntityOfPage", "about", "hasPart", "itemListElement"]) {
    const r = isObj(value[k]) || Array.isArray(value[k]) ? findRecipeObject(value[k], depth + 1) : null;
    if (r) return r;
  }
  return null;
}

/** Recipe object from an HTML page's JSON-LD blocks. */
export function extractJsonLd(html: string): Json | null {
  for (const block of extractJsonLdBlocks(html)) {
    const r = findRecipeObject(block);
    if (r) return r;
  }
  return null;
}

// ── Microdata ──

function itemValue(el: HtmlElement): unknown {
  if ("itemscope" in el.attrs) return microdataItem(el);
  const a = el.attrs;
  if (a.content !== undefined) return a.content;
  switch (el.tag) {
    case "meta":
      return a.content ?? "";
    case "img": case "audio": case "video": case "source": case "embed": case "iframe": case "track":
      return a.src ?? "";
    case "a": case "area": case "link":
      return a.href ?? "";
    case "time":
      return a.datetime ?? textOf(el);
    case "data": case "meter":
      return a.value ?? textOf(el);
    default:
      return textOf(el, true);
  }
}

function microdataItem(scope: HtmlElement): Json {
  const out: Json = {};
  const type = scope.attrs.itemtype;
  if (type) out["@type"] = type.split(/\s+/).map((t) => t.replace(/^https?:\/\/schema\.org\//, ""));
  const visit = (el: HtmlElement) => {
    for (const c of el.children) {
      if (typeof c === "string") continue;
      const prop = c.attrs.itemprop;
      if (prop) {
        const v = itemValue(c);
        for (const name of prop.split(/\s+/).filter(Boolean)) {
          const prev = out[name];
          out[name] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
        }
      }
      if (!("itemscope" in c.attrs)) visit(c);
    }
  };
  visit(scope);
  return out;
}

/** Recipe object from microdata (`itemtype=…schema.org/Recipe`), with the same shape as JSON-LD. */
export function extractMicrodata(html: string): Json | null {
  if (!/itemtype\s*=\s*["']?https?:\/\/schema\.org\/Recipe/i.test(html)) return null;
  const root = parseHtml(html);
  for (const el of walk(root)) {
    if ("itemscope" in el.attrs && /schema\.org\/Recipe\b/i.test(el.attrs.itemtype ?? "")) {
      const item = microdataItem(el);
      // In microdata the instructions are usually a block with <li>: one line per step.
      return item;
    }
  }
  return null;
}

// ── schema.org → Panko ──

function authorOf(v: unknown): { name: string; url: string | null } | null {
  for (const a of asArray(v)) {
    if (typeof a === "string" && clean(a)) return { name: clean(a).slice(0, 200), url: null };
    if (isObj(a)) {
      const name = clean(a.name);
      if (name) return { name: name.slice(0, 200), url: typeof a.url === "string" ? a.url : null };
    }
  }
  return null;
}

function imagesOf(v: unknown): { url: string }[] {
  const urls: string[] = [];
  for (const i of asArray(v)) {
    let u: unknown = null;
    if (typeof i === "string") u = i;
    else if (isObj(i)) u = i.url ?? i.contentUrl ?? (Array.isArray(i.url) ? i.url[0] : null);
    if (Array.isArray(u)) u = u[0];
    if (typeof u === "string" && u.trim() && !urls.includes(u.trim())) urls.push(u.trim());
  }
  return urls.slice(0, 5).map((url) => ({ url }));
}

const ONLY_INT = /^\s*\d+\s*$/;
function firstServings(s: string): number | null {
  for (const m of s.matchAll(/\d+/g)) {
    const n = Number(m[0]);
    if (n >= 1 && n <= 1000) return n;
  }
  return null;
}

function yieldOf(v: unknown): { servings: number | null; text: string | null } | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    const n = Math.trunc(v);
    return n >= 1 && n <= 1000 ? { servings: n, text: null } : null;
  }
  if (typeof v === "string") {
    const s = clean(v);
    if (!s) return null;
    return { servings: firstServings(s), text: ONLY_INT.test(s) ? null : s.slice(0, 100) };
  }
  if (Array.isArray(v)) {
    const items = v.map((x) => (typeof x === "number" ? String(x) : clean(x))).filter(Boolean);
    if (!items.length) return null;
    const withDigits = items.find((x) => /\d/.test(x));
    const text = items.find((x) => !ONLY_INT.test(x)) ?? null;
    return { servings: withDigits ? firstServings(withDigits) : null, text: text ? text.slice(0, 100) : null };
  }
  return null;
}

function stringList(v: unknown, splitCommas = false): string[] {
  const out: string[] = [];
  for (const x of asArray(v)) {
    const parts = typeof x === "string" ? (splitCommas ? x.split(",") : [x]) : isObj(x) && typeof x.name === "string" ? [x.name] : [];
    for (const p of parts) {
      const t = clean(p);
      if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
    }
  }
  return out;
}

function offsetOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  if (typeof v === "string") {
    if (/^\d+(\.\d+)?$/.test(v.trim())) return Number(v);
    const m = parseMinutes(v);
    if (m !== null) {
      const secs = /([0-9.]+)S/.exec(v);
      return m * 60 + (secs ? Math.trunc(Number(secs[1])) % 60 : 0);
    }
  }
  return null;
}

function stepOf(o: Json): StepItem | null {
  const text = clean(o.text ?? o.name ?? o.description);
  if (!text) return null;
  const step: StepItem = { text };
  const clip = asArray(o.video).find(isObj);
  if (clip) {
    const start = offsetOf(clip.startOffset);
    if (start !== null) {
      const end = offsetOf(clip.endOffset);
      step.video = { start, end };
    }
  }
  return step;
}

function stepsOf(v: unknown): StepSection[] {
  const sections: StepSection[] = [];
  const current = (): StepSection => {
    if (!sections.length || sections[sections.length - 1]!.name !== null) {
      // Loose steps after a named section open an unnamed section.
      if (!sections.length || sections[sections.length - 1]!.name !== null) sections.push({ name: null, items: [] });
    }
    return sections[sections.length - 1]!;
  };
  const addText = (s: string) => {
    const lines = cleanHtml(s, true).split("\n").map((l) => l.trim()).filter(Boolean);
    for (const sec of toSections(lines, "steps")) {
      if (sec.name !== null) sections.push(sec);
      else current().items.push(...sec.items);
    }
  };
  const visit = (x: unknown, depth: number) => {
    if (depth > 6) return;
    if (typeof x === "string") return addText(x);
    if (Array.isArray(x)) return x.forEach((y) => visit(y, depth + 1));
    if (!isObj(x)) return;
    const types = typesOf(x);
    if (types.includes("HowToSection")) {
      const sec: StepSection = { name: clean(x.name) || null, items: [] };
      for (const it of asArray(x.itemListElement)) {
        if (typeof it === "string") {
          const t = clean(it);
          if (t) sec.items.push({ text: t });
        } else if (isObj(it)) {
          if (typesOf(it).includes("HowToSection") || typesOf(it).includes("ItemList")) {
            for (const inner of asArray(it.itemListElement)) if (isObj(inner)) { const st = stepOf(inner); if (st) sec.items.push(st); }
          } else {
            const st = stepOf(it);
            if (st) sec.items.push(st);
          }
        }
      }
      sections.push(sec);
      return;
    }
    if (types.includes("ItemList") || (x.itemListElement && !x.text)) return visit(x.itemListElement, depth + 1);
    const st = stepOf(x);
    if (st) current().items.push(st);
  };
  visit(v, 0);
  return sections.filter((s) => s.items.length > 0);
}

function nutritionOf(v: unknown): Record<string, string> | null {
  const o = asArray(v).find(isObj);
  if (!o) return null;
  const out: Record<string, string> = {};
  for (const k of NUTRITION_KEYS) {
    const val = o[k];
    const t = typeof val === "number" ? String(val) : clean(val);
    if (t) out[k] = t.slice(0, k === "servingSize" ? 100 : 50);
  }
  return Object.keys(out).length ? out : null;
}

function videoOf(v: unknown): { url: string; platform: "youtube" | "tiktok" | "instagram" | null; durationSec?: number | null } | null {
  const o = asArray(v).find(isObj);
  if (!o) return null;
  const raw = [o.contentUrl, o.embedUrl, o.url].find((x) => typeof x === "string" && x.trim()) as string | undefined;
  if (!raw) return null;
  const norm = normalizeUrl(raw);
  const url = norm?.url ?? raw;
  const out: { url: string; platform: "youtube" | "tiktok" | "instagram" | null; durationSec?: number | null } = { url, platform: norm?.platform ?? videoPlatform(url) };
  const d = typeof o.duration === "string" ? parseMinutes(o.duration) : null;
  if (d !== null) {
    const secs = /([0-9.]+)S/.exec(String(o.duration));
    out.durationSec = d * 60 + (secs ? Math.trunc(Number(secs[1])) % 60 : 0);
  }
  return out;
}

/** Maps a schema.org/Recipe object (JSON-LD or normalized microdata) to Panko Recipe JSON (AR §9.1). */
export function recipeFromSchemaObject(o: Json, pageUrl: string | null): PankoRecipe | null {
  const title = clean(o.name ?? o.headline);
  if (!title) return null;
  const srcUrlRaw = pageUrl ?? (typeof o.url === "string" ? o.url : isObj(o.mainEntityOfPage) ? (o.mainEntityOfPage["@id"] as string) : typeof o.mainEntityOfPage === "string" ? o.mainEntityOfPage : null);
  const norm = srcUrlRaw ? normalizeUrl(srcUrlRaw) : null;
  const publisher = asArray(o.publisher).find(isObj);
  const sourceName = (publisher && clean(publisher.name)) || (norm ? hostWithoutWww(norm.url) : null);
  const ingredientLines = asArray(o.recipeIngredient ?? o.ingredients)
    .flatMap((x) => (typeof x === "string" ? cleanHtml(x, true).split("\n") : []))
    .map((l) => l.trim())
    .filter(Boolean);
  const ingredients: IngredientSection[] = toSections(ingredientLines, "ingredients");
  const recipe: PankoRecipe = {
    title: title.slice(0, 300),
    summary: clean(o.description).slice(0, 5000),
    language: typeof o.inLanguage === "string" ? o.inLanguage.slice(0, 35) : isObj(o.inLanguage) && typeof o.inLanguage.name === "string" ? o.inLanguage.name : null,
    source: norm
      ? norm.platform
        ? { kind: "video", url: norm.url, name: sourceName, platform: norm.platform }
        : { kind: "web", url: norm.url, name: sourceName }
      : null,
    author: authorOf(o.author),
    yield: yieldOf(o.recipeYield ?? o.yield),
    prepTime: typeof o.prepTime === "string" ? normalizeDuration(o.prepTime) : null,
    cookTime: typeof o.cookTime === "string" ? normalizeDuration(o.cookTime) : null,
    totalTime: typeof o.totalTime === "string" ? normalizeDuration(o.totalTime) : null,
    ingredients: ingredients as PankoRecipe["ingredients"],
    steps: stepsOf(o.recipeInstructions) as PankoRecipe["steps"],
    notes: "",
    nutrition: nutritionOf(o.nutrition),
    images: imagesOf(o.image ?? o.thumbnailUrl),
    video: videoOf(o.video),
    categories: stringList(o.recipeCategory).slice(0, 20),
    cuisines: stringList(o.recipeCuisine).slice(0, 20),
    tags: stringList(o.keywords, true).map((t) => t.slice(0, 60)).slice(0, 30),
  };
  return recipe;
}

/**
 * `fromSchemaOrg(input, pageUrl)`: `input` is HTML (string) or an already parsed JSON-LD value. Looks for JSON-LD and, if there is none,
 * microdata. Also returns the method used.
 */
export function fromSchemaOrgWithMethod(input: string | unknown, pageUrl: string | null): { recipe: PankoRecipe; method: "json-ld" | "microdata" } | null {
  if (typeof input === "string") {
    const ld = extractJsonLd(input);
    if (ld) {
      const r = recipeFromSchemaObject(ld, pageUrl);
      if (r) return { recipe: r, method: "json-ld" };
    }
    const md = extractMicrodata(input);
    if (md) {
      const r = recipeFromSchemaObject(md, pageUrl);
      if (r) return { recipe: r, method: "microdata" };
    }
    return null;
  }
  const obj = findRecipeObject(input);
  const r = obj ? recipeFromSchemaObject(obj, pageUrl) : null;
  return r ? { recipe: r, method: "json-ld" } : null;
}

export function fromSchemaOrg(input: string | unknown, pageUrl: string | null): PankoRecipe | null {
  return fromSchemaOrgWithMethod(input, pageUrl)?.recipe ?? null;
}

// ── Panko → schema.org ──

const nonEmpty = (v: unknown) => !(v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0));

export function toSchemaOrg(recipe: PankoRecipe, opts: { blobUrl?: (hash: string) => string } = {}): Json {
  const out: Json = { "@context": "https://schema.org", "@type": "Recipe", name: recipe.title };
  const set = (k: string, v: unknown) => {
    if (nonEmpty(v)) out[k] = v;
  };
  set("description", recipe.summary);
  set("inLanguage", recipe.language);
  if (recipe.author) out.author = { "@type": "Person", name: recipe.author.name, ...(recipe.author.url ? { url: recipe.author.url } : {}) };
  set("url", recipe.source?.url ?? null);
  const images = (recipe.images ?? [])
    .map((i) => (i.url ? i.url : i.hash && opts.blobUrl ? opts.blobUrl(i.hash) : null))
    .filter((u): u is string => !!u);
  set("image", images);
  const y = recipe.yield;
  if (y) {
    if (y.servings !== null && y.text) out.recipeYield = [String(y.servings), y.text];
    else if (y.servings !== null) out.recipeYield = String(y.servings);
    else if (y.text) out.recipeYield = y.text;
  }
  set("prepTime", recipe.prepTime);
  set("cookTime", recipe.cookTime);
  let total = recipe.totalTime ?? null;
  if (!total && (recipe.prepTime || recipe.cookTime)) total = formatMinutes((parseMinutes(recipe.prepTime) ?? 0) + (parseMinutes(recipe.cookTime) ?? 0));
  set("totalTime", total);
  set("recipeIngredient", recipe.ingredients.flatMap((s) => s.items.map((i) => i.text)));
  const videoUrl = recipe.video?.url ?? null;
  const step = (it: { text: string; video?: { start: number; end?: number | null } | null }) => {
    const s: Json = { "@type": "HowToStep", text: it.text };
    if (it.video) {
      const clip: Json = { "@type": "Clip", startOffset: it.video.start };
      if (it.video.end !== null && it.video.end !== undefined) clip.endOffset = it.video.end;
      if (videoUrl) clip.url = recipe.video?.platform === "youtube" ? `${videoUrl}&t=${Math.floor(it.video.start)}s` : videoUrl;
      s.video = clip;
    }
    return s;
  };
  const named = recipe.steps.some((s) => s.name);
  set(
    "recipeInstructions",
    named
      ? recipe.steps.map((s) => ({ "@type": "HowToSection", ...(s.name ? { name: s.name } : {}), itemListElement: s.items.map(step) }))
      : recipe.steps.flatMap((s) => s.items.map(step)),
  );
  if (recipe.nutrition) {
    const n = Object.fromEntries(Object.entries(recipe.nutrition).filter(([k, v]) => k !== "other" && nonEmpty(v)));
    if (Object.keys(n).length) out.nutrition = { "@type": "NutritionInformation", ...n };
  }
  set("recipeCategory", recipe.categories ?? []);
  set("recipeCuisine", recipe.cuisines ?? []);
  set("keywords", (recipe.tags ?? []).join(", "));
  if (videoUrl) out.video = { "@type": "VideoObject", contentUrl: videoUrl };
  return out;
}

export { decodeEntities };
