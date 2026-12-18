/** Server-side import of app exports (Crouton format as the sample). Synthetic data only (no real exports). */
import { afterEach, describe, expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import { parseDate } from "../src/import/archives";
import type { ImportService } from "../src/import/pipeline";
import { createImportService, importModule } from "../src/import/routes";
import { makeServer, pngBytes, storedHash, type Session, type TestServer } from "./helpers";

/** Minimal zip (stored or deflate). */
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

const UUID_A = "11111111-2222-4333-8444-555555555555";
const UUID_C = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const IMG = pngBytes(42);
const crumb = (o: Record<string, unknown>) => new TextEncoder().encode(JSON.stringify(o));
const ingredients = [
  { order: 0, uuid: "i1", quantity: { amount: 200, quantityType: "GRAMS" }, ingredient: { uuid: "x", name: "harina" } },
  { order: 1, uuid: "i2", quantity: { amount: 2, quantityType: "ITEM" }, ingredient: { uuid: "y", name: "huevos" } },
];
const steps = [
  { order: 0, uuid: "s1", isSection: false, step: "Mezcla la harina con los huevos." },
  { order: 1, uuid: "s2", isSection: false, step: "Hornea 20 minutos." },
];

function exportZip(): Uint8Array {
  return makeZip([
    {
      name: "Crouton Recipes/Bizcocho sintético.crumb",
      data: crumb({ uuid: UUID_A.toUpperCase(), name: "Bizcocho sintético", serves: 6, duration: 10, cookingDuration: 30, webLink: "https://recetas.example/bizcocho", images: [Buffer.from(IMG).toString("base64")], tags: [{ name: "Fácil", color: "#3398EE" }, { name: "Postres", color: "#D8567A" }], ingredients, steps }),
      deflate: true,
    },
    { name: "Crouton Recipes/Tortilla.crumb", data: crumb({ name: "Tortilla  de Patatas", serves: 2, ingredients, steps }) },
    { name: "Crouton Recipes/Receta C.crumb", data: crumb({ uuid: UUID_C, name: "Receta C", ingredients, steps }), deflate: true },
    { name: "Crouton Recipes/rota.crumb", data: new TextEncoder().encode("{no es json") },
    { name: "__MACOSX/Crouton Recipes/._Tortilla.crumb", data: new TextEncoder().encode("x") },
  ]);
}

let srv: TestServer;
let imp: ImportService;
afterEach(() => srv?.close());

async function setup(): Promise<{ ana: Session; space: string }> {
  srv = makeServer(
    { AI_PROVIDER: "fake", PANKO_OPEN_SIGNUP: "true" },
    {
      modules: (s) => {
        imp = createImportService(s);
        return [importModule(imp)];
      },
    },
  );
  const ana = await srv.register("ana@panko.test", { locale: "es-ES" });
  return { ana, space: ana.user.personalSpaceId };
}

async function uploadArchive(token: string, bytes: Uint8Array, contentType = "application/zip", filename = "Crouton Recipes.zip"): Promise<string> {
  const c = await srv.req("POST", "/v1/uploads", { token, body: { kind: "archive", contentType, size: bytes.length, filename } });
  expect(c.status).toBe(201);
  const u = new URL(c.body.putUrl);
  expect((await srv.req("PUT", u.pathname + u.search, { raw: bytes, headers: c.body.headers })).status).toBe(200);
  expect((await srv.req("POST", `/v1/uploads/${c.body.uploadId}/complete`, { token })).body.status).toBe("ready");
  return c.body.uploadId;
}

async function runArchive(token: string, space: string, body: Record<string, unknown>) {
  const r = await srv.req("POST", `/v1/spaces/${space}/archive-imports`, { token, body });
  if (r.status !== 202) return r;
  await imp.archives.idle();
  return srv.req("GET", `/v1/archive-imports/${r.body.id}`, { token });
}

const values = (rec: any) => Object.fromEntries(Object.entries(rec.fields).map(([k, f]: any) => [k, f.v]));

describe("server-side Crouton import", () => {
  test("creates recipes, tags and photos; skips duplicates; restores from trash; dates from the map", async () => {
    const { ana, space } = await setup();
    const t = `${Date.now()}-0000-aaaaaaaaaaaaaaaa`;
    const TAG = "0b9f6a3e-2c1d-4e5f-8a7b-0000000000aa";
    const TORT = "0b9f6a3e-2c1d-4e5f-8a7b-0000000000bb";
    const pre = await srv.req("POST", `/v1/spaces/${space}/sync`, {
      token: ana.token,
      body: {
        cursor: 0,
        epoch: null,
        changes: [
          { type: "tag", id: TAG, fields: { name: { v: "fácil", t }, color: { v: "green", t }, createdAt: { v: 1, t }, deleted: { v: false, t } } },
          { type: "recipe", id: TORT, fields: { title: { v: "Tortilla de patatas", t }, createdAt: { v: 1764900000000, t }, deleted: { v: false, t } } },
          { type: "recipe", id: UUID_C, fields: { title: { v: "Receta C vieja", t }, createdAt: { v: 1764900000000, t }, deleted: { v: true, t } } },
        ],
      },
    });
    expect(pre.body.rejected).toEqual([]);

    const uploadId = await uploadArchive(ana.token, exportZip());
    const job = await runArchive(ana.token, space, {
      uploadId,
      createdAt: { [UUID_A.toUpperCase()]: "2021-03-04T10:00:00Z", "receta c": 1600000000, "Tortilla de patatas": "2020-01-02T00:00:00Z" },
      overwriteCreatedAt: true,
    });
    expect(job.body).toMatchObject({ status: "done", format: "crouton", progress: { done: 4, total: 4 } });
    const sum = job.body.summary;
    expect(sum.imported.map((i: any) => i.title).sort()).toEqual(["Bizcocho sintético", "Receta C"]);
    expect(sum.skipped).toEqual([{ id: TORT, title: "Tortilla de Patatas", reason: "same_title" }]);
    expect(sum.failed.map((f: any) => f.name)).toEqual(["rota.crumb"]);
    expect(sum).toMatchObject({ datesUpdated: 1, tagsCreated: 1 });

    const a = values((await srv.req("GET", `/v1/spaces/${space}/records/recipe/${UUID_A}`, { token: ana.token })).body);
    expect(a).toMatchObject({ title: "Bizcocho sintético", createdAt: Date.parse("2021-03-04T10:00:00Z"), yield: { servings: 6, text: null }, source: { kind: "web", url: "https://recetas.example/bizcocho" } });
    const imgHash = await storedHash(IMG); // PNG → JPEG when stored
    expect(a.images).toEqual([{ hash: imgHash, width: 1, height: 1 }]);
    expect(a.tagIds[0]).toBe(TAG); // matched by name ignoring accents and case
    expect(a.tagIds).toHaveLength(2);
    expect(a.ingredients[0].items.map((i: any) => i.text)).toEqual(["200 g harina", "2 huevos"]);
    const blob = await srv.req("GET", `/v1/spaces/${space}/blobs/${imgHash}`, { token: ana.token });
    expect(blob.status).toBe(200);
    const c = values((await srv.req("GET", `/v1/spaces/${space}/records/recipe/${UUID_C}`, { token: ana.token })).body);
    expect(c).toMatchObject({ title: "Receta C", deleted: false, createdAt: 1600000000000 });
    const tort = values((await srv.req("GET", `/v1/spaces/${space}/records/recipe/${TORT}`, { token: ana.token })).body);
    expect(tort).toMatchObject({ title: "Tortilla de patatas", createdAt: Date.parse("2020-01-02T00:00:00Z") });
    // The uploaded zip is deleted when done.
    expect(srv.services.db.query("SELECT 1 FROM uploads WHERE id = ?1").get(uploadId)).toBeNull();

    // Re-importing duplicates nothing.
    const again = await runArchive(ana.token, space, { uploadId: await uploadArchive(ana.token, exportZip()) });
    expect(again.body.summary.imported).toEqual([]);
    expect(again.body.summary.skipped.map((s: any) => s.reason).sort()).toEqual(["same_id", "same_id", "same_title"]);
    expect((await srv.req("GET", "/v1/archive-imports", { token: ana.token })).body.items).toHaveLength(2);
  });

  test("standalone .crumb, unknown format, permissions and validation", async () => {
    const { ana, space } = await setup();
    const single = crumb({ name: "Gazpacho sintético", ingredients, steps });
    const ok = await runArchive(ana.token, space, { uploadId: await uploadArchive(ana.token, single, "application/json", "Gazpacho.crumb") });
    expect(ok.body.summary.imported.map((i: any) => i.title)).toEqual(["Gazpacho sintético"]);
    const bad = await runArchive(ana.token, space, { uploadId: await uploadArchive(ana.token, makeZip([{ name: "leeme.txt", data: new TextEncoder().encode("hola") }])) });
    expect(bad.body).toMatchObject({ status: "failed", error: { code: "unknown_format" } });
    // An upload from another user or of another kind is not accepted.
    const luis = await srv.register("luis@panko.test");
    const foreign = await srv.req("POST", `/v1/spaces/${luis.user.personalSpaceId}/archive-imports`, { token: luis.token, body: { uploadId: await uploadArchive(ana.token, single) } });
    expect(foreign.status).toBe(400);
    expect((await srv.req("POST", `/v1/spaces/${space}/archive-imports`, { token: luis.token, body: { uploadId: "0b9f6a3e-2c1d-4e5f-8a7b-0000000000cc" } })).status).toBe(404);
    expect((await srv.req("POST", `/v1/spaces/${space}/archive-imports`, { token: ana.token, body: { uploadId: "x", createdAt: [] } })).status).toBe(400);
    expect((await srv.req("GET", `/v1/archive-imports/${ok.body.id}`, { token: luis.token })).status).toBe(404);
    // Archives do not count toward the daily upload quota and have their own maximum.
    expect((await srv.req("POST", "/v1/uploads", { token: ana.token, body: { kind: "archive", contentType: "application/zip", size: 600 * 1024 * 1024 } })).status).toBe(413);
    expect((await srv.req("POST", "/v1/uploads", { token: ana.token, body: { kind: "archive", contentType: "application/zip", size: 400 * 1024 * 1024 } })).status).toBe(201);
  });

  test("dates: ms, seconds, ISO and invalid", () => {
    expect(parseDate(1600000000)).toBe(1600000000000);
    expect(parseDate(1600000000123)).toBe(1600000000123);
    expect(parseDate("1600000000")).toBe(1600000000000);
    expect(parseDate("2021-03-04")).toBe(Date.parse("2021-03-04"));
    expect(parseDate("ayer")).toBeNull();
    expect(parseDate(-5)).toBeNull();
  });
});
