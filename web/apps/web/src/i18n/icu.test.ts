import { describe, expect, test } from "bun:test";
import { formatIcuParts, icuArguments, IcuSyntaxError, parseIcu } from "./icu";

const fmt = (msg: string, params?: Record<string, string | number>, locale = "en-US") =>
	formatIcuParts(parseIcu(msg), params, { locale, formatNumber: (n) => new Intl.NumberFormat(locale).format(n) }).join("");

describe("ICU subset", () => {
	test("arguments, missing ones kept", () => {
		expect(fmt("Hi {name}, {n} new", { name: "Ana", n: 1234 })).toBe("Hi Ana, 1,234 new");
		expect(fmt("Hi {name}")).toBe("Hi {name}");
		expect(fmt("{n, number} g", { n: 1.5 }, "es-ES")).toBe("1,5 g");
	});
	test("plural: exact, categories, #, offset, fallback to other", () => {
		const m = "{count, plural, =0 {none} one {# item} other {# items}}";
		expect([0, 1, 2, 1000].map((count) => fmt(m, { count }))).toEqual(["none", "1 item", "2 items", "1,000 items"]);
		expect(fmt("{count, plural, offset:1 =1 {you} one {you and # other} other {you and # others}}", { count: 3 })).toBe("you and 2 others");
		expect(fmt("{count, plural, other {# x}}", { count: 1 })).toBe("1 x");
		const fr = "{count, plural, one {# recette} many {# de recettes} other {# recettes}}";
		expect(fmt(fr, { count: 1000000 }, "fr-FR").replace(/\s/g, " ")).toBe("1 000 000 de recettes");
		expect(fmt(fr, { count: 0 }, "fr-FR")).toBe("0 recette");
	});
	test("selectordinal, select, nesting and several per message", () => {
		const ord = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
		expect([1, 2, 3, 4, 11, 22].map((n) => fmt(ord, { n }))).toEqual(["1st", "2nd", "3rd", "4th", "11th", "22nd"]);
		const m = "{g, select, f {She} m {He} other {They}} added {count, plural, one {# recipe} other {# recipes}} and {k, plural, one {# note} other {# notes}}";
		expect(fmt(m, { g: "f", count: 1, k: 2 })).toBe("She added 1 recipe and 2 notes");
		expect(fmt(m, { g: "x", count: 2, k: 1 })).toBe("They added 2 recipes and 1 note");
		expect(fmt("{count, plural, one {{g, select, f {una #} other {un #}}} other {#}}", { count: 1, g: "f" })).toBe("una 1");
	});
	test("apostrophes", () => {
		expect(fmt("Don't panic")).toBe("Don't panic");
		expect(fmt("It''s '{literal}' braces")).toBe("It's {literal} braces");
		expect(fmt("{count, plural, other {'#' is #}}", { count: 3 })).toBe("# is 3");
		expect(fmt("# outside a plural")).toBe("# outside a plural");
	});
	test("arguments of a message", () => {
		expect([...icuArguments(parseIcu("{a} {b, plural, one {{c}} other {#}} {d, select, x {} other {{e}}}"))].sort()).toEqual(["a", "b", "c", "d", "e"]);
	});
	test("syntax errors", () => {
		for (const bad of ["{", "}", "{a", "{a, plural, one {x}}", "{a, plural, lots {x} other {y}}", "{a, foo}", "{a, select, x {y} x {z} other {w}}", "{a, plural, other {x}"])
			expect(() => parseIcu(bad)).toThrow(IcuSyntaxError);
	});
});
