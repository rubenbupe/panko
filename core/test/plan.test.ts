import { describe, expect, test } from "bun:test";
import { emptyPlanDays, generateWeek, planPool } from "../src/domain/index";

const week = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
const recipes = [
  { id: "a", collectionIds: ["dinners"], tagIds: ["quick"] },
  { id: "b", collectionIds: ["dinners"], tagIds: [] },
  { id: "c", collectionIds: [], tagIds: ["quick"] },
  { id: "d" },
];
/** a deterministic generator */
function seeded(seed = 1) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

describe("planPool", () => {
  test("all, a folder or a tag", () => {
    expect(planPool(recipes, { kind: "all" }).map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
    expect(planPool(recipes, { kind: "collection", id: "dinners" }).map((r) => r.id)).toEqual(["a", "b"]);
    expect(planPool(recipes, { kind: "tag", id: "quick" }).map((r) => r.id)).toEqual(["a", "c"]);
    expect(planPool(recipes, { kind: "tag", id: "none" })).toEqual([]);
  });
});

describe("emptyPlanDays", () => {
  test("skips past days and days with any entry", () => {
    expect(emptyPlanDays(week, "2026-12-09", [{ day: "2026-12-10" }, { day: "2026-12-07" }])).toEqual(["2026-12-09", "2026-12-11", "2026-12-12", "2026-12-13"]);
  });
  test("a past week has none", () => {
    expect(emptyPlanDays(week, "2026-12-14", [])).toEqual([]);
  });
});

describe("generateWeek", () => {
  test("one recipe per empty day from today, in order", () => {
    const out = generateWeek({ days: week, today: "2026-12-09", existing: [{ day: "2026-12-11", recipeId: "a" }], pool: recipes, random: seeded() });
    expect(out.map((p) => p.day)).toEqual(["2026-12-09", "2026-12-10", "2026-12-12", "2026-12-13"]);
  });
  test("avoids recipes already planned and repeats none while others remain", () => {
    const out = generateWeek({ days: week, today: "2026-12-07", existing: [{ day: "2026-12-13", recipeId: "a" }], pool: recipes, random: seeded(7) });
    const first3 = out.slice(0, 3).map((p) => p.recipe.id);
    expect(new Set(first3).size).toBe(3);
    expect(first3).not.toContain("a");
    expect(out).toHaveLength(6);
  });
  test("reshuffles the whole pool once it runs out", () => {
    const out = generateWeek({ days: week, today: "2026-12-07", existing: [], pool: [recipes[0]!, recipes[1]!], random: seeded(3) });
    expect(out).toHaveLength(7);
    expect(new Set(out.slice(0, 2).map((p) => p.recipe.id)).size).toBe(2);
  });
  test("nothing when the pool is empty or the week is full", () => {
    expect(generateWeek({ days: week, today: "2026-12-07", existing: [], pool: [] })).toEqual([]);
    expect(generateWeek({ days: week, today: "2026-12-07", existing: week.map((day) => ({ day })), pool: recipes })).toEqual([]);
  });
  test("notes count as planned", () => {
    const out = generateWeek({ days: week, today: "2026-12-12", existing: [{ day: "2026-12-12", recipeId: null }], pool: recipes, random: seeded() });
    expect(out.map((p) => p.day)).toEqual(["2026-12-13"]);
  });
});
