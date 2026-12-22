import { describe, expect, test } from "bun:test";
import {
  buildTabular,
  aisleCategorizer,
  categorize,
  convert,
  detectTemperatures,
  detectTimers,
  displayUnit,
  formatMinutes,
  formatQuantity,
  fromSections,
  highlightStep,
  normalizeDuration,
  parseIngredient,
  parseMinutes,
  parseTextRecipe,
  scaled,
  toSections,
  addGroupsToShopping,
  shoppingItemRecipes,
  withShoppingRecipe,
} from "../src/domain/index";
import {
  LANGUAGES_DATA,
  LEXICON_LANGUAGES,
  LEXICONS,
  pluralCategory,
  pluralOperands,
  pluralRuleMatches,
  setDisplayLocale,
  UNITS_DATA,
} from "../src/domain/lexicon";
import { AISLE_DATA } from "../src/domain/aisles.generated";
import { normalizeUrl } from "../src/recipe/url";
import { expectSubset, fixture, fixtureCases, fixtureDocs, sharedText, vector } from "./helpers";

/** Runs `fn` with the display locale of a fixture case (`locale` or `lang`; es otherwise), then restores es. */
function withLocale<T>(c: { locale?: string; lang?: string }, fn: () => T): T {
  setDisplayLocale(c.locale ?? c.lang ?? "es");
  try {
    return fn();
  } finally {
    setDisplayLocale("es");
  }
}

describe("fixtures (shared/fixtures)", () => {
  test("ingredients.json", () => {
    for (const c of fixtureCases<any>("ingredients.json")) {
      const p = parseIngredient(c.line);
      const round = (n: number | null) => (n === null ? null : Math.round(n * 1000) / 1000);
      expect({ line: c.line, quantity: round(p.quantity), quantityMax: round(p.quantityMax), unit: p.unit, name: p.name, isSection: p.isSection }).toEqual({
        line: c.line,
        quantity: round(c.quantity),
        quantityMax: round(c.quantityMax),
        unit: c.unit,
        name: c.name,
        isSection: c.isSection,
      });
    }
  });
  test("scaling.json", () => {
    for (const c of fixture<any[]>("scaling.json")) {
      const got = withLocale({ locale: c.locale }, () => scaled(c.line, c.factor, c.style ?? "fractions"));
      expect(`${c.line} ×${c.factor} → ${got}`).toBe(`${c.line} ×${c.factor} → ${c.expected}`);
    }
  });
  test("conversion.json", () => {
    for (const c of fixture<any[]>("conversion.json")) {
      const got = withLocale({ locale: c.locale }, () => convert(c.line, c.system, c.style ?? "fractions"));
      expect(`${c.line} [${c.system}] → ${got}`).toBe(`${c.line} [${c.system}] → ${c.expected}`);
    }
  });
  test("durations.json", () => {
    for (const c of fixture<any[]>("durations.json")) expect([c.iso, parseMinutes(c.iso) ?? 0]).toEqual([c.iso, c.minutes]);
  });
  test("timers.json", () => {
    for (const c of fixtureCases<any>("timers.json")) expect([c.step, detectTimers(c.step)]).toEqual([c.step, c.seconds]);
  });
  test("temperatures.json", () => {
    for (const c of fixtureCases<any>("temperatures.json")) {
      const got = detectTemperatures(c.text).map((t) => ({ value: t.value, unit: t.unit, match: t.match }));
      expect([c.text, got]).toEqual([c.text, c.temps]);
    }
  });
  test("highlights.json", () => {
    for (const f of fixtureDocs<any>("highlights.json")) for (const c of f.cases) {
      const got = highlightStep(c.step, f.ingredients)
        .filter((h) => h.kind.type === "ingredient")
        .map((h) => c.step.slice(h.start, h.end));
      expect([c.step, got]).toEqual([c.step, c.highlighted]);
    }
  });
  test("categories.json", () => {
    for (const f of fixtureDocs<any>("categories.json")) for (const c of f.cases) expect([c.name, categorize(c.name)]).toEqual([c.name, c.category]);
  });

  test("other languages' terms don't change how Spanish and English names are categorized", () => {
    const only = (by: Record<string, Record<string, string[]>>) => Object.fromEntries(["es", "en"].map((l) => [l, by[l]!]));
    const esEn = aisleCategorizer({ aisles: only(AISLE_DATA.aisles), forced: only(AISLE_DATA.forced) });
    const names = new Set<string>();
    for (const lang of ["es", "en"]) for (const list of Object.values(AISLE_DATA.aisles[lang]!)) for (const t of list) names.add(t);
    for (const f of fixtureDocs<any>("categories.json")) for (const c of f.cases) if (!c.lang || c.lang === "es" || c.lang === "en") names.add(c.name);
    const changed = [...names].filter((n) => categorize(n) !== esEn(n)).map((n) => `${n}: ${esEn(n)} → ${categorize(n)}`);
    expect(changed).toEqual([]);
  });
  test("aisles.generated.ts matches shared/data/aisles.json", async () => {
    const shared = JSON.parse(sharedText("data/aisles.json"));
    expect(AISLE_DATA).toEqual(shared);
  });
  test("text-import.json", () => {
    for (const c of fixtureCases<any>("text-import.json")) expectSubset(parseTextRecipe(c.text), c.expected, c.text.slice(0, 40));
  });
  test("text-import-social.json", () => {
    for (const c of fixtureCases<any>("text-import-social.json")) expectSubset(parseTextRecipe(c.text), c.expected, c.name);
  });
  test("a case's optional `lang` is a language with a lexicon", () => {
    const files = ["ingredients.json", "scaling.json", "conversion.json", "timers.json", "temperatures.json", "text-import.json", "text-import-social.json"];
    for (const f of files) for (const c of fixtureCases<any>(f)) if (c.lang !== undefined) expect([f, c.lang, LEXICON_LANGUAGES.includes(c.lang)]).toEqual([f, c.lang, true]);
    for (const f of ["highlights.json", "categories.json"]) for (const c of fixtureDocs<any>(f).flatMap((d) => d.cases)) if (c.lang !== undefined) expect([f, c.lang, LEXICON_LANGUAGES.includes(c.lang)]).toEqual([f, c.lang, true]);
  });
});

