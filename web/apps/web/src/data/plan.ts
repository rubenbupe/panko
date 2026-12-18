/** the meal plan: local `yyyy-MM-dd` days (AR §4.1 mealPlanEntry.day), weeks and additions */
import type { Meal } from "../core";
import { create, list } from "./store";
import type { WeekStart } from "../state/settings";
import { formatDate, upperFirst, weekdayName } from "../i18n";

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseDay(key: string): Date {
	const [y, m, d] = key.split("-").map(Number);
	return new Date(y!, (m ?? 1) - 1, d ?? 1);
}
export function today(): Date {
	const t = new Date();
	t.setHours(0, 0, 0, 0);
	return t;
}
export function addDays(d: Date, n: number): Date {
	const x = new Date(d);
	x.setDate(x.getDate() + n);
	return x;
}

// Day names come from Intl. Headings (`long`, `short`, `dayTitle`) start with a capital letter, as a label does in
// every language; `phrase` / `dayPhrase` keep Intl's own casing to go inside a sentence («el lunes 7 dic»).
const longDay = (d: Date) => upperFirst(weekdayName(d.getDay(), "long"));
const shortDay = (d: Date) => upperFirst(weekdayName(d.getDay(), "short"));
const dayLabel = (d: Date) => formatDate(d, { day: "numeric", month: "short" });
const phraseOf = (d: Date) => formatDate(d, { weekday: "long", day: "numeric", month: "short" });
/** `long`/`short`: weekday headings; `label`: «7 dic»; `phrase`: the weekday and date inside a sentence */
export type Day = { key: string; date: Date; today: boolean; long: string; short: string; label: string; phrase: string };

/** the 7 days of week `offset` (0 = the current one), starting on the day chosen in Settings */
export function weekDays(start: WeekStart, offset = 0): Day[] {
	const startDay = { monday: 1, sunday: 0, saturday: 6 }[start];
	const t = today();
	const first = addDays(t, -((t.getDay() - startDay + 7) % 7) + offset * 7);
	return Array.from({ length: 7 }, (_, i) => {
		const date = addDays(first, i);
		return { key: dayKey(date), date, today: date.getTime() === t.getTime(), long: longDay(date), short: shortDay(date), label: dayLabel(date), phrase: phraseOf(date) };
	});
}
/** «Lunes, 7 dic» as a heading */
export const dayTitle = (key: string) => upperFirst(phraseOf(parseDay(key)));
/** «lunes, 7 dic» inside a sentence (Intl's casing for the language) */
export const dayPhrase = (key: string) => phraseOf(parseDay(key));

function nextSort(day: string, meal: Meal | null) {
	const same = list("mealPlanEntry").filter((e) => e.day === day && (e.meal ?? null) === meal);
	return same.reduce((m, e) => Math.max(m, e.sortIndex), -1) + 1;
}

export function addRecipeToPlan(r: { id: string; title: string }, day: string, meal: Meal | null, servings: number) {
	return create("mealPlanEntry", { day, kind: "recipe", meal, recipeId: r.id, title: r.title, servings: Math.max(0, Math.round(servings)), sortIndex: nextSort(day, meal) });
}
export function addNoteToPlan(day: string, meal: Meal | null, title: string) {
	return create("mealPlanEntry", { day, kind: "note", meal, recipeId: null, title: title.trim().slice(0, 500), servings: 0, sortIndex: nextSort(day, meal) });
}
