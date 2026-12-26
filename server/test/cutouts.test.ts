/** AI cutouts (AR §4.6): capabilities, account preferences, one-by-one and batch requests, Gemini parsing, GC. */
import { afterEach, describe, expect, test } from "bun:test";
import sharp from "sharp";
import { CutoutService, GeminiImageModel, cutoutModule } from "../src/cutouts";
import { makeServer, sha256, type Session, type TestServer } from "./helpers";

let srv: TestServer;
let svc: CutoutService;
const modules = { modules: (s: any) => [cutoutModule((svc = new CutoutService(s)))] };
afterEach(() => srv?.close());

const RID = "0193b000-0000-7000-8000-000000000001";
const RID2 = "0193b000-0000-7000-8000-000000000002";

async function setup(env: Record<string, string> = {}): Promise<{ ana: Session; space: string; cover: string }> {
  srv = makeServer({ PANKO_OPEN_SIGNUP: "true", AI_PROVIDER: "fake", AI_ACCESS_DEFAULT: "allow", AI_IMAGE_FAKE_DELAY_MS: "0", ...env }, modules);
  const ana = await srv.register("ana@panko.test");
  const space = ana.user.personalSpaceId;
  const bytes = new Uint8Array(await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 80, b: 40 } } }).jpeg().toBuffer());
  const cover = sha256(bytes);
  await srv.services.blobs.put(cover, bytes, "image/jpeg");
  srv.services.blobs.link(space, cover);
  for (const id of [RID, RID2]) srv.services.records.write(space, "recipe", id, { title: "Shakshuka", createdAt: 1, images: [{ hash: cover }] }, { updatedBy: ana.user.id });
  return { ana, space, cover };
}

const cutouts = (space: string, id = RID) => (srv.services.records.values(space, "recipe", id)?.cutouts ?? []) as any[];

describe("capabilities and preferences", () => {
  test("cutout capabilities with prices and the monthly quota", async () => {
    const { ana } = await setup({ AI_IMAGE_MONTHLY_LIMIT: "7", AI_IMAGE_BATCH_PRICE_USD: "" });
    const caps = (await srv.req("GET", "/v1/me/capabilities", { token: ana.token })).body;
    expect(caps.cutout).toMatchObject({ ai: true, reason: null, priceUsd: 0.067, batchPriceUsd: null, quota: { limit: 7, used: 0, remaining: 7 } });
    const d = new Date(caps.cutout.quota.resetAt);
    expect([d.getUTCDate(), d.getUTCHours()]).toEqual([1, 0]);
  });

  test("not configured without an image model", async () => {
    srv = makeServer({ PANKO_OPEN_SIGNUP: "true", AI_PROVIDER: "none" }, modules);
    const ana = await srv.register("ana@panko.test");
    expect(ana.capabilities.cutout).toMatchObject({ ai: false, reason: "not_configured" });
    const r = await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: ana.user.personalSpaceId, recipeId: RID, source: "a".repeat(64) } });
    expect([r.status, r.body.error.code]).toEqual([403, "ai_not_allowed"]);
  });

  test("card style and cutout method are account settings", async () => {
    const { ana } = await setup();
    expect(ana.user).toMatchObject({ cardPhotos: "full", cutoutMethod: "device" });
    const r = await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cardPhotos: "cutout", cutoutMethod: "device+ai" } });
    expect(r.body).toMatchObject({ cardPhotos: "cutout", cutoutMethod: "device+ai" });
    expect((await srv.req("GET", "/v1/me", { token: ana.token })).body.user.cutoutMethod).toBe("device+ai");
    expect((await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cutoutMethod: "magic" } })).status).toBe(400);
  });

  test("the card design is an account setting, stored as sent", async () => {
    const { ana } = await setup();
    expect(ana.user.cardDesign).toBeNull();
    const design = { preset: "custom", design: { kind: "designed", size: 88, cardStyle: "key" } };
    expect((await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cardDesign: design } })).body.cardDesign).toEqual(design);
    expect((await srv.req("GET", "/v1/me", { token: ana.token })).body.user.cardDesign).toEqual(design);
    // other settings leave it alone
    expect((await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cardPhotos: "cutout" } })).body.cardDesign).toEqual(design);
    expect((await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cardDesign: { design: {} } } })).status).toBe(400);
    expect((await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cardDesign: { preset: "x", design: { pad: "x".repeat(9000) } } } })).status).toBe(400);
  });

  test("cutoutMethodAt moves only when the method changes", async () => {
    const { ana } = await setup();
    expect(ana.user.cutoutMethodAt).toBe(0);
    const before = Date.now();
    const at = (await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cutoutMethod: "ai" } })).body.cutoutMethodAt;
    expect(at).toBeGreaterThanOrEqual(before);
    expect((await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cutoutMethod: "ai", cardPhotos: "cutout" } })).body.cutoutMethodAt).toBe(at);
  });
});

