import type { RecipeFields } from "../core";
import { go } from "../router";

/** a recipe to review in the editor before it is saved (from text, a JSON file, an import…) */
let pending: Partial<RecipeFields> | null = null;

export function openEditorWith(draft: Partial<RecipeFields>) {
	pending = draft;
	go("new");
}
export function takeDraft(): Partial<RecipeFields> | null {
	const d = pending;
	pending = null;
	return d;
}
