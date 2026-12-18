/**
 * Shared logic comes from `@panko/core` (AR §11.2). This module is the web app's single entry point to it:
 * it re-exports what the screens use and adds UI-specific glue (record types with convenient names, time
 * labels, shopping drafts, SHA-256 via WebCrypto).
 */
import { upperFirst } from "./i18n";
import {
	SHOPPING_CATEGORIES,
	categorize,
	highlightStep,
	mergeEditedSections,
	normalizeTitle,
	parseIngredient,
	type IngredientSection,
	type ShoppingCategoryId,
	type StepSection,
} from "@panko/core/domain";
import { RECORD_INFO, RECORD_TYPES, cloneJson, type RecordType } from "@panko/core/schema";
import type {
	CollectionRecord,
	CookLogRecord,
	FeedItemStateRecord,
	FeedRecord,
	MealPlanEntryRecord,
	MealSectionRecord,
	PankoRecipe,
	RecipeRecord,
	ShoppingItemRecord,
	TagRecord,
	Capabilities as CapabilitiesSchema,
	ImportJob as ImportJobSchema,
} from "@panko/core/schema";

export * from "@panko/core/domain";
export { RECORD_INFO, RECORD_TYPES, type RecordType };
export { Hlc, HLC_ZERO, canon, feedItemStateId, isHlc, mergeRecord, randomNodeId, uuidv4, uuidv5, uuidv7, NS_PANKO, SyncEngine, SyncHttpError } from "@panko/core/sync";
export type { FieldMap, FieldValue, HttpTransport, LocalRecord, LocalStore, LocalTx, SpaceSyncState, SyncIssue, SyncOutcome } from "@panko/core/sync";
export { convertDraftUnits, defaultUnitsForLocale, normalizeUrl, recipeToRecord, type MeasureSystem } from "@panko/core/recipe";
export {
	FORMAT_NAMES,
	ImportDeduper,
	archiveImages,
	archiveRecipeId,
	detectFormat,
	importArchive,
	type ArchiveFormat,
	type ArchiveItem,
	type ArchiveRecipe,
	type TagColor,
} from "@panko/core/importers";

/* ------------------------------------------------------------------ record types */

export type RecipeFields = RecipeRecord;
export type RecordFields = {
	recipe: RecipeRecord;
	collection: CollectionRecord;
	tag: TagRecord;
	mealPlanEntry: MealPlanEntryRecord;
	shoppingItem: ShoppingItemRecord;
	feed: FeedRecord;
	feedItemState: FeedItemStateRecord;
	cookLog: CookLogRecord;
	mealSection: MealSectionRecord;
};
export type { PankoRecipe };
export type Source = NonNullable<RecipeRecord["source"]>;
export type Nutrition = NonNullable<RecipeRecord["nutrition"]>;
export type ImageRef = RecipeRecord["images"][number];
export type Meal = NonNullable<MealPlanEntryRecord["meal"]>;
export type CapabilitiesData = CapabilitiesSchema;
export type ImportJob = ImportJobSchema;

/** per-type default values (the `default`s from shared/schema/records), copied on every access */
export const DEFAULTS = new Proxy({} as { [K in RecordType]: Partial<RecordFields[K]> }, {
	get: (_, type: string) => cloneJson(RECORD_INFO[type as RecordType]?.defaults ?? {}),
});

/* ------------------------------------------------------------------ UI glue */

/** "1 h 15 min" for display; "—" if absent */
export function minutesLabel(m: number | null | undefined): string {
	if (!m || m <= 0) return "—";
	if (m < 60) return `${m} min`;
	const h = Math.floor(m / 60);
	const rest = m % 60;
	return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** normalized title/tag for matching duplicates */
export const normalizedKey = normalizeTitle;

export const CATEGORIES = SHOPPING_CATEGORIES;

export type ShoppingDraft = { name: string; quantity: number | null; unit: string | null; category: ShoppingCategoryId };
/** a hand-typed shopping line → item; null if it is a section or empty */
export function shoppingDraft(line: string): ShoppingDraft | null {
	const p = parseIngredient(line);
	if (p.isSection || !p.name.trim()) return null;
	return { name: upperFirst(p.name), quantity: p.quantity, unit: p.unit, category: categorize(p.name) };
}

/** text editor → sections; keeps items whose text didn't change (AR §4.2 rule 1) */
export const toIngredientSections = (lines: string[], previous: IngredientSection[] = []) =>
	mergeEditedSections(lines, "ingredients", previous) as IngredientSection[];
export const toStepSections = (lines: string[], previous: StepSection[] = []) => mergeEditedSections(lines, "steps", previous) as StepSection[];

export type Highlight = { start: number; end: number } & ({ kind: "ingredient"; index: number } | { kind: "duration"; seconds: number } | { kind: "temperature" });
/** smart highlighting of a step (flat shape for the UI) */
export function highlights(step: string, lines: string[]): Highlight[] {
	return highlightStep(step, lines).map((h) =>
		h.kind.type === "ingredient"
			? { start: h.start, end: h.end, kind: "ingredient", index: h.kind.index }
			: h.kind.type === "duration"
				? { start: h.start, end: h.end, kind: "duration", seconds: h.kind.seconds }
				: { start: h.start, end: h.end, kind: "temperature" },
	);
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
/** hex SHA-256 (WebCrypto; over http outside localhost there is no `crypto.subtle`, so the JS version is used) */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	if (globalThis.crypto?.subtle) return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)));
	const { sha256 } = await import("./sha256");
	return hex(sha256(bytes));
}
