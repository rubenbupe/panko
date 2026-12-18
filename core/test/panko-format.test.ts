/**
 * Guards the `.panko` format (docs/PANKO-FORMAT.md). The vector shared/vectors/panko-export.json is the contract:
 * iOS (ios/PankoTests), Android (PankoExportTest) and the web/core (this file) all import it and export it again.
 * If you add a field to a record schema, these tests force you to add it to the vector, which in turn makes every
 * platform's round trip test exercise it.
 */
import { describe, expect, test } from "bun:test";
import { schemas, validateRecord, validators, issuesOf, RECORD_INFO } from "../src/schema/index";
import {
  PANKO_EXPORT_TYPES,
  buildPankoExport,
  readPankoExport,
  readPankoFile,
  writePankoArchive,
  zipEntries,
  readZipEntry,
  type PankoExportType,
} from "../src/importers/index";
import { vector } from "./helpers";

type Doc = { records: Record<string, Record<string, unknown>[]>; [k: string]: unknown };
const raw = vector<Doc & { $comment?: string }>("panko-export.json");
const { $comment: _comment, ...doc } = raw;

const common = (schemas["common.schema.json"] as { $defs: Record<string, { properties?: Record<string, unknown> }> }).$defs;

/** Every key used anywhere under `value` whose parent is reached through `path` (dot-separated, `[]` = any item). */
function keysAt(values: unknown[], path: string[]): Set<string> {
  let level = values;
  for (const part of path) {
    level = level.flatMap((v) => {
      if (part === "[]") return Array.isArray(v) ? v : [];
      const next = v && typeof v === "object" ? (v as Record<string, unknown>)[part] : undefined;
      return next === undefined || next === null ? [] : [next];
    });
  }
  return new Set(level.flatMap((v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : [])));
}