describe("vectors (shared/vectors)", () => {
  test("durations.json", () => {
    const v = vector("durations.json");
    for (const c of v.parseMinutes) expect([c.iso, parseMinutes(c.iso)]).toEqual([c.iso, c.minutes]);
    for (const c of v.formatMinutes) expect([c.minutes, formatMinutes(c.minutes)]).toEqual([c.minutes, c.iso]);
    for (const c of v.normalize) expect([c.iso, normalizeDuration(c.iso)]).toEqual([c.iso, c.expect]);
  });
  test("units.json", () => {
    const v = vector("units.json");
    for (const c of v.formatQuantity) expect([c, withLocale({ locale: c.locale }, () => formatQuantity(c.value, c.unit, c.style))]).toEqual([c, c.expect]);
    for (const c of v.displayUnit) expect([c, withLocale({ lang: c.lang }, () => displayUnit(c.unit, c.quantity))]).toEqual([c, c.expect]);
    for (const c of v.pluralCategory) expect([c, pluralCategory(c.quantity, c.lang)]).toEqual([c, c.expect]);
  });
  test("url-normalize.json", () => {
    for (const c of vector("url-normalize.json").cases) expect([c.input, normalizeUrl(c.input)]).toEqual([c.input, c.expect]);
  });
  test("sections.json", () => {
    for (const c of vector("sections.json").cases) {
      const got = toSections(c.lines, c.kind);
      expectSubset(got, c.expect, c.name);
      const back = c.lines
        .map((l: string) => l.trim())
        .filter((l: string) => l.length > 0)
        .map((l: string) => (l.startsWith("#") ? `${l.replace(/^#+\s*/, "")}:` : l));
      expect([c.name, fromSections(c.expect)]).toEqual([c.name, back]);
    }
  });
  test("tabular.json", () => {
    for (const c of vector("tabular.json").cases) {
      const t = buildTabular(c.ingredients, c.steps);
      const e = c.expect;
      const label = c.name;
      if (e.rows) expect([label, t.rows.map((r) => r.ingredient)]).toEqual([label, e.rows]);
      if (e.leaderEnd) expect([label, t.rows.map((r) => r.leaderEnd)]).toEqual([label, e.leaderEnd]);
      if (e.columnCount !== undefined) expect([label, t.columnCount]).toEqual([label, e.columnCount]);
      if (e.blocks) expect([label, t.blocks]).toEqual([label, e.blocks]);
      if (e.blocksInclude)
        for (const b of e.blocksInclude) expectSubset(t.blocks.find((x) => x.step === b.step), b, `${label} block ${b.step}`);
      if (e.leaderEndOf)
        for (const [i, le] of Object.entries(e.leaderEndOf)) expect([label, i, t.rows.find((r) => r.ingredient === Number(i))?.leaderEnd]).toEqual([label, i, le]);
      if (e.unused) expect([label, t.unused]).toEqual([label, e.unused]);
      if (e.unanchoredSteps) expect([label, t.unanchoredSteps]).toEqual([label, e.unanchoredSteps]);
      if (e.mentioned) for (const [s, m] of Object.entries(e.mentioned)) expect([label, s, t.steps[Number(s)]?.mentioned]).toEqual([label, s, m]);
      if (e.stepCount !== undefined) expect([label, t.steps.length]).toEqual([label, e.stepCount]);
      if (e.sections) expect([label, t.steps.map((s) => s.section)]).toEqual([label, e.sections]);
    }
  });
});

