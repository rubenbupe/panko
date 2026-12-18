import { expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import { archiveImages, archiveRecipeId, archiveToPankoRecipe, croutonRecipe, detectFormat, importArchive, tagColor } from "../src/importers/index";
import { validateDraft } from "../src/recipe/index";
import { vector } from "./helpers";

test("crouton.json", () => {
  for (const c of vector("crouton.json").cases) {
    const r = croutonRecipe(c.input);
    const { imageCount, ...rest } = c.expected;
    const got = {
      id: r.id, title: r.title, servings: r.servings, prepMinutes: r.prepMinutes, cookMinutes: r.cookMinutes,
      sourceURL: r.sourceURL, sourceName: r.sourceName, notes: r.notes, nutrition: r.nutrition, isFavorite: r.isFavorite,
      tags: r.tags, ingredientsText: r.ingredientsText, stepsText: r.stepsText,
    };
    expect([c.name, got]).toEqual([c.name, rest]);
    expect([c.name, r.images.length]).toEqual([c.name, imageCount]);
  }
});

test("tag color by hue", () => {
  expect(tagColor("#3398EE")).toBe("blue");
  expect(tagColor("#808080")).toBe("gray");
  expect(tagColor("zz")).toBe("blue");
});

/** Minimal zip (stored or deflate) for tests. */
function makeZip(files: { name: string; data: Uint8Array; deflate?: boolean }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const body = f.deflate ? new Uint8Array(deflateRawSync(f.data)) : f.data;
    const local = new Uint8Array(30 + name.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(8, f.deflate ? 8 : 0, true);
    dv.setUint32(18, body.length, true);
    dv.setUint32(22, f.data.length, true);
    dv.setUint16(26, name.length, true);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, f.deflate ? 8 : 0, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    chunks.push(local, body);
    central.push(cen);
    offset += local.length + body.length;
  }
  const cenSize = central.reduce((a, c) => a + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, eocd];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

test("importArchive: Crouton zip (stored + deflate), invalid entries and photos", async () => {
  const cases = vector("crouton.json").cases;
  const enc = new TextEncoder();
  const zip = makeZip([
    { name: "Recetas/a.crumb", data: enc.encode(JSON.stringify(cases[0].input)) },
    { name: "Recetas/b.crumb", data: enc.encode(JSON.stringify(cases[1].input)), deflate: true },
    { name: "Recetas/roto.crumb", data: enc.encode("{no json"), deflate: true },
    { name: "__MACOSX/._a.crumb", data: enc.encode("x") },
    { name: "leeme.txt", data: enc.encode("hola") },
  ]);
  expect(detectFormat("export.zip", zip)).toEqual({ format: "crouton", container: "zip" });
  const items = [];
  for await (const it of importArchive("export.zip", zip)) items.push(it);
  expect(items.map((i) => [i.entry, i.recipe?.title ?? null, i.error !== null])).toEqual([
    ["Recetas/a.crumb", "Palomitas de atún", false],
    ["Recetas/b.crumb", "Cantidades", false],
    ["Recetas/roto.crumb", null, true],
  ]);
  const first = items[0]!.recipe!;
  // The vector uses a truncated JPEG ("/9j/AA=="): it is recognized by its signature.
  expect(archiveImages(first).map((i) => i.type)).toEqual(["image/jpeg"]);
  expect(archiveRecipeId(first)).toBe("0026813e-486d-4b6d-9a75-21594cd544eb");
  const draft = archiveToPankoRecipe(first);
  expect(draft.isFavorite).toBe(false);
  expect(draft.tags).toContain("⭐️Favorita");
  expect(draft.steps[0]!.name).toBe("Masa");
  expect(validateDraft(draft).errors).toEqual([]);
  const single = new TextEncoder().encode(JSON.stringify(cases[2].input));
  expect(detectFormat("Filetes.crumb", single)).toEqual({ format: "crouton", container: "file" });
});

test("TS inflate (fixed, dynamic and stored blocks)", async () => {
  const { inflateRawSync } = await import("../src/importers/inflate");
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const words = ["harina", "huevo", "leche", "azúcar", "mantequilla", "sal", "200 g", "\n"];
  const text = Array.from({ length: 20000 }, () => words[Math.floor(rnd() * words.length)]).join(" ");
  const bin = new Uint8Array(70000).map(() => Math.floor(rnd() * 256));
  for (const data of [new TextEncoder().encode(text), bin, new Uint8Array(0), new TextEncoder().encode("a")]) {
    for (const level of [0, 1, 9]) {
      const c = new Uint8Array(deflateRawSync(data, { level }));
      expect(inflateRawSync(c)).toEqual(data);
    }
  }
});

test("crouton: optional dateCreated sets createdAt", () => {
  const base = { name: "Sopa", uuid: "74F80033-BC2E-49EF-9D29-73EED889C64C", ingredients: [], steps: [] };
  expect(croutonRecipe(base).createdAt).toBeNull();
  const dated = croutonRecipe({ ...base, dateCreated: "2025-03-27T13:23:32Z" });
  expect(dated.createdAt).toBe(Date.parse("2025-03-27T13:23:32Z"));
  expect(archiveToPankoRecipe(dated).createdAt).toBe(Date.parse("2025-03-27T13:23:32Z"));
  expect(croutonRecipe({ ...base, dateCreated: "no es fecha" }).createdAt).toBeNull();
});
