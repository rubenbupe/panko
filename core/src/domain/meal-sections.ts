/**
 * Meal plan sections (docs/ARCHITECTURE.md §4.5; vectors shared/vectors/meal-sections.json).
 *
 * The space's sections are `mealSection` records. The five built-in sections (breakfast, lunch, dinner, dessert,
 * snack) have fixed ids and exist implicitly, with their default position and localized name, until someone edits
 * them; editing one writes its record. A plan entry's `meal` is a built-in key (also for a renamed built-in), the id of
 * a custom section, or null. An entry whose section is missing or deleted shows under "no section".
 */
import { NS_PANKO, uuidv5 } from "../sync/ids";

export const BUILTIN_MEALS = ["breakfast", "lunch", "dinner", "dessert", "snack"] as const;
export type BuiltinMeal = (typeof BUILTIN_MEALS)[number];

/** fixed id of a built-in section: uuidv5(NS, "meal-section:<key>") (vectors ids.json) */
export const builtinMealSectionId = (key: BuiltinMeal): string => uuidv5(NS_PANKO, `meal-section:${key}`);

export const BUILTIN_MEAL_SECTION_IDS: Readonly<Record<BuiltinMeal, string>> = Object.fromEntries(
  BUILTIN_MEALS.map((k) => [k, builtinMealSectionId(k)]),
) as Record<BuiltinMeal, string>;

export const isBuiltinMeal = (v: unknown): v is BuiltinMeal => typeof v === "string" && (BUILTIN_MEALS as readonly string[]).includes(v);

/** a `mealSection` record as stored (id + fields; any extra keys are ignored) */
export type MealSectionRecordLike = { id: string; title?: string | null; sortIndex?: number | null; deleted?: boolean | null; createdAt?: number | null };

/** a section as shown */
export type MealSection = {
  id: string;
  /** what plan entries store in `meal`: the built-in key, or the id of a custom section */
  ref: string;
  /** the built-in key, or null for a custom section */
  builtin: BuiltinMeal | null;
  /** the user's name; null = the localized default name of the built-in */
  title: string | null;
  sortIndex: number;
  createdAt: number;
  /** false while a built-in has no record (implicit, untouched) */
  stored: boolean;
};

const builtinById = new Map<string, BuiltinMeal>(BUILTIN_MEALS.map((k) => [BUILTIN_MEAL_SECTION_IDS[k], k]));

/** the built-in key of a section id, or null */
export const builtinMealOfId = (id: string): BuiltinMeal | null => builtinById.get(id.toLowerCase()) ?? null;

/**
 * The live sections in display order: the built-ins without a record (default position 0–4), plus every live record.
 * A deleted built-in is gone; a custom section without a name is ignored. Order: `sortIndex`, then built-ins (in
 * their default order) before custom ones, then `createdAt`, then id.
 */
export function resolveMealSections(records: readonly MealSectionRecordLike[]): MealSection[] {
  const out = new Map<string, MealSection>();
  BUILTIN_MEALS.forEach((key, i) => {
    const id = BUILTIN_MEAL_SECTION_IDS[key];
    out.set(id, { id, ref: key, builtin: key, title: null, sortIndex: i, createdAt: 0, stored: false });
  });
  for (const r of records) {
    const id = String(r.id).toLowerCase();
    const builtin = builtinMealOfId(id);
    const title = typeof r.title === "string" && r.title.trim() ? r.title.trim() : null;
    if (r.deleted) {
      if (builtin) out.delete(id);
      continue;
    }
    if (!builtin && !title) continue;
    out.set(id, {
      id,
      ref: builtin ?? id,
      builtin,
      title,
      sortIndex: Number.isFinite(r.sortIndex) ? Number(r.sortIndex) : 0,
      createdAt: Number.isFinite(r.createdAt) ? Number(r.createdAt) : 0,
      stored: true,
    });
  }
  const rank = (s: MealSection) => (s.builtin ? BUILTIN_MEALS.indexOf(s.builtin) : BUILTIN_MEALS.length);
  return [...out.values()].sort(
    (a, b) => a.sortIndex - b.sortIndex || rank(a) - rank(b) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** the section an entry's `meal` points to, or null (no section, or a missing/deleted one) */
export function mealSectionOf(sections: readonly MealSection[], meal: string | null | undefined): MealSection | null {
  if (!meal) return null;
  const m = meal.toLowerCase();
  return sections.find((s) => s.ref === m || s.id === m) ?? null;
}

/** an entry's `meal` as shown: the ref of a live section, or null */
export const effectiveMeal = (sections: readonly MealSection[], meal: string | null | undefined): string | null => mealSectionOf(sections, meal)?.ref ?? null;

/** `sortIndex` for a new section: after every other one */
export const nextMealSectionIndex = (sections: readonly MealSection[]): number => sections.reduce((m, s) => Math.max(m, s.sortIndex), -1) + 1;

/**
 * Moves the section at `from` to `to` (indices in `sections`, already in display order) and returns the sections
 * whose `sortIndex` must be written (new positions are 0…n-1).
 */
export function reorderMealSections(sections: readonly MealSection[], from: number, to: number): { section: MealSection; sortIndex: number }[] {
  const list = [...sections];
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return [];
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved!);
  return list.map((section, sortIndex) => ({ section, sortIndex })).filter(({ section, sortIndex }) => section.sortIndex !== sortIndex);
}
