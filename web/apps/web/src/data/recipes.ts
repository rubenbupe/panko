/** recipe helpers for the UI and the editor (record ⇄ text form, AR §4.2) */
import {
	formatMinutes,
	fromSections,
	normalizedKey,
	nutritionFieldOf,
	parseMinutes,
	toIngredientSections,
	toStepSections,
	type ImageRef,
	type Nutrition,
	type NutritionField,
	type RecipeFields,
	type Source,
} from "../core";
import type { Rec } from "./store";
import { t } from "../i18n";

export type Recipe = Rec<"recipe">;

export const servingsOf = (r: Pick<RecipeFields, "yield">) => r.yield?.servings ?? 0;
export const ingredientLines = (r: Pick<RecipeFields, "ingredients">) => fromSections(r.ingredients ?? []);
export const stepLines = (r: Pick<RecipeFields, "steps">) => fromSections(r.steps ?? []);

/** total minutes: totalTime, or prep + cook */
export function totalMinutes(r: Pick<RecipeFields, "prepTime" | "cookTime" | "totalTime">): number | null {
	const total = parseMinutes(r.totalTime);
	if (total) return total;
	const sum = (parseMinutes(r.prepTime) ?? 0) + (parseMinutes(r.cookTime) ?? 0);
	return sum || null;
}

export const coverHash = (r: Pick<RecipeFields, "images">) => r.images?.[0]?.hash ?? null;
export const sourceHost = (s: Source | null | undefined) => s?.name || (s?.url ? hostOf(s.url) : null);
function hostOf(url: string) {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return null;
	}
}

/* -------------------------------------------------------------- nutrition */

/** schema.org key, i18n label (recipe.nutrition.*) and the lexicon fields whose labels read into it (shared/data/lexicon) */
const NUTRITION_LABELS: [keyof Nutrition, "calories" | "fat" | "saturatedFat" | "carbs" | "sugar" | "fiber" | "protein" | "salt", NutritionField[]][] = [
	["calories", "calories", ["calories"]],
	["fatContent", "fat", ["fat"]],
	["saturatedFatContent", "saturatedFat", ["saturatedFat"]],
	["carbohydrateContent", "carbs", ["carbs"]],
	["sugarContent", "sugar", ["sugar"]],
	["fiberContent", "fiber", ["fiber"]],
	["proteinContent", "protein", ["protein"]],
	["sodiumContent", "salt", ["salt", "sodium"]],
];

export function nutritionToText(n: Nutrition | null | undefined): string {
	if (!n) return "";
	const lines = NUTRITION_LABELS.filter(([k]) => n[k]).map(([k, label]) => `${t(`recipe.nutrition.${label}`)}: ${n[k]}`);
	if (n.servingSize) lines.unshift(`${t("recipe.nutrition.servingSize")}: ${n.servingSize}`);
	if (n.other) lines.push(...n.other.split("\n"));
	return lines.join("\n");
}

/** one "Calories: 320 kcal" per line → schema.org object; anything unrecognized goes to `other` */
export function textToNutrition(text: string): Nutrition | null {
	const out: Nutrition = {};
	const other: string[] = [];
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (!line) continue;
		const m = /^([^:]+):\s*(.+)$/.exec(line);
		const field = m ? nutritionFieldOf(normalizedKey(m[1]!)) : null;
		const hit = field && NUTRITION_LABELS.find(([, , fields]) => fields.includes(field));
		if (m && hit && !out[hit[0]]) out[hit[0]] = m[2]!.trim().slice(0, 50);
		else if (m && field === "servingSize") out.servingSize = m[2]!.trim().slice(0, 100);
		else other.push(line);
	}
	if (other.length) out.other = other.join("\n").slice(0, 2000);
	return Object.keys(out).length ? out : null;
}

/* ----------------------------------------------------------------- editor */

