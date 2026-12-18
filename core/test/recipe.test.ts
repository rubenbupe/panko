import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { convertDraftUnits, convertText, defaultUnitsForLocale, fromSchemaOrg, kitchenRound, normalizeDraft, readableText, recipeToRecord, recordToRecipe, toSchemaOrg, validateDraft } from "../src/recipe/index";
import { validateRecord } from "../src/schema/index";
import { expectSubset, SHARED, fixture, sharedText, vector } from "./helpers";

describe("schemaorg-to-panko.json", () => {
  for (const c of vector("schemaorg-to-panko.json").cases) {
    test(c.name, () => {
      const input = c.input.htmlFile ? readFileSync(join(SHARED, "vectors", c.input.htmlFile), "utf8") : c.input.jsonld;
      const got = fromSchemaOrg(input, c.input.pageUrl);
      if (c.expect === null) expect(got).toBeNull();
      else expectSubset(got, c.expect, c.name);
      if (got) expect(validateDraft(got).errors).toEqual([]);
    });
  }
});

describe("panko-to-schemaorg.json", () => {
  for (const c of vector("panko-to-schemaorg.json").cases) {
    test(c.name, () => {
      const got = toSchemaOrg(c.input);
      if (c.exact) expect(got).toEqual(c.expect);
      else expectSubset(got, c.expect, c.name);
    });
  }
});

test("recipe-page.expected.json matches the record mapping", () => {
  const exp = fixture("recipe-page.expected.json");
  const r = fromSchemaOrg(sharedText("fixtures/recipe-page.html"), exp.url)!;
  expect(r.title).toBe(exp.title);
  expect(r.summary).toBe(exp.summary);
  expect(r.yield?.servings).toBe(exp.servings);
  expect((r.images![0] as { url: string }).url).toBe(exp.imageUrl);
  expect(r.ingredients.flatMap((s) => s.items.map((i) => i.text)).join("\n")).toBe(exp.ingredientsText);
  expect(r.source?.name).toBe(exp.sourceName);
});

test("microdata", () => {
  const html = `<html><body><div itemscope itemtype="http://schema.org/Recipe">
    <h1 itemprop="name">Gazpacho &amp; más</h1>
    <meta itemprop="prepTime" content="PT20M">
    <img itemprop="image" src="https://example.com/g.jpg">
    <span itemprop="recipeYield">4 raciones</span>
    <ul><li itemprop="recipeIngredient">1 kg de tomates</li><li itemprop="recipeIngredient">1 pepino</li></ul>
    <div itemprop="recipeInstructions"><ol><li>Tritura todo.</li><li>Enfría 2 horas.</li></ol></div>
  </div></body></html>`;
  const r = fromSchemaOrg(html, "https://example.com/gazpacho")!;
  expectSubset(r, {
    title: "Gazpacho & más",
    prepTime: "PT20M",
    yield: { servings: 4, text: "4 raciones" },
    images: [{ url: "https://example.com/g.jpg" }],
    ingredients: [{ name: null, items: [{ text: "1 kg de tomates", quantity: 1, unit: "kg" }, { text: "1 pepino" }] }],
    steps: [{ name: null, items: [{ text: "Tritura todo." }, { text: "Enfría 2 horas." }] }],
  });
});

test("readableText strips scripts and navigation", () => {
  const t = readableText(`<html><head><title>Receta</title><script>var x=1</script></head><body><nav>Menú</nav><p>Hola&nbsp;mundo</p><ul><li>uno</li><li>dos</li></ul><footer>pie</footer></body></html>`);
  expect(t).toBe("Receta\n\nHola mundo\n\nuno\n\ndos");
});

test("normalizeDraft + validateDraft + recipeToRecord/recordToRecipe", () => {
  const draft = normalizeDraft({
    title: "  Crema &amp; nata ",
    ingredients: [{ name: "Base:", items: [{ text: "- 200 g de harina" }, { text: "2 huevos" }] }],
    steps: [{ name: null, items: [{ text: "1. Mezcla." }, { text: "Paso 2: Hornea." }] }],
    prepTime: "PT90M",
    cookTime: "PT0H30M",
    totalTime: "PT2H",
    tags: ["Postre", "postre", "Fácil"],
    images: [{ url: "https://e.com/a.jpg" }, { url: "https://e.com/a.jpg" }],
    source: { kind: "web", url: "https://www.e.com/x/?utm_source=a" },
  } as never);
  expectSubset(draft, {
    title: "Crema & nata",
    ingredients: [{ name: "Base", items: [{ text: "200 g de harina", quantity: 200, unit: "g", name: "harina" }, { text: "2 huevos", quantity: 2 }] }],
    steps: [{ name: null, items: [{ text: "Mezcla." }, { text: "Hornea." }] }],
    prepTime: "PT1H30M",
    cookTime: "PT30M",
    totalTime: null,
    tags: ["Postre", "Fácil"],
    images: [{ url: "https://e.com/a.jpg" }],
    source: { url: "https://www.e.com/x" },
  });
  expect(validateDraft(draft)).toEqual({ ok: true, errors: [] });
  expect(validateDraft({ title: "x", ingredients: [], steps: [] }).ok).toBe(false);
  const values = recipeToRecord({ ...draft, images: [{ hash: "a".repeat(64), url: "https://e.com/a.jpg" }] }, { createdAt: 1 });
  expect(validateRecord("recipe", values)).toEqual({ ok: true });
  const back = recordToRecipe("0b9f6a3e-2c1d-4e5f-8a7b-9c0d1e2f3a4b", values);
  expect(validateDraft(back).errors).toEqual([]);
});

describe("unit-convert.json", () => {
  const v = vector<{
    kitchenRound: { value: number; unit: string; expect: number }[];
    defaultUnitsForLocale: { locale: string | null; expect: string }[];
    convertText: { text: string; units: "metric" | "imperial"; lang: string; expect: string }[];
    convertDraftUnits: { units: "metric" | "imperial"; lang: string; recipe: never; expect: unknown }[];
  }>("unit-convert.json");
  test("kitchenRound", () => {
    for (const c of v.kitchenRound) expect([c.value, c.unit, kitchenRound(c.value, c.unit)]).toEqual([c.value, c.unit, c.expect]);
  });
  test("defaultUnitsForLocale", () => {
    for (const c of v.defaultUnitsForLocale) expect([c.locale, defaultUnitsForLocale(c.locale)]).toEqual([c.locale, c.expect]);
  });
  test("convertText", () => {
    for (const c of v.convertText) expect([c.text, convertText(c.text, c.units, c.lang)]).toEqual([c.text, c.expect]);
  });
  test("convertText is idempotent", () => {
    for (const c of v.convertText) expect(convertText(c.expect, c.units, c.lang)).toBe(c.expect);
  });
  test("convertDraftUnits", () => {
    for (const c of v.convertDraftUnits) expect(convertDraftUnits(c.recipe, c.units, c.lang)).toEqual(c.expect as never);
  });
});
