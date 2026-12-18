/** Importers from other apps against the shared vectors (docs/IMPORTERS.md §3–§9). */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ImportDeduper, NS_IMPORT, archiveImages, cleanIngredientLine, cleanStepLine, detectFormat, fallbackRecipeId, importArchive, melaDate,
  nativeRecipeId, parseDate, parseDurationText, parseServingsText, quantityText, source, sourceUuid, type ArchiveFormat,
} from "../src/importers/index";
import { uuidv5 } from "../src/sync/ids";
import { SHARED, vector } from "./helpers";

const VECTORS = join(SHARED, "vectors");
const fileBytes = (rel: string) => new Uint8Array(readFileSync(join(VECTORS, rel)));
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

describe("import-common.json", () => {
  const v = vector("import-common.json");
  test("namespace", () => expect(NS_IMPORT).toBe(v.namespace));
  test("parseDurationText", () => {
    for (const c of v.parseDurationText) expect([c.text, parseDurationText(c.text)]).toEqual([c.text, c.expect]);
  });
  test("parseServingsText", () => {
    for (const c of v.parseServingsText) expect([c.value, parseServingsText(c.value)]).toEqual([c.value, c.expect]);
  });
  test("parseDate / melaDate", () => {
    for (const c of v.parseDate) expect([c.text, parseDate(c.text)]).toEqual([c.text, c.expect]);
    for (const c of v.melaDate) expect([c.value, melaDate(c.value)]).toEqual([c.value, c.expect]);
  });
  test("cleanIngredientLine / cleanStepLine", () => {
    for (const c of v.cleanIngredientLine) expect([c.line, cleanIngredientLine(c.line)]).toEqual([c.line, c.expect]);
    for (const c of v.cleanStepLine) expect([c.line, cleanStepLine(c.line)]).toEqual([c.line, c.expect]);
  });
  test("sourceUuid / nativeId / fallbackId", () => {
    for (const c of v.sourceUuid) expect([c.value, sourceUuid(c.value)]).toEqual([c.value, c.expect]);
    for (const c of v.nativeId) {
      expect(uuidv5(NS_IMPORT, c.name)).toBe(c.expect);
      expect(nativeRecipeId(c.format as ArchiveFormat, c.nativeId)).toBe(c.expect);
    }
    for (const c of v.fallbackId) {
      expect(uuidv5(NS_IMPORT, c.name)).toBe(c.expect);
      expect(fallbackRecipeId(c.format as ArchiveFormat, c.title, c.sourceURL, c.occurrence)).toBe(c.expect);
    }
  });
  test("source / quantityText", () => {
    for (const c of v.source) expect(source(c.input.url, c.input.name)).toEqual(c.expect);
    for (const c of v.quantityText) expect([c.value, quantityText(c.value)]).toEqual([c.value, c.expect]);
  });
  test("dedupe", () => {
    for (const c of v.dedupe) {
      const d = new ImportDeduper(c.existing);
      expect([c.name, c.incoming.map((i: any) => d.decide(i))]).toEqual([c.name, c.expect]);
    }
  });
});

test("import-detect.json", () => {
  for (const c of vector("import-detect.json").cases) {
    expect([c.fileName, detectFormat(c.fileName, fileBytes(c.file))]).toEqual([c.fileName, c.expect]);
  }
});

async function runCase(c: any) {
  const name = baseName(c.file);
  const bytes = fileBytes(c.file);
  const det = detectFormat(name, bytes);
  expect([c.name, det]).toEqual([c.name, { format: c.expected.format, container: c.expected.container }]);
  const recipes: any[] = [];
  const errors: string[] = [];
  for await (const it of importArchive(name, bytes)) {
    if (it.recipe) {
      const { format: _f, images: _i, ...rest } = it.recipe;
      recipes.push({ ...rest, photoCount: archiveImages(it.recipe).length });
    } else errors.push(it.entry);
  }
  expect([c.name, errors.sort()]).toEqual([c.name, [...c.expected.errors].sort()]);
  expect([c.name, recipes.length]).toEqual([c.name, c.expected.recipes.length]);
  for (const want of c.expected.recipes) {
    const got = recipes.find((r) => r.id === want.id);
    expect([c.name, want.title, got ?? null]).toEqual([c.name, want.title, want]);
  }
}

for (const file of ["paprika.json", "mela.json", "recipekeeper.json", "schemaorg-archive.json", "mealie.json"]) {
  describe(file, () => {
    for (const c of vector(file).cases) test(c.name, () => runCase(c));
  });
}

test("unknown format or unreadable container", async () => {
  const run = async (bytes: Uint8Array) => {
    try {
      for await (const _ of importArchive("x.bin", bytes)) void _;
      return "ok";
    } catch (e) {
      return (e as Error).message;
    }
  };
  expect(await run(new TextEncoder().encode("hola"))).toBe("unknown_format");
  expect(await run(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toBe("unreadable_file");
});
