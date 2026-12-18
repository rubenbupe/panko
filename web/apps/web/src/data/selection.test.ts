import { describe, expect, test } from "bun:test";
import { applyDelta, cycleMark, markDelta, marksOf, rangeBetween } from "./selection";

describe("rangeBetween (Shift+click)", () => {
	const order = ["a", "b", "c", "d", "e"];
	test("forwards and backwards, both ends included", () => {
		expect(rangeBetween(order, "b", "d")).toEqual(["b", "c", "d"]);
		expect(rangeBetween(order, "d", "b")).toEqual(["b", "c", "d"]);
		expect(rangeBetween(order, "c", "c")).toEqual(["c"]);
	});
	test("no range when the anchor is no longer visible", () => {
		expect(rangeBetween(order, "z", "b")).toEqual([]);
	});
});

describe("folders and tags across several recipes", () => {
	test("in all → on; in some → mixed; in none → absent", () => {
		expect(marksOf([["f1", "f2"], ["f1"], ["f1", "f1"]])).toEqual({ f1: "on", f2: "mixed" });
		expect(marksOf([])).toEqual({});
	});

	test("checkbox cycle: mixed → checked → unchecked → mixed", () => {
		expect(cycleMark("mixed", "mixed")).toBe("on");
		expect(cycleMark("on", "mixed")).toBe("off");
		expect(cycleMark("off", "mixed")).toBe("mixed");
		// anything that didn't start mixed toggles between checked and unchecked
		expect(cycleMark("off", undefined)).toBe("on");
		expect(cycleMark("on", "on")).toBe("off");
		expect(cycleMark("off", "on")).toBe("on");
	});

	test("checked is added to all, unchecked is removed, mixed is left untouched", () => {
		const delta = markDelta({ f1: "on", f2: "mixed", f3: "off" }, ["f1", "f2", "f3", "f4"]);
		expect(delta).toEqual({ add: ["f1"], remove: ["f3", "f4"] });
		expect(applyDelta(["f2", "f3"], delta)).toEqual(["f2", "f1"]);
		expect(applyDelta(["f1"], delta)).toEqual(["f1"]);
		expect(applyDelta([], delta)).toEqual(["f1"]);
	});
});
