import type { RecipeForm } from "../data/recipes";

/**
 * The recipe editor's autosave: what is being edited, kept in this browser (localStorage) a moment after each change,
 * one per recipe (`edit:<id>`) plus one for a new recipe (`new`). Photos added while editing are already in the local
 * photo store (putImage), so the draft keeps them by hash. Opening the editor again offers to restore it; saving or
 * discarding removes it.
 */
export type EditorDraft = { form: RecipeForm; savedAt: number };

const PREFIX = "panko-editor-draft:";
export const draftKey = (id: string | undefined) => `${PREFIX}${id ? `edit:${id}` : "new"}`;

export function readEditorDraft(key: string): EditorDraft | null {
	try {
		const raw = window.localStorage.getItem(key);
		if (!raw) return null;
		const d = JSON.parse(raw) as EditorDraft;
		return d && typeof d === "object" && d.form && typeof d.form === "object" && typeof d.savedAt === "number" ? d : null;
	} catch {
		return null;
	}
}

export function writeEditorDraft(key: string, form: RecipeForm) {
	try {
		window.localStorage.setItem(key, JSON.stringify({ form, savedAt: Date.now() } satisfies EditorDraft));
	} catch {
		/* private mode or full: no autosave */
	}
}

export function clearEditorDraft(key: string) {
	try {
		window.localStorage.removeItem(key);
	} catch {
		/* nothing stored */
	}
}
