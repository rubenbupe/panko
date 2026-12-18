import { describe, expect, test } from "bun:test";
import { copiedFields, matchByName, nameKey, recipeBlobHashes, remapIds, withCreated } from "./transferPlan";

describe("matchByName (folders and tags across spaces)", () => {
	const target = [
		{ id: "t1", name: "Postres" },
		{ id: "t2", name: "Cena rápida" },
	];
	test("ignores case, accents and surrounding spaces", () => {
		expect(nameKey("  Cena RAPIDA ")).toBe(nameKey("cena rápida"));
		const { matched, missing } = matchByName(
			[
				{ id: "s1", name: "postres" },
				{ id: "s2", name: " cena rapida" },
			],
			target,
		);
		expect([...matched]).toEqual([
			["s1", "t1"],
			["s2", "t2"],
		]);
		expect(missing).toEqual([]);
	});
	test("names the target lacks are created once each", () => {
		const wanted = [
			{ id: "s1", name: "Vegano", color: "green" },
			{ id: "s2", name: "vegano", color: "red" },
			{ id: "s3", name: "Postres", color: "blue" },
			{ id: "s4", name: "  ", color: "gray" },
		];
		const { matched, missing } = matchByName(wanted, target);
		expect([...matched]).toEqual([["s3", "t1"]]);
		// the first one wins (and keeps its color)
		expect(missing).toEqual([{ id: "s1", name: "Vegano", color: "green" }]);
		const map = withCreated(wanted, matched, missing, ["new1"]);
		expect(map.get("s1")).toBe("new1");
		expect(map.get("s2")).toBe("new1");
		expect(map.get("s3")).toBe("t1");
		expect(map.has("s4")).toBe(false);
	});
});

describe("remapIds", () => {
	test("keeps order, drops unknown ids and repeats", () => {
		const map = new Map([
			["a", "x"],
			["b", "y"],
			["c", "x"],
		]);
		expect(remapIds(["b", "gone", "a", "c"], map)).toEqual(["y", "x"]);
	});
});

describe("copiedFields", () => {
	const recipe = {
		title: "Tortilla",
		createdAt: 1,
		deleted: false,
		summary: "Clásica",
		rating: 4,
		isFavorite: true,
		images: [{ hash: "h1", width: 10, height: 10 }],
		steps: [{ title: null, items: [{ text: "Batir", imageHash: "h2" }] }],
		collectionIds: ["c1"],
		tagIds: ["t1"],
	} as never;
	test("content, rating and photos; not id-bound or lifecycle fields", () => {
		const f = copiedFields(recipe, { title: "Tortilla", collectionIds: ["c9"], tagIds: [] });
		expect(f).toMatchObject({ title: "Tortilla", summary: "Clásica", rating: 4, isFavorite: true, collectionIds: ["c9"], tagIds: [] });
		expect(f.images).toEqual([{ hash: "h1", width: 10, height: 10 }] as never);
		expect("createdAt" in f).toBe(false);
		expect("deleted" in f).toBe(false);
	});
	test("deep copies (editing the copy doesn't touch the original)", () => {
		const f = copiedFields(recipe);
		(f.images as { hash: string }[])[0]!.hash = "changed";
		expect((recipe as { images: { hash: string }[] }).images[0]!.hash).toBe("h1");
		expect("collectionIds" in f).toBe(false);
	});
	test("photo hashes: cover, gallery and steps, once each", () => {
		expect(recipeBlobHashes({ images: [{ hash: "h1" }, { hash: "h2" }], steps: [{ items: [{ imageHash: "h2" }, { imageHash: null }, { imageHash: "h3" }] }] } as never)).toEqual(["h1", "h2", "h3"]);
	});
});
