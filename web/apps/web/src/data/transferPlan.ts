/**
 * Pure logic of moving or copying recipes to another space (docs/ARCHITECTURE.md §5.10): the fields a copy
 * keeps, the photos it references, and how its folders and tags are resolved by name in the target space.
 * No store or network here (unit-tested in transferPlan.test.ts); `transfer.ts` does the writing.
 */
import { fold } from "@panko/core/domain";
import type { RecipeFields } from "../core";

/** the fields a copy keeps: everything the recipe is (not its id, dates, trash state, folders or tags) */
export const COPIED_FIELDS = [
	"summary",
	"language",
	"source",
	"author",
	"yield",
	"prepTime",
	"cookTime",
	"totalTime",
	"ingredients",
	"steps",
	"notes",
	"nutrition",
	"images",
	"video",
	"categories",
	"cuisines",
	"rating",
	"isFavorite",
] as const satisfies readonly (keyof RecipeFields)[];

/** the fields of a copy of `recipe` (deep-copied); folders and tags are the caller's, already in the copy's space */
export function copiedFields(recipe: Partial<RecipeFields>, extra: Partial<RecipeFields> = {}): Partial<RecipeFields> {
	const fields: Record<string, unknown> = {};
	for (const k of COPIED_FIELDS) if (recipe[k] !== undefined) fields[k] = structuredClone(recipe[k]);
	return { ...(fields as Partial<RecipeFields>), ...extra };
}

/** the photos a recipe references (cover and gallery, step photos), once each */
export function recipeBlobHashes(recipe: Pick<RecipeFields, "images" | "steps">): string[] {
	const out = new Set<string>();
	for (const i of recipe.images ?? []) if (i.hash) out.add(i.hash);
	for (const sec of recipe.steps ?? []) for (const st of sec.items ?? []) if (st.imageHash) out.add(st.imageHash);
	return [...out];
}

/** a folder or tag name as compared across spaces: trimmed, ignoring case and accents */
export const nameKey = (name: string) => fold(name.trim());

export type Named = { id: string; name: string };

/**
 * Resolves folders or tags of the source space (`wanted`) in the target one by name. `matched` maps each source id
 * whose name already exists in `target` to that record; `missing` are the ones to create (one per name).
 */
export function matchByName<T extends Named>(wanted: T[], target: Named[]): { matched: Map<string, string>; missing: T[] } {
	const byKey = new Map<string, string>();
	for (const t of target) {
		const k = nameKey(t.name);
		if (k && !byKey.has(k)) byKey.set(k, t.id);
	}
	const matched = new Map<string, string>();
	const missing = new Map<string, T>();
	for (const w of wanted) {
		const k = nameKey(w.name);
		if (!k) continue;
		const hit = byKey.get(k);
		if (hit) matched.set(w.id, hit);
		else if (!missing.has(k)) missing.set(k, w);
	}
	return { matched, missing: [...missing.values()] };
}

/**
 * Completes `matched` with the records created for `missing` (`created[i]` is the new id of `missing[i]`): every
 * source id with the same name as a created one maps to it.
 */
export function withCreated<T extends Named>(wanted: T[], matched: Map<string, string>, missing: T[], created: string[]): Map<string, string> {
	const byKey = new Map(missing.map((m, i) => [nameKey(m.name), created[i]!] as const));
	const out = new Map(matched);
	for (const w of wanted) {
		if (out.has(w.id)) continue;
		const id = byKey.get(nameKey(w.name));
		if (id) out.set(w.id, id);
	}
	return out;
}

/** source ids → target ids, in order, without the unknown ones and without repeats */
export function remapIds(ids: string[], map: Map<string, string>): string[] {
	const out: string[] = [];
	for (const id of ids) {
		const to = map.get(id);
		if (to && !out.includes(to)) out.push(to);
	}
	return out;
}
