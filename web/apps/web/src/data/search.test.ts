import { describe, expect, test } from "bun:test";
import { indexRecipes, scopeOfQuery, scopeOfRoute, searchIndex, searchPath } from "./search";
import type { Recipe } from "./recipes";

const recipe = (id: string, title: string, ingredients: string[] = [], summary = "") =>
	({ id, title, summary, ingredients: [{ name: null, items: ingredients.map((text) => ({ text })) }], collectionIds: [], tagIds: [] }) as unknown as Recipe;

describe("searchIndex", () => {
	const index = indexRecipes([
		recipe("a", "Chicken curry"),
		recipe("b", "Roast chicken"),
		recipe("c", "Paella", ["1 chicken thigh"]),
		recipe("d", "Soup", [], "Good with chicken stock"),
		recipe("e", "Lemonchicken bites"),
		recipe("f", "Bread"),
	]);
	test("ranks title start, word start, anywhere, ingredient, summary", () => {
		expect(searchIndex(index, "chicken").map((m) => m.recipe.id)).toEqual(["a", "b", "e", "c", "d"]);
	});
	test("an ingredient match carries its line", () => {
		const m = searchIndex(index, "thigh")[0];
		expect(m?.recipe.id).toBe("c");
		expect(m?.ingredient).toBe("1 chicken thigh");
	});
	test("an empty query matches nothing", () => {
		expect(searchIndex(index, "")).toEqual([]);
	});
});

describe("search addresses", () => {
	test("searchPath keeps the text and the scope", () => {
		expect(searchPath("  rice ", null)).toBe("search?q=rice");
		expect(searchPath("", { kind: "folder", id: "f1" })).toBe("search?folder=f1");
		expect(searchPath("a b", { kind: "tag", id: "t1" })).toBe("search?q=a+b&tag=t1");
		expect(searchPath("", { kind: "unsorted" })).toBe("search?unsorted=1");
		expect(searchPath("", null)).toBe("search");
	});
	test("scopeOfQuery reads it back", () => {
		expect(scopeOfQuery(new URLSearchParams("q=x&folder=f1"))).toEqual({ kind: "folder", id: "f1" });
		expect(scopeOfQuery(new URLSearchParams("tag=t1"))).toEqual({ kind: "tag", id: "t1" });
		expect(scopeOfQuery(new URLSearchParams("unsorted=1"))).toEqual({ kind: "unsorted" });
		expect(scopeOfQuery(undefined)).toBeNull();
	});
	test("scopeOfRoute takes a library list's scope", () => {
		expect(scopeOfRoute({ name: "recipes", param: "f1" })).toEqual({ kind: "folder", id: "f1" });
		expect(scopeOfRoute({ name: "recipes", param: "unsorted" })).toEqual({ kind: "unsorted" });
		expect(scopeOfRoute({ name: "tag", param: "t1" })).toEqual({ kind: "tag", id: "t1" });
		expect(scopeOfRoute({ name: "recipes" })).toBeNull();
		expect(scopeOfRoute({ name: "plan" })).toBeNull();
	});
});
