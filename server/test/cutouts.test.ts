/** AI cutouts (AR §4.6): capabilities, account preferences, one-by-one and batch requests, Gemini parsing, GC. */
import { afterEach, describe, expect, test } from "bun:test";
import sharp from "sharp";
import { CUTOUT_PROMPT_TRANSPARENT, CutoutService, GeminiImageModel, OpenAIImageModel, cutoutModule, finishAiImage } from "../src/cutouts";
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
  test("finishes on the server: a transparent PNG of the dish, ready, and counts the image", async () => {
    const { ana, space, cover } = await setup();
    const r = await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: space, recipeId: RID, source: cover } });
    expect(r.status).toBe(200);
    const { hash, tint } = r.body as { hash: string; tint: string };
    expect([r.body.status, r.body.raw, /^[0-9a-f]{64}$/.test(hash), /^#[0-9a-f]{6}$/.test(tint)]).toEqual(["ready", null, true, true]);
    expect(cutouts(space)).toEqual([{ source: cover, method: "ai", status: "ready", hash, raw: null, tint, at: expect.any(Number) }]);
    expect(srv.services.blobs.isLinked(space, hash)).toBe(true);
    const img = sharp(new Uint8Array(await srv.services.blobs.file(hash).arrayBuffer()));
    const meta = await img.metadata();
    expect(meta).toMatchObject({ format: "png", channels: 4 });
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(768);
    // the grey around the round dish is gone: the corner is transparent, the centre opaque
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
    expect(data[(Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4 + 3]).toBe(255);
    expect((await srv.req("GET", "/v1/me/capabilities", { token: ana.token })).body.cutout.quota.used).toBe(1);
    // the GC keeps the cutout while the record references it
    srv.services.gcBlobs(Date.now() + 48 * 3_600_000);
    expect(srv.services.blobs.isLinked(space, hash)).toBe(true);
  });

  test("an AI image whose dish touches the frame is kept", async () => {
    const full = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#e6e6e6" } })
      .composite([{ input: await sharp({ create: { width: 256, height: 160, channels: 3, background: "#c05020" } }).png().toBuffer(), top: 48, left: 0 }])
      .png()
      .toBuffer();
    const done = await finishAiImage({ bytes: new Uint8Array(full), mime: "image/png" });
    expect(done?.tint).toBe("#c05020");
    // nothing but background: no dish left
    const empty = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#e6e6e6" } }).png().toBuffer();
    expect(await finishAiImage({ bytes: new Uint8Array(empty), mime: "image/png" })).toBeNull();
  });

  test("an image that comes transparent keeps its alpha (no flood fill)", async () => {
    // a grey dish on a transparent background: the flood fill would have eaten it
    const dish = await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 230, g: 230, b: 230, alpha: 1 } } }).png().toBuffer(), top: 32, left: 32 }])
      .png()
      .toBuffer();
    const done = await finishAiImage({ bytes: new Uint8Array(dish), mime: "image/png" });
    expect(done?.tint).toBe("#e6e6e6");
  });

  test("raw entries left by older versions are finished in the background", async () => {
    const { space, cover } = await setup();
    const raw = new Uint8Array(await sharp({ create: { width: 128, height: 128, channels: 3, background: "#e6e6e6" } })
      .composite([{ input: await sharp({ create: { width: 64, height: 64, channels: 3, background: "#2050c0" } }).png().toBuffer(), top: 32, left: 32 }])
      .jpeg()
      .toBuffer());
    const rawHash = sha256(raw);
    await srv.services.blobs.put(rawHash, raw, "image/jpeg");
    srv.services.blobs.link(space, rawHash);
    srv.services.records.write(space, "recipe", RID, { cutouts: [{ source: cover, method: "ai", status: "raw", hash: null, raw: rawHash, tint: null, at: 1 }] }, { updatedBy: null });
    expect(await svc.finishBacklog()).toBe(1);
    expect(cutouts(space)[0]).toMatchObject({ status: "ready", raw: null, hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await svc.finishBacklog()).toBe(0);
  });

  test("the image model is the server's (AI_IMAGE_PROVIDER), with its prices", async () => {
    const { ana } = await setup({ AI_IMAGE_PROVIDER: "openai", OPENAI_IMAGE_PRICE_USD: "0.05" });
    // without OpenAI's Batch API a batch costs what single images cost
    expect((await srv.req("GET", "/v1/me/capabilities", { token: ana.token })).body.cutout).toMatchObject({ ai: true, priceUsd: 0.05, batchPriceUsd: 0.05 });
    expect((await srv.req("PATCH", "/v1/me", { token: ana.token, body: { cutoutModel: "openai" } })).status).toBe(400);
  });

  test("not configured when the chosen provider has no key", async () => {
    srv = makeServer({ PANKO_OPEN_SIGNUP: "true", AI_PROVIDER: "gemini", GEMINI_API_KEY: "g", AI_IMAGE_PROVIDER: "openai", AI_ACCESS_DEFAULT: "allow" }, modules);
    const ana = await srv.register("ana@panko.test");
    expect(ana.capabilities.cutout).toMatchObject({ ai: false, reason: "not_configured" });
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
    expect(cutouts(space)[0]).toMatchObject({ status: "ready", hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(cutouts(space, RID2)[0]).toMatchObject({ status: "ready" });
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

describe("OpenAI", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64").toString("base64");
  const src = { bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg" };

  test("an edit asks for a transparent PNG, with the prompt that describes no backdrop", async () => {
    const calls: { url: string; body: any; auth: string | null }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") });
      return Response.json({ data: [{ b64_json: png }] });
    }) as unknown as typeof fetch;
    const img = await new OpenAIImageModel("sk", "gpt-image-x", "medium", false, fetchImpl).generate(src);
    expect(img.mime).toBe("image/png");
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/images/edits");
    expect(calls[0]!.auth).toBe("Bearer sk");
    expect(calls[0]!.body).toMatchObject({ model: "gpt-image-x", background: "transparent", output_format: "png", size: "1024x1024", quality: "medium", images: [{ image_url: "data:image/jpeg;base64,AQID" }] });
    expect(calls[0]!.body.prompt).toBe(CUTOUT_PROMPT_TRANSPARENT);
    expect(CUTOUT_PROMPT_TRANSPARENT).not.toContain("#E6E6E6");
  });

  test("without the Batch API a batch runs here, one request each", async () => {
    let n = 0;
    const fetchImpl = (async () => (++n === 2 ? Response.json({ error: { message: "moderation" } }, { status: 400 }) : Response.json({ data: [{ b64_json: png }] }))) as unknown as typeof fetch;
    const m = new OpenAIImageModel("sk", "m", "low", false, fetchImpl);
    const items = [{ key: "a", src }, { key: "b", src }, { key: "c", src }];
    const name = await m.submitBatch(items);
    expect(name).toStartWith("queue:");
    let res = await m.pollBatch(name, items);
    for (let i = 0; !res && i < 50; i++) await Bun.sleep(5), (res = await m.pollBatch(name, items));
    expect([...res!.values()].filter((v) => "error" in v)).toEqual([{ error: "OpenAI 400: moderation" }]);
    expect(res!.size).toBe(3);
    // gone after a restart: the batch fails as a whole
    expect(() => new OpenAIImageModel("sk", "m", "low", false, fetchImpl).pollBatch(name, items)).toThrow();
  });

  test("Batch API: uploads a JSONL file, creates the batch and reads the output and error files", async () => {
    const seen: string[] = [];
    let jsonl = "";
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      seen.push(`${init.method ?? "GET"} ${url.replace("https://api.openai.com/v1/", "")}`);
      if (url.endsWith("/files")) {
        jsonl = await ((init.body as FormData).get("file") as Blob).text();
        return Response.json({ id: "file-in" });
      }
      if (url.endsWith("/batches")) return Response.json({ id: "batch_1" });
      if (url.endsWith("/batches/batch_1")) return Response.json(seen.filter((s) => s.endsWith("batches/batch_1")).length === 1 ? { status: "in_progress" } : { status: "completed", output_file_id: "file-out", error_file_id: "file-err" });
      if (url.endsWith("/files/file-out/content")) return new Response(JSON.stringify({ custom_id: "a", response: { status_code: 200, body: { data: [{ b64_json: png }] } } }) + "\n");
      if (url.endsWith("/files/file-err/content")) return new Response(JSON.stringify({ custom_id: "b", response: { status_code: 400, body: { error: { message: "bad image" } } } }) + "\n");
      return new Response("?", { status: 404 });
    }) as unknown as typeof fetch;
    const m = new OpenAIImageModel("sk", "m", "low", true, fetchImpl);
    const items = [{ key: "a", src }, { key: "b", src }, { key: "c", src }];
    expect(await m.submitBatch(items)).toBe("openai:batch_1");
    expect(jsonl.split("\n").map((l) => JSON.parse(l)).map((l) => [l.custom_id, l.url, l.body.background])).toEqual([
      ["a", "/v1/images/edits", "transparent"],
      ["b", "/v1/images/edits", "transparent"],
      ["c", "/v1/images/edits", "transparent"],
    ]);
    expect(await m.pollBatch("openai:batch_1", items)).toBeNull();
    const res = (await m.pollBatch("openai:batch_1", items))!;
    expect((res.get("a") as any).mime).toBe("image/png");
    expect(res.get("b")).toEqual({ error: "bad image" });
    expect(res.get("c")).toEqual({ error: "missing from the batch output" });
  });
});
