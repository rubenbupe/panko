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
  test("an opaque result (dish on grey) is stored raw for a client to cut out, and counts the image", async () => {
    const { ana, space, cover } = await setup();
    const r = await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: space, recipeId: RID, source: cover } });
    expect(r.status).toBe(200);
    const raw = r.body.raw as string;
    expect([r.body.status, /^[0-9a-f]{64}$/.test(raw), r.body.hash]).toEqual(["raw", true, null]);
    expect(cutouts(space)).toEqual([{ source: cover, method: "ai", status: "raw", hash: null, raw, tint: null, at: expect.any(Number) }]);
    expect(srv.services.blobs.isLinked(space, raw)).toBe(true);
    const img = sharp(new Uint8Array(await srv.services.blobs.file(raw).arrayBuffer()));
    expect(await img.metadata()).toMatchObject({ format: "jpeg", width: 1024, height: 1024 });
    expect((await srv.req("GET", "/v1/me/capabilities", { token: ana.token })).body.cutout.quota.used).toBe(1);
    // the GC keeps the AI image while the record references it
    srv.services.gcBlobs(Date.now() + 48 * 3_600_000);
    expect(srv.services.blobs.isLinked(space, raw)).toBe(true);
  });

  test("a transparent result (OpenAI's PNG) is cropped on the server: ready", async () => {
    const dish = new Uint8Array(await sharp({ create: { width: 256, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 200, g: 80, b: 40, alpha: 1 } } }).png().toBuffer(), top: 64, left: 64 }])
      .png()
      .toBuffer());
    srv = makeServer({ PANKO_OPEN_SIGNUP: "true", AI_PROVIDER: "fake", AI_ACCESS_DEFAULT: "allow" }, {
      modules: (s: any) => [cutoutModule((svc = new CutoutService(s, { generate: async () => ({ bytes: dish, mime: "image/png" }), submitBatch: async () => "x", pollBatch: async () => null })))],
    });
    const ana = await srv.register("ana@panko.test");
    const space = ana.user.personalSpaceId;
    const bytes = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c05020" } }).jpeg().toBuffer());
    const cover = sha256(bytes);
    await srv.services.blobs.put(cover, bytes, "image/jpeg");
    srv.services.blobs.link(space, cover);
    srv.services.records.write(space, "recipe", RID, { title: "Ramen", createdAt: 1, images: [{ hash: cover }] }, { updatedBy: ana.user.id });
    const r = await srv.req("POST", "/v1/cutouts", { token: ana.token, body: { spaceId: space, recipeId: RID, source: cover } });
    const { hash, tint } = r.body as { hash: string; tint: string };
    expect([r.body.status, r.body.raw, tint]).toEqual(["ready", null, "#c85028"]);
    expect(cutouts(space)).toEqual([{ source: cover, method: "ai", status: "ready", hash, raw: null, tint, at: expect.any(Number) }]);
    const meta = await sharp(new Uint8Array(await srv.services.blobs.file(hash).arrayBuffer())).metadata();
    expect(meta).toMatchObject({ format: "png", channels: 4 });
  });

  test("finishing: a transparent dish touching the frame is kept; an opaque image is left to the client", async () => {
    const edge = await sharp({ create: { width: 256, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 256, height: 120, channels: 4, background: { r: 192, g: 80, b: 32, alpha: 1 } } }).png().toBuffer(), top: 68, left: 0 }])
      .png()
      .toBuffer();
    const done = await finishAiImage({ bytes: new Uint8Array(edge), mime: "image/png" });
    expect(done !== null && done !== "opaque" && done.tint).toBe("#c05020");
    const grey = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#e6e6e6" } }).png().toBuffer();
    expect(await finishAiImage({ bytes: new Uint8Array(grey), mime: "image/png" })).toBe("opaque");
    const empty = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    expect(await finishAiImage({ bytes: new Uint8Array(empty), mime: "image/png" })).toBeNull();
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

