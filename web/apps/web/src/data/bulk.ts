/**
 * Bulk actions on recipes (library multi-select). Each action is a single write with one change per recipe:
 * sync uploads them as regular changes, in a single batch.
 */
import { toast } from "@panko/ui/react";
import { list, write, type Change } from "./store";
import { download, exportBackup } from "./backup";
import { ingredientLines, servingsOf, type Recipe } from "./recipes";
import { addLinesToShopping } from "./shopping";
import type { Meal } from "../core";
import { applyDelta } from "./selection";
import { t } from "../i18n";


/** folders/tags: `add` are added to all, `remove` are removed from all; everything else is left untouched */
export async function bulkOrganize(recipes: Recipe[], folders: { add: string[]; remove: string[] }, tags: { add: string[]; remove: string[] }) {
	const changes: Change[] = [];
	for (const r of recipes) {
		const collectionIds = applyDelta(r.collectionIds, folders);
		const tagIds = applyDelta(r.tagIds, tags);
		const fields: Partial<Recipe> = {};
		if (collectionIds.join() !== r.collectionIds.join()) fields.collectionIds = collectionIds;
		if (tagIds.join() !== r.tagIds.join()) fields.tagIds = tagIds;
		if (Object.keys(fields).length) changes.push({ type: "recipe", id: r.id, fields });
	}
	await write(changes);
	return changes.length;
}

/** to the trash (tombstone), with "Undo" */
export async function bulkDelete(recipes: Recipe[]) {
	const ids = recipes.map((r) => r.id);
	await write(ids.map((id) => ({ type: "recipe" as const, id, fields: { deleted: true } })));
	toast(recipes.length === 1 ? t("library.bulk.deletedOne", { title: recipes[0]!.title }) : t("library.bulk.deleted", { count: recipes.length }), {
		action: { label: t("common.undo"), onClick: () => void write(ids.map((id) => ({ type: "recipe" as const, id, fields: { deleted: false } }))) },
	});
}

/** `.panko` archive with only the selected recipes (and their folders, tags and photos) */
export async function bulkExport(recipes: Recipe[], spaceName: string) {
	const { blob, stats } = await exportBackup(spaceName, recipes.map((r) => r.id));
	const day = new Date().toISOString().slice(0, 10);
	download(blob, t("library.bulk.exportFile", { count: String(recipes.length), day }));
	toast(t("library.bulk.exported", { count: stats.recipes }), { description: stats.photos ? t("library.bulk.exportedPhotos", { count: stats.photos }) : undefined });
}

/** all on the same day and meal, each with its own servings */
export async function bulkAddToPlan(recipes: Recipe[], day: string, meal: Meal | null) {
	const same = list("mealPlanEntry").filter((e) => e.day === day && (e.meal ?? null) === meal);
	let sort = same.reduce((m, e) => Math.max(m, e.sortIndex), -1) + 1;
	await write(
		recipes.map((r) => ({
			type: "mealPlanEntry" as const,
			fields: { day, kind: "recipe" as const, meal, recipeId: r.id, title: r.title, servings: Math.max(0, Math.round(servingsOf(r))), sortIndex: sort++ },
		})),
	);
}

/** the ingredients of all of them, merged with what is already on the list */
export async function bulkAddToShopping(recipes: Recipe[]): Promise<number> {
	let changed = 0;
	for (const r of recipes) changed += await addLinesToShopping(ingredientLines(r), 1, r);
	return changed;
}