export type RecipeForm = {
	title: string;
	summary: string;
	servings: string;
	yieldText: string;
	prep: string;
	cook: string;
	total: string;
	sourceUrl: string;
	sourceName: string;
	ingredients: string;
	steps: string;
	notes: string;
	nutrition: string;
	images: ImageRef[];
	collectionIds: string[];
	tagIds: string[];
	isFavorite: boolean;
	rating: number;
	videoUrl: string;
};

const minutesText = (iso: string | null) => {
	const m = parseMinutes(iso);
	return m ? String(m) : "";
};

export function emptyForm(): RecipeForm {
	return { title: "", summary: "", servings: "", yieldText: "", prep: "", cook: "", total: "", sourceUrl: "", sourceName: "", ingredients: "", steps: "", notes: "", nutrition: "", images: [], collectionIds: [], tagIds: [], isFavorite: false, rating: 0, videoUrl: "" };
}

export function formFromRecipe(r: Partial<RecipeFields>): RecipeForm {
	return {
		title: r.title ?? "",
		summary: r.summary ?? "",
		servings: r.yield?.servings ? String(r.yield.servings) : "",
		yieldText: r.yield?.text ?? "",
		prep: minutesText(r.prepTime ?? null),
		cook: minutesText(r.cookTime ?? null),
		total: minutesText(r.totalTime ?? null),
		sourceUrl: r.source?.url ?? "",
		sourceName: r.source?.name ?? "",
		ingredients: fromSections(r.ingredients ?? []).join("\n"),
		steps: fromSections(r.steps ?? []).join("\n"),
		notes: r.notes ?? "",
		nutrition: nutritionToText(r.nutrition),
		images: r.images ?? [],
		collectionIds: r.collectionIds ?? [],
		tagIds: r.tagIds ?? [],
		isFavorite: r.isFavorite ?? false,
		rating: r.rating ?? 0,
		videoUrl: r.video?.url ?? "",
	};
}

const toIso = (text: string) => {
	const n = Math.round(Number(text.replace(",", ".")));
	return Number.isFinite(n) && n > 0 ? formatMinutes(n) : null;
};
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** the form as record fields; keeps unchanged items as they were (AR §4.2 rule 1) */
export function recipeFromForm(f: RecipeForm, prev?: Partial<RecipeFields>): Partial<RecipeFields> {
	const servings = Math.round(Number(f.servings));
	const url = f.sourceUrl.trim();
	const name = f.sourceName.trim();
	const prevSource = prev?.source ?? null;
	let source: Source | null = null;
	if (url || name) {
		const kind = prevSource && prevSource.kind !== "manual" && prevSource.kind !== "web" ? prevSource.kind : url ? "web" : "manual";
		source = { ...(prevSource ?? {}), kind, url: url || null, name: name || (url ? hostOf(url) : null) };
	} else if (prevSource && !["web", "manual"].includes(prevSource.kind)) source = { ...prevSource, url: null, name: null };
	const video = f.videoUrl.trim() ? { ...(prev?.video ?? {}), url: f.videoUrl.trim() } : null;
	return {
		title: f.title.trim(),
		summary: f.summary.trim(),
		yield: servings > 0 || f.yieldText.trim() ? { servings: servings > 0 ? Math.min(servings, 1000) : null, text: f.yieldText.trim() || null } : null,
		prepTime: toIso(f.prep),
		cookTime: toIso(f.cook),
		totalTime: toIso(f.total),
		source,
		ingredients: toIngredientSections(lines(f.ingredients), prev?.ingredients),
		steps: toStepSections(lines(f.steps), prev?.steps),
		notes: f.notes.trim(),
		nutrition: textToNutrition(f.nutrition),
		images: f.images,
		collectionIds: f.collectionIds,
		tagIds: f.tagIds,
		isFavorite: f.isFavorite,
		rating: f.rating,
		video,
	};
}

/** "Tortilla  de Patatas" → key for matching duplicates */
export const titleKey = normalizedKey;