describe("provider errors", () => {
  test("a batch the provider refuses is a 502 with a clear message, and nothing is counted or marked", async () => {
    srv = makeServer({ PANKO_OPEN_SIGNUP: "true", AI_PROVIDER: "fake", AI_ACCESS_DEFAULT: "allow", AI_IMAGE_FAKE_DELAY_MS: "0" }, {
      modules: (s: any) => [
        cutoutModule(
          (svc = new CutoutService(s, {
            generate: async () => { throw new Error("402"); },
            submitBatch: async () => { throw new Error("Gemini 402: credits are depleted"); },
            pollBatch: async () => null,
          })),
        ),
      ],
    });
    const ana = await srv.register("ana@panko.test");
    const space = ana.user.personalSpaceId;
    const bytes = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c05020" } }).jpeg().toBuffer());
    const cover = sha256(bytes);
    await srv.services.blobs.put(cover, bytes, "image/jpeg");
    srv.services.blobs.link(space, cover);
    srv.services.records.write(space, "recipe", RID, { title: "Shakshuka", createdAt: 1, images: [{ hash: cover }] }, { updatedBy: ana.user.id });
    const r = await srv.req("POST", "/v1/cutouts/batch", { token: ana.token, body: { items: [{ spaceId: space, recipeId: RID, source: cover }] } });
    expect([r.status, r.body.error.code]).toEqual([502, "ai_provider_error"]);
    expect(r.body.error.message).not.toContain("402");
    expect((srv.services.records.values(space, "recipe", RID)?.cutouts ?? []) as unknown[]).toEqual([]);
    expect((await srv.req("GET", "/v1/me/capabilities", { token: ana.token })).body.cutout.quota.used).toBe(0);
  });
});

describe("batch candidates", () => {
  test("a cover that already has a cutout (from the device) is skipped; one the AI failed on is sent again", async () => {
    const { ana, space, cover } = await setup();
    const dev = { source: cover, method: "device", status: "ready", hash: "1".repeat(64), raw: null, tint: "#806040", at: 5 };
    srv.services.records.write(space, "recipe", RID, { cutouts: [dev] }, { updatedBy: null });
    srv.services.records.write(space, "recipe", RID2, { cutouts: [{ source: cover, method: "ai", status: "failed", hash: null, raw: null, tint: null, at: 5 }] }, { updatedBy: null });
    const r = await srv.req("POST", "/v1/cutouts/batch", { token: ana.token, body: { items: [RID, RID2].map((recipeId) => ({ spaceId: space, recipeId, source: cover })) } });
    expect(r.body).toMatchObject({ accepted: 1, skipped: 1 });
    expect(cutouts(space)).toEqual([dev]);
    expect(cutouts(space, RID2)[0]).toMatchObject({ method: "ai", status: "pending" });
  });
});


describe("cutouts merge across writers", () => {
  const entry = (cover: string, method: "device" | "ai", status: string, at: number, hash: string | null = null) => ({ source: cover, method, status, hash, raw: null, tint: hash ? "#884422" : null, at });
  const push = (ana: Session, space: string, value: unknown, t: string) =>
    srv.req("POST", `/v1/spaces/${space}/sync`, { token: ana.token, body: { cursor: 0, epoch: null, changes: [{ type: "recipe", id: RID, fields: { cutouts: { v: value, t } } }] } });

  test("a device that was behind can't drop an AI result written meanwhile, and keeps its own entry", async () => {
    const { ana, space, cover } = await setup();
    const ai = entry(cover, "ai", "ready", 2_000, "b".repeat(64));
    srv.services.records.write(space, "recipe", RID, { cutouts: [ai] }, { updatedBy: null });
    // The offline phone only knew its own rejected device cutout, and writes later (newer clock).
    const device = entry(cover, "device", "rejected", 1_000);
    const t = `${String(Date.now() + 1000).padStart(13, "0")}-0000-00000000000000aa`;
    const r = await push(ana, space, [device], t);
    expect(r.body.accepted).toBe(1);
    const stored = cutouts(space);
    expect(stored.map((c) => `${c.method}:${c.status}`).sort()).toEqual(["ai:ready", "device:rejected"]);
    // The pushing device gets the merged list back with a newer clock, so it takes it.
    const back = r.body.changes.find((c: any) => c.id === RID);
    expect(back.fields.cutouts.v.length).toBe(2);
    expect(back.fields.cutouts.t > t).toBe(true);
  });

  test("an older push still adds the device's entry; a newer discard still turns the cutout off", async () => {
    const { ana, space, cover } = await setup();
    srv.services.records.write(space, "recipe", RID, { cutouts: [entry(cover, "ai", "ready", 2_000, "b".repeat(64))] }, { updatedBy: null });
    const old = `${String(1).padStart(13, "0")}-0000-00000000000000aa`;
    await push(ana, space, [entry(cover, "device", "ready", 1_500, "c".repeat(64))], old);
    expect(cutouts(space).map((c) => `${c.method}:${c.status}`).sort()).toEqual(["ai:ready", "device:ready"]);
    const later = `${String(Date.now() + 2000).padStart(13, "0")}-0000-00000000000000aa`;
    await push(ana, space, [entry(cover, "device", "discarded", 3_000)], later);
    expect(cutouts(space).map((c) => `${c.method}:${c.status}`)).toEqual(["device:discarded"]);
  });
});
