/**
 * Catalog checks (docs/I18N.md): every UI language of shared/data/languages.json has every area file with exactly the
 * source (es) keys, valid ICU syntax, the same arguments and the plural categories its language needs.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultRegion } from "@panko/core/domain";
import { AREAS, LANGS, langOf, registerCatalog, tIn, type Catalog, type MessageKey } from "./index";
import { icuArguments, icuPlurals, parseIcu } from "./icu";

const DIR = join(import.meta.dir, "locales");
const SOURCE = "es";
const read = (lang: string, area: string): Catalog => JSON.parse(readFileSync(join(DIR, lang, `${area}.json`), "utf8"));

/** plural categories a language uses for counts (0…1000) and ordinals; `other` is always required */
function requiredCategories(lang: string, type: Intl.PluralRuleType): Set<string> {
	const rules = new Intl.PluralRules(defaultRegion(lang), { type });
	const out = new Set(["other"]);
	for (let n = 0; n <= 1000; n++) out.add(rules.select(n));
	return out;
}

/** every problem of one language's catalogs against the source, as readable lines */
function catalogIssues(lang: string, load: (lang: string, area: string) => Catalog = read): string[] {
	const issues: string[] = [];
	for (const area of AREAS) {
		let cat: Catalog;
		try {
			cat = load(lang, area);
		} catch {
			issues.push(`${lang}/${area}.json: missing file`);
			continue;
		}
		const src = load(SOURCE, area);
		for (const k of Object.keys(src)) if (!(k in cat)) issues.push(`${lang}/${area}: missing ${k}`);
		for (const k of Object.keys(cat)) if (!(k in src)) issues.push(`${lang}/${area}: extra ${k}`);
		for (const [k, text] of Object.entries(cat)) {
			if (typeof text !== "string" || !text.trim()) {
				issues.push(`${lang}/${area}: empty ${k}`);
				continue;
			}
			if (!k.startsWith(`${area}.`)) issues.push(`${lang}/${area}: ${k} lacks the area prefix`);
			let nodes;
			try {
				nodes = parseIcu(text);
			} catch (e) {
				issues.push(`${lang}/${area}: ${k}: ${(e as Error).message}`);
				continue;
			}
			if (!(k in src)) continue;
			const srcNodes = parseIcu(src[k]!);
			const a = [...icuArguments(nodes)].sort().join();
			const b = [...icuArguments(srcNodes)].sort().join();
			if (a !== b) issues.push(`${lang}/${area}: ${k}: arguments {${a}} ≠ source {${b}}`);
			const srcPlurals = icuPlurals(srcNodes).map((p) => `${p.type}:${p.name}`).sort().join();
			const plurals = icuPlurals(nodes);
			if (plurals.map((p) => `${p.type}:${p.name}`).sort().join() !== srcPlurals) issues.push(`${lang}/${area}: ${k}: plural arguments differ from the source`);
			for (const p of plurals) {
				const type = p.type === "plural" ? "cardinal" : "ordinal";
				const required = requiredCategories(lang, type);
				const all = new Set(new Intl.PluralRules(defaultRegion(lang), { type }).resolvedOptions().pluralCategories);
				for (const c of required) if (!p.keys.includes(c)) issues.push(`${lang}/${area}: ${k}: plural ${p.name} lacks “${c}”`);
				for (const c of p.keys) if (!c.startsWith("=") && !all.has(c as Intl.LDMLPluralRule)) issues.push(`${lang}/${area}: ${k}: plural ${p.name} has “${c}”, which ${lang} doesn't use`);
			}
		}
	}
	return issues;
}

describe("catalogs", () => {
	test("one folder per UI language, no others", () => {
		const dirs = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
		expect(dirs).toEqual([...LANGS].sort());
	});
	test("no area overwrites another's keys", () => {
		const seen = new Map<string, string>();
		for (const area of AREAS)
			for (const k of Object.keys(read(SOURCE, area))) {
				expect(`${k} in ${seen.get(k) ?? area}`).toBe(`${k} in ${area}`);
				seen.set(k, area);
			}
	});
	for (const lang of LANGS)
		test(`${lang}: same keys as ${SOURCE}, valid ICU, same arguments, required plural categories`, () => {
			expect(catalogIssues(lang)).toEqual([]);
		});
	test("the checker catches gaps", () => {
		const broken = (lang: string, area: string): Catalog => {
			const cat = { ...read(SOURCE, area) };
			if (lang === SOURCE || area !== "common") return cat;
			delete cat["common.copy"];
			cat["common.stale"] = "x";
			cat["common.device.name"] = "{browser} sur {system}";
			cat["common.ds.fileCount"] = "{count, plural, other {# fichiers}}";
			cat["common.signOut"] = "{oops";
			return cat;
		};
		// Issues come in catalog key order, which isn't part of the contract.
		const issues = catalogIssues("en", broken);
		expect(issues).toHaveLength(5);
		expect(issues).toEqual(
			expect.arrayContaining([
				"en/common: missing common.copy",
				"en/common: extra common.stale",
				"en/common: common.device.name: arguments {browser,system} ≠ source {browser,os}",
				expect.stringContaining("en/common: common.signOut: expected"),
				"en/common: common.ds.fileCount: plural count lacks “one”",
			]),
		);
	});
});

describe("language and messages", () => {
	for (const lang of LANGS) registerCatalog(lang, Object.assign({}, ...AREAS.map((a) => read(lang, a))));

	test("tags → UI language", () => {
		expect(langOf("es-ES")).toBe("es");
		expect(langOf("es-419")).toBe("es");
		expect(langOf("ES")).toBe("es");
		expect(langOf("en-GB")).toBe("en");
		expect(langOf("")).toBe("en");
		expect(langOf("xx-YY")).toBe("en");
	});
	test("plurals and interpolation", () => {
		expect(tIn("es", "common.ds.fileCount", { count: 1 })).toBe("1 archivo");
		expect(tIn("es", "common.ds.fileCount", { count: 3 })).toBe("3 archivos");
		expect(tIn("en", "common.ds.fileCount", { count: 1 })).toBe("1 file");
		expect(tIn("en", "common.ds.fileCount", { count: 2 })).toBe("2 files");
		expect(tIn("en", "common.device.name", { browser: "Firefox", os: "Mac" })).toBe("Firefox on Mac");
	});
	test("a key missing in a language falls back to English, not Spanish", () => {
		registerCatalog("xx", { "common.ds.fileCount": "{count, plural, other {# x}}" });
		expect(tIn("xx", "common.ds.fileCount", { count: 2 })).toBe("2 x");
		expect(tIn("xx", "common.device.name", { browser: "Firefox", os: "Mac" })).toBe("Firefox on Mac");
		expect(tIn("xx", "nope.key" as MessageKey)).toBe("nope.key");
	});
	test("every CLDR category is picked (Polish few/many), `other` as the fallback", () => {
		registerCatalog("pl", { "common.ds.fileCount": "{count, plural, one {# plik} few {# pliki} many {# plików} other {# pliku}}" });
		expect([1, 2, 5, 22, 1.5].map((n) => tIn("pl", "common.ds.fileCount", { count: n }))).toEqual(["1 plik", "2 pliki", "5 plików", "22 pliki", "1,5 pliku"]);
		registerCatalog("pl", { "common.ds.fileCount": "{count, plural, one {# plik} other {# x}}" });
		expect(tIn("pl", "common.ds.fileCount", { count: 5 })).toBe("5 x");
	});
});