describe("one by one", () => {
  test("writes pending → raw with a grey JPEG blob of the space and counts the image", async () => {
    const { ana, space, cover } = await setup();
    const r = await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: space, recipeId: RID, source: cover } });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("raw");
    expect(cutouts(space)).toEqual([{ source: cover, method: "ai", status: "raw", hash: null, raw: r.body.raw, tint: null, at: expect.any(Number) }]);
    expect(srv.services.blobs.isLinked(space, r.body.raw)).toBe(true);
    const img = sharp(new Uint8Array(await srv.services.blobs.file(r.body.raw).arrayBuffer()));
    expect(await img.metadata()).toMatchObject({ format: "jpeg", width: 1024, height: 1024 });
    const { data } = await img.raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]].every((v) => Math.abs(v! - 230) < 4)).toBe(true);
    expect((await srv.req("GET", "/v1/me/capabilities", { token: ana.token })).body.cutout.quota.used).toBe(1);
    // the GC keeps the AI image while the record references it
    srv.services.gcBlobs(Date.now() + 48 * 3_600_000);
    expect(srv.services.blobs.isLinked(space, r.body.raw)).toBe(true);
  });

  test("only the current cover; monthly limit", async () => {
    const { ana, space, cover } = await setup({ AI_IMAGE_MONTHLY_LIMIT: "1" });
    const bad = await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: space, recipeId: RID, source: "b".repeat(64) } });
    expect(bad.status).toBe(409);
    expect((await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: space, recipeId: RID, source: cover } })).status).toBe(200);
    const over = await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: space, recipeId: RID2, source: cover } });
    expect([over.status, over.body.error.code, over.body.error.details.kind]).toEqual([429, "quota_exceeded", "ai_image"]);
  });

  test("viewers can't request", async () => {
    const { ana, space, cover } = await setup();
    const luis = await srv.register("luis@panko.test");
    srv.services.db.query("INSERT INTO memberships (space_id, user_id, role, joined_at) VALUES (?1, ?2, 'viewer', 1)").run(space, luis.user.id);
    srv.services.db.query("UPDATE users SET ai_access = 'allow' WHERE id = ?1").run(luis.user.id);
    expect((await srv.req("POST", "/v1/cutouts", { token: luis.token, body: { spaceId: space, recipeId: RID, source: cover } })).status).toBe(403);
    expect(ana).toBeTruthy();
  });
});

describe("batch", () => {
  test("marks pending, then applies the results on the next poll", async () => {
    const { ana, space, cover } = await setup();
    const r = await srv.req("POST", "/v1/cutouts/batch", {
      token: ana.token,
      body: { items: [{ spaceId: space, recipeId: RID, source: cover }, { spaceId: space, recipeId: RID2, source: cover }, { spaceId: space, recipeId: RID2, source: cover }] },
    });
    expect(r.body).toMatchObject({ accepted: 2, skipped: 1 });
    expect(cutouts(space)[0]).toMatchObject({ method: "ai", status: "pending" });
    // pending items aren't sent again
    expect((await srv.req("POST", "/v1/cutouts/batch", { token: ana.token, body: { items: [{ spaceId: space, recipeId: RID, source: cover }] } })).body).toMatchObject({ accepted: 0, skipped: 1 });
    srv.services.db.query("UPDATE cutout_batches SET next_poll_at = 0").run();
    await svc.tick();
    expect(cutouts(space)[0]).toMatchObject({ status: "raw", raw: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(cutouts(space, RID2)[0]).toMatchObject({ status: "raw" });
    expect(srv.services.db.query<{ status: string }, []>("SELECT status FROM cutout_batches").all().map((b) => b.status)).toEqual(["done"]);
    expect((await srv.req("GET", "/v1/me/capabilities", { token: ana.token })).body.cutout.quota.used).toBe(2);
  });
});

describe("Gemini", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64").toString("base64");
  test("generateContent with an image response", async () => {
    const calls: { url: string; body: any }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png } }] } }] });
    }) as unknown as typeof fetch;
    const m = new GeminiImageModel("k", "gemini-3.1-flash-image", fetchImpl);
    const out = await m.generate({ bytes: new Uint8Array([1, 2]), mime: "image/jpeg" });
    expect(out.mime).toBe("image/png");
    expect(calls[0]!.url).toContain("models/gemini-3.1-flash-image:generateContent");
    expect(calls[0]!.body.generationConfig.responseModalities).toEqual(["IMAGE"]);
    expect(calls[0]!.body.generationConfig.imageConfig).toEqual({ aspectRatio: "1:1" });
    expect(calls[0]!.body.contents[0].parts[1].text).toContain("#E6E6E6");
  });

  test("batch submit and poll", async () => {
    let polls = 0;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.endsWith(":batchGenerateContent")) {
        const b = JSON.parse(String(init!.body));
        expect(b.batch.inputConfig.requests.requests.map((r: any) => r.metadata.key)).toEqual(["k1", "k2"]);
        return Response.json({ name: "batches/abc", metadata: { state: "BATCH_STATE_PENDING" } });
      }
      polls++;
      if (polls === 1) return Response.json({ name: "batches/abc", metadata: { state: "BATCH_STATE_RUNNING" } });
      return Response.json({
        name: "batches/abc",
        done: true,
        metadata: { state: "BATCH_STATE_SUCCEEDED" },
        response: { inlinedResponses: { inlinedResponses: [{ metadata: { key: "k2" }, error: { message: "blocked" } }, { metadata: { key: "k1" }, response: { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png } }] } }] } }] } },
      });
    }) as unknown as typeof fetch;
    const m = new GeminiImageModel("k", "img", fetchImpl);
    const items = [{ key: "k1", src: { bytes: new Uint8Array([1]), mime: "image/jpeg" } }, { key: "k2", src: { bytes: new Uint8Array([2]), mime: "image/jpeg" } }];
    expect(await m.submitBatch(items)).toBe("batches/abc");
    expect(await m.pollBatch("batches/abc", items)).toBeNull();
    const res = (await m.pollBatch("batches/abc", items))!;
    expect((res.get("k1") as any).mime).toBe("image/png");
    expect(res.get("k2")).toEqual({ error: "blocked" });
  });
});