describe("lexicons (shared/data/lexicon)", () => {
  const sharedJson = (rel: string) => {
    const strip = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "$schema" && k !== "$comment").map(([k, x]) => [k, strip(x)])) : v;
    return strip(JSON.parse(sharedText(rel)));
  };

  test("lexicon.generated.ts matches the shared files (python3 shared/lexicon/build_lexicon.py)", () => {
    const index = JSON.parse(sharedText("data/lexicon/index.json"));
    expect(LEXICON_LANGUAGES).toEqual(index.languages);
    for (const lang of index.languages) expect([lang, LEXICONS[lang]]).toEqual([lang, sharedJson(`data/lexicon/${lang}.json`)]);
    expect(UNITS_DATA).toEqual(sharedJson("data/units.json") as any);
    expect(LANGUAGES_DATA).toEqual(sharedJson("data/languages.json") as any);
  });

  test("files validate against their schemas", async () => {
    const v = await import("../src/schema/generated/validators.js");
    const check = (validate: any, rel: string) => {
      const ok = validate(JSON.parse(sharedText(rel)));
      expect([rel, ok, validate.errors ?? null]).toEqual([rel, true, null]);
    };
    for (const lang of LEXICON_LANGUAGES) check(v.lexicon, `data/lexicon/${lang}.json`);
    check(v.units, "data/units.json");
    check(v.languages, "data/languages.json");
  });

  test("every word is folded and every UI language has a lexicon", () => {
    const fold = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
    const walk = (v: unknown, path: string, out: string[]) => {
      if (typeof v === "string") {
        if (v !== fold(v)) out.push(`${path}: ${v}`);
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, out));
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) if (!["language", "pluralRules", "regionalPluralRules", "display", "label", "caseSensitiveUnitAliases", "defaultNames", "conversionText"].includes(k)) walk(x, `${path}.${k}`, out);
      }
    };
    for (const lang of LEXICON_LANGUAGES) {
      const bad: string[] = [];
      walk(LEXICONS[lang], lang, bad);
      expect(bad).toEqual([]);
    }
    for (const { code } of LANGUAGES_DATA.ui) expect([code, LEXICON_LANGUAGES.includes(code.split("-")[0]!)]).toEqual([code, true]);
  });

  test("plural rules agree with Intl.PluralRules", () => {
    const samples = [0, 1, 2, 3, 5, 11, 21, 101, 1000, 1.5, 0.5, 2.25, 10.1];
    for (const lang of LEXICON_LANGUAGES) {
      const intl = new Intl.PluralRules(lang);
      const rules = LEXICONS[lang]!.pluralRules;
      for (const n of samples) {
        const ops = pluralOperands(n);
        const ours = (["zero", "one", "two", "few", "many"] as const).find((c) => rules[c] && pluralRuleMatches(rules[c]!, ops)) ?? "other";
        expect([lang, n, ours]).toEqual([lang, n, intl.select(n)]);
      }
    }
  });
});

describe("shopping items and their recipes (shopping-recipes.json, AR §4.2)", () => {
  type Ref = { id: string | null; title: string };
  const v = vector<{ effective: { recipes: Ref[]; recipeId: string | null; recipeTitle: string | null; expected: Ref[] }[]; adding: { list: Ref[]; recipe: Ref | null; expected: Ref[] }[] }>("shopping-recipes.json");
  test("effective", () => {
    for (const c of v.effective) expect(shoppingItemRecipes(c)).toEqual(c.expected);
  });
  test("adding", () => {
    for (const c of v.adding) expect(withShoppingRecipe(c.list, c.recipe)).toEqual(c.expected);
  });
  test("addGroupsToShopping: merges sum quantities and append recipes once", () => {
    const cake = { id: "11111111-1111-4111-8111-111111111111", title: "Cheesecake" };
    const existing = [
      { id: "a", name: "eggs", quantity: 2, unit: null, isChecked: false, recipeId: cake.id, recipeTitle: cake.title },
      { id: "b", name: "salt", quantity: null, unit: null, isChecked: false, recipes: [] },
      { id: "c", name: "sugar", quantity: 100, unit: "g", isChecked: true, recipes: [] },
    ];
    const r = addGroupsToShopping(
      [
        { lines: ["4 eggs", "salt", "200 g sugar"], factor: 0.5, recipe: { id: null, title: "Flan" } },
        { lines: ["1 eggs", "200 g sugar"], recipe: cake },
        { lines: ["1 eggs"] },
      ],
      existing,
    );
    expect(r.merged).toEqual([
      { id: "a", name: "eggs", quantity: 6, unit: null, recipes: [cake, { id: null, title: "Flan" }], quantityChanged: true, recipesChanged: true },
      { id: "b", name: "salt", quantity: null, unit: null, recipes: [{ id: null, title: "Flan" }], quantityChanged: false, recipesChanged: true },
    ]);
    // the checked sugar isn't merged: a new item, for both recipes
    expect(r.added).toEqual([{ name: "sugar", quantity: 300, unit: "g", category: "pantry", recipes: [{ id: null, title: "Flan" }, cake] }]);
  });
});