describe("panko-export vector", () => {
  test("validates against panko-export.schema.json", () => {
    const ok = validators.pankoExport(doc);
    expect(ok ? [] : issuesOf(validators.pankoExport)).toEqual([]);
  });

  test("every record validates against its record schema", () => {
    const problems: string[] = [];
    for (const type of PANKO_EXPORT_TYPES) {
      for (const { id, ...fields } of doc.records[type] ?? []) {
        const r = validateRecord(type, fields);
        if (!r.ok) problems.push(`${type} ${String(id)}: ${JSON.stringify(r.issues)}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test("ids are unique lowercase UUIDs and references resolve", () => {
    const ids = PANKO_EXPORT_TYPES.flatMap((t) => (doc.records[t] ?? []).map((r) => String(r.id)));
    expect(new Set(ids).size).toBe(ids.length);
    const of = (t: PankoExportType) => new Set((doc.records[t] ?? []).map((r) => r.id));
    for (const r of doc.records.recipe!) {
      for (const c of r.collectionIds as string[]) expect(of("collection").has(c)).toBe(true);
      for (const t of r.tagIds as string[]) expect(of("tag").has(t)).toBe(true);
    }
    for (const c of doc.records.cookLog!) expect(of("recipe").has(c.recipeId)).toBe(true);
  });

  test("uses every field of every exported record schema", () => {
    const missing: string[] = [];
    for (const type of PANKO_EXPORT_TYPES) {
      const used = new Set((doc.records[type] ?? []).flatMap((r) => Object.keys(r)));
      for (const f of RECORD_INFO[type].fields) if (!used.has(f)) missing.push(`${type}.${f}`);
    }
    const recipes = doc.records.recipe!;
    const nested: [string, string[]][] = [
      ["ingredientSection", ["ingredients", "[]"]],
      ["ingredient", ["ingredients", "[]", "items", "[]"]],
      ["stepSection", ["steps", "[]"]],
      ["step", ["steps", "[]", "items", "[]"]],
      ["timer", ["steps", "[]", "items", "[]", "timers", "[]"]],
      ["yield", ["yield"]],
      ["source", ["source"]],
      ["person", ["author"]],
      ["video", ["video"]],
      ["nutrition", ["nutrition"]],
    ];
    for (const [def, path] of nested) {
      const used = keysAt(recipes, path);
      for (const f of Object.keys(common[def]!.properties ?? {})) if (!used.has(f)) missing.push(`recipe ${def}.${f}`);
    }
    expect(missing).toEqual([]);
  });
});

describe("panko.export round trip", () => {
  test("read → build gives the same document", () => {
    const rows = readPankoExport(doc);
    const records: Partial<Record<PankoExportType, Record<string, unknown>[]>> = {};
    for (const r of rows) (records[r.type] ??= []).push({ id: r.id, ...r.fields });
    const again = buildPankoExport({ records, spaceName: doc.spaceName as string, exportedAt: doc.exportedAt as number });
    expect(again).toEqual(doc as never);
    expect(Object.keys(again)).toEqual(["format", "version", "exportedAt", "spaceName", "records"]);
    expect(Object.keys(again.records)).toEqual([...PANKO_EXPORT_TYPES]);
  });

  test("build drops non-field keys and deleted records", () => {
    const out = buildPankoExport({
      records: {
        tag: [
          { id: "AAAAAAAA-0000-4000-8000-000000000001", name: "x", color: "blue", createdAt: 1, deleted: false, spaceId: "s", meta: {}, dirty: true, updatedAt: 2 },
          { id: "aaaaaaaa-0000-4000-8000-000000000002", name: "y", color: "red", createdAt: 1, deleted: true },
        ],
      },
      spaceName: "",
      exportedAt: 5,
    });
    expect(out.records.tag).toEqual([{ id: "aaaaaaaa-0000-4000-8000-000000000001", deleted: false, createdAt: 1, name: "x", color: "blue" }]);
    expect(out.records.recipe).toEqual([]);
    expect(validators.pankoExport(out)).toBe(true);
  });

  test("read rejects other documents and drops what isn't a record", () => {
    expect(() => readPankoExport({ format: "panko.export", version: 2, records: {} })).toThrow("invalid_document");
    expect(() => readPankoExport({ version: 1, recipes: [] })).toThrow("invalid_document");
    expect(() => readPankoExport({ format: "panko.recipe", recipe: {} })).toThrow("invalid_document");
    const rows = readPankoExport({
      format: "panko.export",
      version: 1,
      exportedAt: 1,
      spaceName: "",
      records: {
        tag: [{ id: "not-a-uuid", name: "a" }, { id: "AAAAAAAA-0000-4000-8000-000000000001", name: "b", deleted: true, extra: 1 }],
        feedItemState: [{ id: "aaaaaaaa-0000-4000-8000-000000000003" }],
        bogus: [{ id: "aaaaaaaa-0000-4000-8000-000000000004" }],
      },
    });
    expect(rows).toEqual([{ type: "tag", id: "aaaaaaaa-0000-4000-8000-000000000001", fields: { deleted: false, name: "b" } }]);
  });

  test("archive: manifest + panko.json + photos, readable back", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const hash = "b".repeat(64);
    const zip = await writePankoArchive(doc, new Map([[hash, jpeg]]), "web", new Date(1765000000000));
    const entries = zipEntries(zip);
    expect(entries.map((e) => e.name)).toEqual(["manifest.json", "panko.json", `photos/${hash}.jpg`]);
    const manifest = JSON.parse(new TextDecoder().decode(await readZipEntry(zip, entries[0]!)));
    expect(validators.pankoArchiveManifest(manifest) ? [] : issuesOf(validators.pankoArchiveManifest)).toEqual([]);
    expect(manifest).toEqual({ format: "panko-archive", version: 1, createdAt: 1765000000000, app: "panko", platform: "web" });
    const file = await readPankoFile(zip);
    expect(file.document).toEqual(doc);
    expect([...file.photos.keys()]).toEqual([hash]);
  });

  test("single recipe export: a one-recipe archive, valid and readable back with its photo", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);
    const hash = new Bun.CryptoHasher("sha256").update(png).digest("hex");
    const recipe = { ...doc.records.recipe![0]!, images: [{ hash }] } as unknown as Record<string, unknown> & { id: string };
    const ids = (k: string) => new Set(((recipe[k] as string[] | undefined) ?? []).map((s) => s.toLowerCase()));
    const folders = ids("collectionIds"), tags = ids("tagIds");
    const single = buildPankoExport({
      records: {
        recipe: [recipe],
        collection: (doc.records.collection ?? []).filter((c) => folders.has(String(c.id))),
        tag: (doc.records.tag ?? []).filter((t) => tags.has(String(t.id))),
        cookLog: (doc.records.cookLog ?? []).filter((l) => l.recipeId === recipe.id),
      },
      spaceName: "",
      exportedAt: 1765000000000,
    });
    expect(validators.pankoExport(single) ? [] : issuesOf(validators.pankoExport)).toEqual([]);
    const zip = await writePankoArchive(single, new Map([[hash, png]]), "web", new Date(1765000000000));
    expect(zipEntries(zip).map((e) => e.name)).toEqual(["manifest.json", "panko.json", `photos/${hash}.png`]);
    const file = await readPankoFile(zip);
    expect(file.archive).toBe(true);
    expect(file.photos.get(hash)).toEqual(png);
    const rows = readPankoExport(file.document);
    expect(rows.filter((r) => r.type === "recipe").map((r) => r.id)).toEqual([recipe.id]);
    expect(rows.find((r) => r.type === "recipe")!.fields.images).toEqual([{ hash }]);
    expect(rows.some((r) => r.type === "mealPlanEntry" || r.type === "shoppingItem" || r.type === "feed")).toBe(false);
  });
});
