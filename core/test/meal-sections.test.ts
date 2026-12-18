import { expect, test } from "bun:test";
import {
  BUILTIN_MEAL_SECTION_IDS,
  effectiveMeal,
  nextMealSectionIndex,
  reorderMealSections,
  resolveMealSections,
  type MealSectionRecordLike,
} from "../src/domain/meal-sections";
import { validateRecord } from "../src/schema/index";
import { vector } from "./helpers";

type Case = {
  name: string;
  records: (MealSectionRecordLike & Record<string, unknown>)[];
  expect: { id: string; ref: string; title: string | null }[];
  lookups: { meal: string | null; expect: string | null }[];
};
const v = vector<{ builtinIds: Record<string, string>; cases: Case[] }>("meal-sections.json");

test("built-in ids", () => {
  expect(BUILTIN_MEAL_SECTION_IDS).toEqual(v.builtinIds as never);
});

for (const c of v.cases) {
  test(`meal-sections.json: ${c.name}`, () => {
    for (const { id: _id, ...fields } of c.records) expect(validateRecord("mealSection", fields)).toEqual({ ok: true });
    const sections = resolveMealSections(c.records);
    expect(sections.map(({ id, ref, title }) => ({ id, ref, title }))).toEqual(c.expect);
    for (const l of c.lookups) expect([l.meal, effectiveMeal(sections, l.meal)]).toEqual([l.meal, l.expect]);
  });
}

test("reorder writes only the sections that move", () => {
  const sections = resolveMealSections([]);
  const writes = reorderMealSections(sections, 4, 0); // snack to the top
  expect(writes.map((w) => [w.section.ref, w.sortIndex])).toEqual([
    ["snack", 0],
    ["breakfast", 1],
    ["lunch", 2],
    ["dinner", 3],
    ["dessert", 4],
  ]);
  expect(reorderMealSections(sections, 1, 1)).toEqual([]);
  expect(nextMealSectionIndex(sections)).toBe(5);
});

test("plan entries accept built-in keys, section ids and null", () => {
  const base = { createdAt: 1, day: "2025-12-08", deleted: false, kind: "note", recipeId: null, servings: 0, sortIndex: 0, title: "x" };
  expect(validateRecord("mealPlanEntry", { ...base, meal: "snack" }).ok).toBe(true);
  expect(validateRecord("mealPlanEntry", { ...base, meal: null }).ok).toBe(true);
  expect(validateRecord("mealPlanEntry", { ...base, meal: "0c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5" }).ok).toBe(true);
  expect(validateRecord("mealPlanEntry", { ...base, meal: "brunch" }).ok).toBe(false);
  expect(validateRecord("mealSection", { createdAt: 1, deleted: false, sortIndex: 0, title: "" }).ok).toBe(false);
});
