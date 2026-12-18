/** Orphan blob sweep (AR §5.6): grace period, trash, recent import drafts and re-linking. */
import { afterEach, describe, expect, test } from "bun:test";
import type { ImportService } from "../src/import/pipeline";
import { createImportService, importModule } from "../src/import/routes";
import { makeServer, pngBytes, sha256, storedHash, type Session, type TestServer } from "./helpers";

const PAGE = `<!doctype html><html><head><title>Bizcocho</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Bizcocho","image":"https://recetas.example/borrador.png",
"recipeIngredient":["3 huevos","250 g de harina"],"recipeInstructions":[{"@type":"HowToStep","text":"Mezcla."},{"@type":"HowToStep","text":"Hornea 30 minutos."}]}</script></head><body></body></html>`;
const DRAFT_IMG = pngBytes(99);
const fakeFetch = (async (url: string | URL | Request) => {
  const u = String(url);
  if (u === "https://recetas.example/bizcocho") return new Response(PAGE, { headers: { "Content-Type": "text/html" } });
  if (u === "https://recetas.example/borrador.png") return new Response(DRAFT_IMG as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": "image/png" } });
  return new Response("no", { status: 404 });
}) as typeof fetch;

let srv: TestServer;
let imp: ImportService;
afterEach(() => srv?.close());

const H = 3_600_000;
const hlc = (t = Date.now()) => `${t}-0000-aaaaaaaaaaaaaaaa`;
const recipe = (id: string, hash: string, deleted = false, t = hlc()) => ({
  type: "recipe",
  id,
  fields: { title: { v: id.slice(-4), t }, createdAt: { v: 1764900000000, t }, deleted: { v: deleted, t }, images: { v: [{ hash }], t } },
});
const R1 = "0b9f6a3e-2c1d-4e5f-8a7b-000000000001";
const R2 = "0b9f6a3e-2c1d-4e5f-8a7b-000000000002";

async function setup(): Promise<{ ana: Session; space: string }> {
  srv = makeServer({ AI_PROVIDER: "fake" }, { modules: (s) => [importModule((imp = createImportService(s, { fetchImpl: fakeFetch, resolve: async () => ["93.184.216.34"], timeoutMs: 5000 })))] });
  const ana = await srv.register("ana@panko.test", { locale: "es-ES" });
  return { ana, space: ana.user.personalSpaceId };
}

async function putBlob(token: string, space: string, bytes: Uint8Array) {
  const h = sha256(bytes);
  expect((await srv.req("PUT", `/v1/spaces/${space}/blobs/${h}`, { token, raw: bytes, headers: { "Content-Type": "image/png" } })).status).toBe(204);
  return h;
}
const linked = (space: string, h: string) => srv.services.blobs.isLinked(space, h);
const onDisk = (h: string) => srv.services.blobs.exists(h);

describe("orphan blob sweep", () => {
  test("respects the grace period, photos of live and trashed recipes, and recent drafts", async () => {
    const { ana, space } = await setup();
    const live = await putBlob(ana.token, space, pngBytes(1));
    const trashed = await putBlob(ana.token, space, pngBytes(2));
    const orphan = await putBlob(ana.token, space, pngBytes(3));
    const sync = await srv.req("POST", `/v1/spaces/${space}/sync`, { token: ana.token, body: { cursor: 0, epoch: null, changes: [recipe(R1, live), recipe(R2, trashed, true)] } });
    expect(sync.body.rejected).toEqual([]);
    // Import without saving (`save: false`, the user cancels the draft): leaves its photo as a space blob.
    const job = await srv.req("POST", "/v1/imports", { token: ana.token, body: { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/bizcocho" }, options: { save: false } } });
    expect(job.status).toBe(202);
    await imp.idle();
    const draft = await storedHash(DRAFT_IMG);
    expect(linked(space, draft)).toBe(true);

    const now = Date.now();
    // Within the grace period (24 h by default) nothing is touched.
    expect(srv.services.gcBlobs(now + 1 * H)).toEqual({ unlinked: 0, deleted: 0 });
    // Past the link's grace period but with the draft still recent: only the orphan goes.
    srv.services.db.query("UPDATE space_blobs SET created_at = 0").run();
    srv.services.db.query("UPDATE blobs SET created_at = 0").run();
    expect(srv.services.gcBlobs(now + 1 * H)).toEqual({ unlinked: 1, deleted: 1 });
    expect([linked(space, orphan), onDisk(orphan)]).toEqual([false, false]);
    expect([linked(space, live), linked(space, trashed), linked(space, draft)]).toEqual([true, true, true]);
    // 24 h after the draft, its photo goes; the trashed recipe's photo stays (it can be restored).
    expect(srv.services.gcBlobs(now + 25 * H)).toEqual({ unlinked: 1, deleted: 1 });
    expect([linked(space, draft), onDisk(draft)]).toEqual([false, false]);
    expect([linked(space, trashed), onDisk(trashed)]).toEqual([true, true]);
    // Once the tombstone is purged (TOMBSTONE_TTL_DAYS), its photo is an orphan.
    expect(srv.services.gcTombstones(now + 91 * 86_400_000)).toBe(1);
    expect(srv.services.gcBlobs(now + 91 * 86_400_000)).toEqual({ unlinked: 1, deleted: 1 });
    expect(onDisk(trashed)).toBe(false);
    expect([linked(space, live), onDisk(live)]).toEqual([true, true]);
  });

  test("re-uploading a blob renews the grace period; a file shared with another space is not deleted", async () => {
    const { ana, space } = await setup();
    const other = (await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Casa" } })).body.id;
    const h = await putBlob(ana.token, space, pngBytes(5));
    await putBlob(ana.token, other, pngBytes(5));
    srv.services.db.query("UPDATE space_blobs SET created_at = 0").run();
    srv.services.db.query("UPDATE blobs SET created_at = 0").run();
    await putBlob(ana.token, other, pngBytes(5)); // re-upload: link renewed
    const res = srv.services.gcBlobs(Date.now() + H);
    expect(res).toEqual({ unlinked: 1, deleted: 0 });
    expect([linked(space, h), linked(other, h), onDisk(h)]).toEqual([false, true, true]);
  });
});
