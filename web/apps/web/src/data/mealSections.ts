/**
 * The meal plan's sections, shared by the space (docs/ARCHITECTURE.md §4.5): `mealSection` records plus the built-ins
 * that nobody has edited yet. Plan entries keep `meal` (built-in key, custom section id or null).
 */
import * as React from "react";
import { effectiveMeal, mealSectionOf, nextMealSectionIndex, reorderMealSections, resolveMealSections, uuidv4, type MealSection } from "../core";
import { t } from "../i18n";
import { list, subscribe, write, type Change } from "./store";

export type { MealSection };

/** the active space's live sections, in order */
export function mealSections(): MealSection[] {
	return resolve(list("mealSection", { includeDeleted: true }));
}
const memo = new WeakMap<object, MealSection[]>();
function resolve(records: ReturnType<typeof list<"mealSection">>): MealSection[] {
	let out = memo.get(records);
	if (!out) {
		out = resolveMealSections(records);
		memo.set(records, out);
	}
	return out;
}

/** React: the active space's live sections (re-renders on change) */
export function useMealSections(): MealSection[] {
	const records = React.useSyncExternalStore(
		subscribe,
		() => list("mealSection", { includeDeleted: true }),
		() => [],
	);
	return resolve(records);
}

/** a section's name: the user's, or the localized default of a built-in */
export const sectionName = (s: MealSection): string => s.title ?? (s.builtin ? t(`settings.meal.${s.builtin}`) : "");

/** the name of the section an entry's `meal` shows under («No section» if none) */
export function mealName(sections: readonly MealSection[], meal: string | null | undefined): string {
	const s = mealSectionOf(sections, meal);
	return s ? sectionName(s) : t("settings.meal.none");
}

/**
 * Arguments for messages that name a section inside a sentence (`{meal, select, breakfast {…} … none {…} other
 * {{name}}}`): a built-in with its default name uses the sentence form, anything else its own name.
 */
export function mealArgs(sections: readonly MealSection[], meal: string | null | undefined): { meal: string; name: string } {
	const s = mealSectionOf(sections, meal);
	if (!s) return { meal: "none", name: "" };
	if (s.builtin && s.title === null) return { meal: s.builtin, name: "" };
	return { meal: "custom", name: sectionName(s) };
}

/** the default section for a recipe added without choosing one: dinner if it still exists, else none */
export const defaultMeal = (sections: readonly MealSection[]): string | null => effectiveMeal(sections, "dinner");

export { effectiveMeal };

/* ------------------------------------------------------------------ edits */

export const MEAL_SECTION_MAX = 60;

/** the fields that bring an implicit built-in into existence (its record, at its current position) */
const materialize = (s: MealSection): Record<string, unknown> => (s.stored ? {} : { title: s.title, sortIndex: s.sortIndex });

export async function addMealSection(title: string): Promise<string | null> {
	const name = title.trim().slice(0, MEAL_SECTION_MAX);
	if (!name) return null;
	const id = uuidv4();
	await write([{ type: "mealSection", id, fields: { title: name, sortIndex: nextMealSectionIndex(mealSections()) } }]);
	return id;
}

/**
 * Renames a section. On a built-in, an empty name or its default name means the localized default (title null), so
 * it keeps following the language; a custom section always keeps a name.
 */
export async function renameMealSection(s: MealSection, title: string): Promise<void> {
	const name = title.trim().slice(0, MEAL_SECTION_MAX);
	if (!name && !s.builtin) return;
	const next = !name || (s.builtin && name === t(`settings.meal.${s.builtin}`)) ? null : name;
	if (next === s.title) return;
	await write([{ type: "mealSection", id: s.id, fields: { ...materialize(s), title: next } as never }]);
}

/** deletes a section and moves its entries to «No section» (one edit) */
export async function deleteMealSection(s: MealSection): Promise<void> {
	const sections = mealSections();
	const entries = list("mealPlanEntry").filter((e) => mealSectionOf(sections, e.meal)?.id === s.id);
	const changes: Change[] = [{ type: "mealSection", id: s.id, fields: { ...materialize(s), deleted: true } as never }];
	for (const e of entries) changes.push({ type: "mealPlanEntry", id: e.id, fields: { meal: null } });
	await write(changes);
}

/** moves the section at `from` to `to` (display positions) */
export async function moveMealSection(from: number, to: number): Promise<void> {
	const moves = reorderMealSections(mealSections(), from, to);
	await write(moves.map(({ section, sortIndex }) => ({ type: "mealSection", id: section.id, fields: { ...materialize(section), sortIndex } as never })));
}
