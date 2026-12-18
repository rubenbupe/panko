/** Import (A5) without keys: fake provider, fake fetch, local-mode uploads, SSRF. */
import { afterEach, describe, expect, test } from "bun:test";
import type { ImportService } from "../src/import/pipeline";
import { FakeExtractor, GeminiExtractor, GeminiTranscriber, SourceUnavailable, createExtractor, createTranscriber, createYoutubeReader, type RecipeExtractor } from "../src/import/providers";
import { createImportService, importModule } from "../src/import/routes";
import { loadConfig } from "../src/config";
import { groupImageUrls, imageDedupKey, imageSize } from "../src/import/images";
import { checkUrl, isBlockedIp, safeFetch } from "../src/import/safe-fetch";
import { makeServer, pngBytes, sha256, storedHash, type Session, type TestServer } from "./helpers";

const RECIPE_HTML = `<!doctype html><html><head><title>Bizcocho de yogur</title>
<meta property="og:image" content="https://recetas.example/foto.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Bizcocho de yogur",
"recipeIngredient":["1 yogur natural","3 huevos","250 g de harina","1 cup sugar"],
"recipeInstructions":[{"@type":"HowToStep","text":"Precalienta el horno a 180 °C."},{"@type":"HowToStep","text":"Mezcla todo y hornea 35 minutos."}],
"recipeYield":"8"}</script></head><body><p>Hola</p></body></html>`;

const PLAIN_HTML = `<!doctype html><html><head><title>Lentejas de la abuela</title></head><body><article>
<h1>Lentejas de la abuela</h1><h2>Ingredientes</h2><ul><li>300 g de lentejas</li><li>1 cebolla</li><li>2 zanahorias</li></ul>
<h2>Preparación</h2><ol><li>Pica la cebolla y las zanahorias muy finas.</li><li>Cuece todo junto durante 40 minutos a fuego lento.</li></ol>
</article></body></html>`;

const TEXT = `Tortilla de patatas

Ingredientes
4 patatas
5 huevos
1 cebolla

Preparación
Pela y corta las patatas en láminas finas.
Fríe las patatas con la cebolla a fuego medio.
Bate los huevos, mezcla y cuaja la tortilla por los dos lados.`;

const PAGES: Record<string, { type: string; body: string | Uint8Array; status?: number; location?: string }> = {
  "https://recetas.example/bizcocho": { type: "text/html; charset=utf-8", body: RECIPE_HTML },
  "https://recetas.example/lentejas": { type: "text/html", body: PLAIN_HTML },
  "https://recetas.example/foto.png": { type: "image/png", body: pngBytes(7) },
  "https://recetas.example/redir": { type: "text/html", body: "", status: 302, location: "http://interno.example/secreto" },
  "https://recetas.example/nada": { type: "text/html", body: "<html><head><title>Hola</title></head><body>[[fake:not-a-recipe]]</body></html>" },
};

let fetched: string[] = [];
const fakeFetch = (async (url: string | URL | Request) => {
  const u = String(url);
  fetched.push(u);
  const p = PAGES[u];
  if (!p) return new Response("no", { status: 404 });
  if (p.location) return new Response(null, { status: p.status ?? 302, headers: { Location: p.location } });
  return new Response(p.body as BodyInit, { status: 200, headers: { "Content-Type": p.type } });
}) as typeof fetch;
const fakeResolve = async (host: string) => (host === "interno.example" ? ["10.0.0.5"] : ["93.184.216.34"]);

let srv: TestServer;
let imp: ImportService;
afterEach(() => srv?.close());

async function setup(env: Record<string, string> = {}, youtubeReader: RecipeExtractor | null | "auto" = null): Promise<{ admin: Session; space: string }> {
  fetched = [];
  srv = makeServer(
    { AI_PROVIDER: "fake", ...env },
    {
      modules: (s) => {
        imp = createImportService(s, { fetchImpl: fakeFetch, resolve: fakeResolve, timeoutMs: 5_000, ...(youtubeReader === "auto" ? {} : { youtubeReader }) });
        return [importModule(imp)];
      },
    },
  );
  const admin = await srv.register("admin@panko.test", { locale: "es-ES" });
  return { admin, space: admin.user.personalSpaceId ?? admin.spaces[0].id };
}

async function runImport(token: string, body: Record<string, unknown>) {
  const r = await srv.req("POST", "/v1/imports", { token, body });
  if (r.status !== 202) return r;
  await imp.idle();
  return srv.req("GET", `/v1/imports/${r.body.id}`, { token });
}

async function upload(token: string, kind: string, contentType: string, bytes: Uint8Array): Promise<string> {
  const c = await srv.req("POST", "/v1/uploads", { token, body: { kind, contentType, size: bytes.length } });
  expect(c.status).toBe(201);
  const path = new URL(c.body.putUrl).pathname + new URL(c.body.putUrl).search;
  const put = await srv.req("PUT", path, { raw: bytes, headers: c.body.headers });
  expect(put.status).toBe(200);
  const done = await srv.req("POST", `/v1/uploads/${c.body.uploadId}/complete`, { token });
  expect(done.body.status).toBe("ready");
  return c.body.uploadId;
}

describe("SSRF guard", () => {
  test("blocks private, local and reserved IPs (v4 and v6)", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "ff02::1", "::127.0.0.1", "no-es-ip"]) {
      expect(isBlockedIp(ip)).toBe(true);
    }
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:2800:220:1:248:1893:25c8:1946", "::ffff:8.8.8.8"]) expect(isBlockedIp(ip)).toBe(false);
  });

  test("validates scheme, credentials, port and resolution", async () => {
    await expect(checkUrl("file:///etc/passwd")).rejects.toMatchObject({ code: "blocked_url" });
    await expect(checkUrl("https://u:p@recetas.example/")).rejects.toMatchObject({ code: "blocked_url" });
    await expect(checkUrl("https://recetas.example:8443/")).rejects.toMatchObject({ code: "blocked_url" });
    await expect(checkUrl("http://169.254.169.254/latest")).rejects.toMatchObject({ code: "blocked_url" });
    await expect(checkUrl("https://interno.example/", { resolve: fakeResolve })).rejects.toMatchObject({ code: "blocked_url" });
    expect((await checkUrl("https://recetas.example/x", { resolve: fakeResolve })).href).toBe("https://recetas.example/x");
  });

  test("each redirect is validated and the size is capped", async () => {
    await expect(safeFetch("https://recetas.example/redir", { maxBytes: 1e6, timeoutMs: 2000, fetchImpl: fakeFetch, resolve: fakeResolve })).rejects.toMatchObject({ code: "blocked_url" });
    await expect(safeFetch("https://recetas.example/bizcocho", { maxBytes: 100, timeoutMs: 2000, fetchImpl: fakeFetch, resolve: fakeResolve })).rejects.toMatchObject({ code: "too_large" });
    await expect(safeFetch("https://recetas.example/foto.png", { maxBytes: 1e6, timeoutMs: 2000, accept: ["text/html"], fetchImpl: fakeFetch, resolve: fakeResolve })).rejects.toMatchObject({ code: "unsupported_media" });
  });
});

describe("uploads (local mode)", () => {
  test("create, signed PUT, complete; type, size and signature", async () => {
    const { admin } = await setup();
    const t = admin.token;
    expect((await srv.req("POST", "/v1/uploads", { token: t, body: { kind: "image", contentType: "application/pdf", size: 10 } })).status).toBe(415);
    expect((await srv.req("POST", "/v1/uploads", { token: t, body: { kind: "frames", contentType: "image/png", size: 3 * 1024 * 1024 } })).status).toBe(413);
    const bytes = pngBytes(1);
    const c = await srv.req("POST", "/v1/uploads", { token: t, body: { kind: "image", contentType: "image/png", size: bytes.length } });
    expect(c.status).toBe(201);
    expect(c.body.putUrl).toContain(`/v1/uploads/${c.body.uploadId}/data?exp=`);
    const u = new URL(c.body.putUrl);
    // Tampered signature → 403; different Content-Type → 400; complete without uploading → 400.
    expect((await srv.req("PUT", `${u.pathname}?exp=${u.searchParams.get("exp")}&sig=00`, { raw: bytes, headers: { "Content-Type": "image/png" } })).status).toBe(403);
    expect((await srv.req("PUT", u.pathname + u.search, { raw: bytes, headers: { "Content-Type": "image/jpeg" } })).status).toBe(400);
    expect((await srv.req("PUT", u.pathname + u.search, { raw: bytes, headers: { "Content-Type": "image/png" } })).status).toBe(200);
    const done = await srv.req("POST", `/v1/uploads/${c.body.uploadId}/complete`, { token: t });
    expect(done.body).toMatchObject({ kind: "image", contentType: "image/png", size: bytes.length, status: "ready" });
    // Another user cannot complete or use it.
    const ana = await srv.register("ana@panko.test", { inviteToken: undefined }).catch(() => null);
    if (ana) expect((await srv.req("POST", `/v1/uploads/${c.body.uploadId}/complete`, { token: ana.token })).status).toBe(404);
    // Declared larger than uploaded → 400 and it is deleted.
    const c2 = await srv.req("POST", "/v1/uploads", { token: t, body: { kind: "image", contentType: "image/png", size: bytes.length + 10 } });
    const u2 = new URL(c2.body.putUrl);
    await srv.req("PUT", u2.pathname + u2.search, { raw: bytes, headers: { "Content-Type": "image/png" } });
    expect((await srv.req("POST", `/v1/uploads/${c2.body.uploadId}/complete`, { token: t })).status).toBe(400);
  });

  test("daily byte quota", async () => {
    const { admin } = await setup({ UPLOAD_DAILY_BYTES: "1000" });
    expect((await srv.req("POST", "/v1/uploads", { token: admin.token, body: { kind: "image", contentType: "image/png", size: 800 } })).status).toBe(201);
    const r = await srv.req("POST", "/v1/uploads", { token: admin.token, body: { kind: "image", contentType: "image/png", size: 800 } });
    expect(r.status).toBe(429);
    expect(r.body.error.details.kind).toBe("upload_bytes");
  });
});

describe("imports", () => {
  test("URL with JSON-LD: no AI, image to blob, converted units, cache by locale+units", async () => {
    const { admin, space } = await setup();
    const job = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/bizcocho" } });
    expect(job.body.status).toBe("done");
    expect(job.body.result.method).toBe("json-ld");
    expect(job.body.units).toBe("metric");
    const recipe = job.body.result.recipe;
    expect(recipe.title).toBe("Bizcocho de yogur");
    expect(recipe.source).toMatchObject({ kind: "web", url: "https://recetas.example/bizcocho" });
    const sugar = JSON.stringify(recipe.ingredients);
    expect(sugar).not.toMatch(/\bcup\b/);
    expect(sugar).toMatch(/240 ml|ml/);
    expect(recipe.images[0].hash).toBe(await storedHash(pngBytes(7)));
    expect(srv.services.blobs.isLinked(space, recipe.images[0].hash)).toBe(true);
    expect(job.body.source.title).toBe("Bizcocho de yogur");
    expect((imp.extractor as FakeExtractor).calls.length).toBe(0);

    // Same URL and same locale → cache; another measurement system → no.
    fetched = [];
    const again = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/bizcocho" } });
    expect(again.body.cached).toBe(true);
    expect(fetched.length).toBe(0);
    const imperial = await runImport(admin.token, { spaceId: space, locale: "es-ES", units: "imperial", input: { kind: "url", url: "https://recetas.example/bizcocho" } });
    expect(imperial.body.cached).toBe(false);
    expect(imperial.body.units).toBe("imperial");
    expect(JSON.stringify(imperial.body.result.recipe.steps)).toMatch(/°F/);
  });

  test("URL without structured data: AI fallback (quota) or ai_not_allowed / not_a_recipe", async () => {
    const { admin, space } = await setup();
    const job = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/lentejas" } });
    expect(job.body.status).toBe("done");
    expect(job.body.result.method).toBe("ai-cheap");
    expect(job.body.result.recipe.ingredients[0].items.length).toBe(3);
    expect(srv.services.usage.used(admin.user.id, "ai")).toBe(1);
    const usage = srv.services.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM ai_usage").get()!.n;
    expect(usage).toBe(1);

    const noAi = await runImport(admin.token, { spaceId: space, locale: "es-ES", options: { ai: false, force: true }, input: { kind: "url", url: "https://recetas.example/lentejas" } });
    expect(noAi.body.status).toBe("failed");
    expect(noAi.body.error.code).toBe("not_a_recipe");

    const nada = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/nada" } });
    expect(nada.body.error.code).toBe("not_a_recipe");

    // User without AI: the job is created but fails with ai_not_allowed.
    const inv = await srv.req("POST", "/v1/admin/signup-invites", { token: admin.token, body: {} });
    const luis = await srv.register("luis@panko.test", { inviteToken: inv.body.token });
    const lj = await runImport(luis.token, { spaceId: luis.spaces[0].id, locale: "es-ES", options: { force: true }, input: { kind: "url", url: "https://recetas.example/lentejas" } });
    expect(lj.body.status).toBe("failed");
    expect(lj.body.error.code).toBe("ai_not_allowed");
    // Text without AI → 403 before creating the job.
    const lt = await srv.req("POST", "/v1/imports", { token: luis.token, body: { spaceId: luis.spaces[0].id, locale: "es-ES", input: { kind: "text", text: TEXT } } });
    expect(lt.status).toBe(403);
    expect(lt.body.error.code).toBe("ai_not_allowed");
  });

  test("redirect to internal network → blocked_url", async () => {
    const { admin, space } = await setup();
    const job = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/redir" } });
    expect(job.body.error.code).toBe("blocked_url");
  });

  test("text: local parser without spending quota; save to the space", async () => {
    const { admin, space } = await setup();
    const job = await runImport(admin.token, { spaceId: space, locale: "es-ES", options: { save: true }, input: { kind: "text", text: TEXT } });
    expect(job.body.status).toBe("done");
    expect(job.body.result.method).toBe("text-parser");
    expect(srv.services.usage.used(admin.user.id, "ai")).toBe(0);
    const id = job.body.result.recipeId;
    expect(id).toBeTruthy();
    const rec = srv.services.records.values(space, "recipe", id)!;
    expect(rec.title).toBe("Tortilla de patatas");
    expect(job.body.source.text).toContain("Tortilla");
  });

  test("escalation to the strong model and permanent failure; provider error refunds the quota", async () => {
    const { admin, space } = await setup();
    const esc = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "text", text: "Algo raro [[fake:invalid]]\n\n" + TEXT.replace("Ingredientes\n", "").replace("Preparación\n", "") } });
    expect(esc.body.status).toBe("done");
    expect(esc.body.result.method).toBe("ai-strong");
    const tiers = (imp.extractor as FakeExtractor).calls.map((c) => c.tier);
    expect(tiers).toEqual(["cheap", "strong"]);
    expect(srv.services.usage.used(admin.user.id, "ai")).toBe(1);

    const bad = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "text", text: "Nada [[fake:invalid-always]] sin ingredientes" } });
    expect(bad.body.error.code).toBe("extraction_failed");

    const before = srv.services.usage.used(admin.user.id, "ai");
    const pe = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "text", text: "Error [[fake:provider-error]] sin ingredientes" } });
    expect(pe.body.error.code).toBe("internal");
    expect(srv.services.usage.used(admin.user.id, "ai")).toBe(before);
  });

  test("AI quota exhausted → 429 before creating; cache does not spend", async () => {
    const { admin, space } = await setup({ IMPORT_QUOTA_AI_DAILY: "1" });
    const text = "Sopa [[fake:invalid]]\n\n" + TEXT.replace("Ingredientes\n", "").replace("Preparación\n", "");
    const a = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "text", text } });
    expect(a.body.status).toBe("done");
    const b = await srv.req("POST", "/v1/imports", { token: admin.token, body: { spaceId: space, locale: "es-ES", input: { kind: "text", text: text + " otra" } } });
    expect(b.status).toBe(429);
    expect(b.body.error.code).toBe("quota_exceeded");
    const c = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "text", text } });
    expect(c.body.cached).toBe(true);
  });

  test("uploaded photo → AI (image) and page sent by the client without fetching it again", async () => {
    const { admin, space } = await setup();
    const id = await upload(admin.token, "image", "image/png", pngBytes(3));
    const job = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "image", uploadIds: [id] } });
    expect(job.body.status).toBe("done");
    expect(job.body.result.recipe.source.kind).toBe("image");
    const call = (imp.extractor as FakeExtractor).calls.at(-1)!;
    expect(call.req.images.length).toBe(1);
    expect(call.req.outputLanguage).toBe("es-ES");

    fetched = [];
    const page = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "page", url: "https://otra.example/receta", html: RECIPE_HTML } });
    expect(page.body.status).toBe("done");
    expect(page.body.result.method).toBe("json-ld");
    expect(fetched.filter((u) => u.includes("otra.example"))).toEqual([]);
    // Someone else's upload or of another kind → 400.
    const bad = await srv.req("POST", "/v1/imports", { token: admin.token, body: { spaceId: space, locale: "es-ES", input: { kind: "file", uploadId: "0190f0f0-0000-7000-8000-000000000000" } } });
    expect(bad.status).toBe(400);
  });

  test("video with client content; link only without Gemini → video_import_unavailable", async () => {
    const { admin, space } = await setup();
    const only = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" } });
    expect(only.body.error.code).toBe("video_import_unavailable");
    const v = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "video", url: "https://www.youtube.com/watch?v=abcdefghijk", title: "Tortilla", caption: TEXT } });
    expect(v.body.status).toBe("done");
    expect(v.body.result.method).toBe("video-description");
    expect(v.body.result.recipe.source.kind).toBe("video");
    expect(srv.services.usage.used(admin.user.id, "video")).toBe(1);
  });

  test("YouTube link only: Gemini reads the URL; TikTok/Instagram links are never fetched", async () => {
    const calls: { kind: string; url: string | null; texts: number }[] = [];
    let unavailable = false;
    const reader: RecipeExtractor = {
      name: "fake-gemini",
      async extract(req, tier) {
        calls.push({ kind: req.kind, url: req.sourceUrl, texts: req.texts.length });
        if (unavailable) throw new SourceUnavailable("Video is private");
        const recipe = await new FakeExtractor().extract({ ...req, texts: [{ label: "video", text: TEXT }] }, tier);
        return { ...recipe, usage: { ...recipe.usage, provider: "gemini" } };
      },
    };
    const { admin, space } = await setup({}, reader);
    // Android/web send kind "url": a video link becomes a video job.
    const a = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://youtu.be/abcdefghij1" } });
    expect(a.body.status).toBe("done");
    expect(a.body.input.kind).toBe("video");
    expect(a.body.result.method).toBe("video-gemini-url");
    expect(a.body.result.recipe.video.url).toBe("https://www.youtube.com/watch?v=abcdefghij1");
    expect(calls[0]).toEqual({ kind: "video-url", url: "https://www.youtube.com/watch?v=abcdefghij1", texts: 0 });
    // Only the thumbnail image is downloaded, never the video.
    expect(fetched.filter((u) => !u.startsWith("https://i.ytimg.com/vi/abcdefghij1/"))).toEqual([]);
    expect(srv.services.usage.used(admin.user.id, "video")).toBe(1);
    // Gemini can't open the video → video_unavailable, quota refunded.
    unavailable = true;
    const b = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://www.youtube.com/watch?v=abcdefghij2" } });
    expect(b.body.error.code).toBe("video_unavailable");
    expect(srv.services.usage.used(admin.user.id, "video")).toBe(1);
    // TikTok without client content: no server fetch, no AI call.
    const n = calls.length;
    fetched = [];
    const c = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://www.tiktok.com/@cocina/video/7300000000000000001" } });
    expect(c.body.error.code).toBe("video_import_unavailable");
    expect(calls.length).toBe(n);
    expect(fetched).toEqual([]);
  });

  test("Gemini reader sends the YouTube URL as file data at low media resolution", async () => {
    let sent: { url: string; headers: Record<string, string>; body: any } | null = null;
    const out = { isRecipe: true, recipe: { title: "Tortilla" }, coverage: { ingredients: "complete", steps: "complete" }, coverFrame: 3, candidates: [], sourceLanguage: "es" };
    let status = 200;
    const fake = (async (url: string, init: RequestInit) => {
      sent = { url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
      if (status !== 200) return Response.json({ error: { message: "Cannot fetch content from the provided URL." } }, { status });
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(out) }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } });
    }) as unknown as typeof fetch;
    const cfg = loadConfig({ GEMINI_API_KEY: "test-key", AI_PROVIDER: "fake", PANKO_DATA_DIR: "/tmp/panko-test-unused" });
    const r = new GeminiExtractor(cfg, fake);
    const req = { kind: "video-url" as const, outputLanguage: "es-ES", units: "metric" as const, hint: null, sourceUrl: "https://www.youtube.com/watch?v=abcdefghijk", texts: [], images: [], pdf: null, draft: null, validationErrors: [] };
    const res = await r.extract(req, "cheap");
    expect(sent!.url).toContain(`/models/${cfg.geminiModelCheap}:generateContent`);
    expect(sent!.headers["x-goog-api-key"]).toBe("test-key");
    expect(sent!.body.contents[0].parts[0]).toEqual({ fileData: { fileUri: "https://www.youtube.com/watch?v=abcdefghijk" } });
    expect(sent!.body.generationConfig.mediaResolution).toBe("MEDIA_RESOLUTION_LOW");
    expect(res.recipe).toEqual(out.recipe as never);
    expect(res.coverFrame).toBeNull();
    expect(res.usage).toMatchObject({ provider: "gemini", inputTokens: 1000, outputTokens: 200 });
    status = 400;
    await expect(r.extract(req, "cheap")).rejects.toBeInstanceOf(SourceUnavailable);
  });

  test("Gemini key only: AI is available and every import kind (and speech-to-text) goes to Gemini", async () => {
    // Fake Gemini over the global fetch (page fetches use the injected fakeFetch); no network.
    const calls: { model: string; parts: string[]; transcribe: boolean }[] = [];
    const recipe = { isRecipe: true, recipe: { title: "Tortilla", ingredients: [{ title: null, items: [{ text: "4 patatas" }] }], steps: [{ title: null, items: [{ text: "Fríe las patatas." }] }] }, coverage: { ingredients: "complete", steps: "complete" }, coverFrame: 0, candidates: [], sourceLanguage: "es" };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (!u.startsWith("https://generativelanguage.googleapis.com/")) return realFetch(url as never, init);
      const body = JSON.parse(String(init!.body));
      const parts = body.contents[0].parts as Record<string, any>[];
      const transcribe = !body.systemInstruction;
      calls.push({ model: u.split("/models/")[1]!.split(":")[0]!, parts: parts.map((p) => (p.inlineData ? `inline:${p.inlineData.mimeType}` : p.fileData ? "file" : "text")), transcribe });
      const out = transcribe ? { language: "es", text: "Pela las patatas y fríelas." } : recipe;
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(out) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
    }) as typeof fetch;
    try {
      const { admin, space } = await setup({ AI_PROVIDER: "", GEMINI_API_KEY: "test-key" }, "auto");
      expect(srv.services.config.aiProvider).toBe("gemini");
      expect(srv.services.config.sttProvider).toBe("gemini");
      expect(admin.capabilities.ai).toMatchObject({ enabled: true, reason: null });
      expect(imp.extractor?.name).toBe("gemini");
      expect(imp.youtubeReader?.name).toBe("gemini");
      const ok = async (input: Record<string, unknown>, method: string) => {
        const job = await runImport(admin.token, { spaceId: space, locale: "es-ES", options: { force: true }, input });
        expect(job.body.error ?? null).toBeNull();
        expect(job.body.result.method).toBe(method);
        return calls.at(-1)!;
      };
      // Page without structured data, unstructured text, photo, PDF.
      expect((await ok({ kind: "url", url: "https://recetas.example/lentejas" }, "ai-cheap")).parts).toEqual(["text"]);
      expect((await ok({ kind: "text", text: "una tortilla rica con patatas y huevo" }, "ai-cheap")).parts).toEqual(["text"]);
      const photo = await upload(admin.token, "image", "image/png", pngBytes(3));
      expect((await ok({ kind: "image", uploadIds: [photo] }, "ai-cheap")).parts).toEqual(["text", "inline:image/png", "text"]);
      const pdf = await upload(admin.token, "pdf", "application/pdf", new TextEncoder().encode("%PDF-1.4 receta"));
      expect((await ok({ kind: "file", uploadId: pdf }, "ai-cheap")).parts).toEqual(["inline:application/pdf", "text"]);
      // Video captured by a phone: audio → Gemini STT, then frames + transcript → Gemini.
      const audio = await upload(admin.token, "audio", "audio/mp4", new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));
      const frame = await upload(admin.token, "frames", "image/png", pngBytes(4));
      const before = calls.length;
      const video = await ok({ kind: "video", url: "https://www.tiktok.com/@cocina/video/7300000000000000002", audioUploadId: audio, frameUploadIds: [frame] }, "video-full");
      expect(calls.slice(before).map((c) => c.transcribe)).toEqual([true, false]);
      expect(calls[before]!.parts).toEqual(["inline:audio/mp4", "text"]);
      expect(video.parts).toEqual(["text", "inline:image/png", "text"]);
      // YouTube link only: Gemini reads the URL.
      expect((await ok({ kind: "url", url: "https://youtu.be/abcdefghij3" }, "video-gemini-url")).parts).toEqual(["file", "text"]);
      expect(calls.every((c) => c.model === srv.services.config.geminiModelCheap)).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("both keys: Anthropic stays the default extractor, YouTube links go to Gemini", () => {
    const cfg = loadConfig({ ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "g", PANKO_DATA_DIR: "/tmp/panko-test-unused" });
    expect(cfg.aiProvider).toBe("anthropic");
    expect(createExtractor(cfg)?.name).toBe("anthropic");
    expect(createYoutubeReader(cfg)?.name).toBe("gemini");
    expect(createTranscriber(cfg)).toBeInstanceOf(GeminiTranscriber);
    expect(createTranscriber(loadConfig({ GEMINI_API_KEY: "g", STT_PROVIDER: "none", PANKO_DATA_DIR: "/tmp/panko-test-unused" }))).toBeNull();
    expect(createExtractor(loadConfig({ AI_PROVIDER: "gemini", PANKO_DATA_DIR: "/tmp/panko-test-unused" }))).toBeNull();
  });

  test("permissions, idempotency, listing and cancellation", async () => {
    const { admin, space } = await setup();
    const inv = await srv.req("POST", "/v1/admin/signup-invites", { token: admin.token, body: {} });
    const eva = await srv.register("eva@panko.test", { inviteToken: inv.body.token });
    expect((await srv.req("POST", "/v1/imports", { token: eva.token, body: { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/bizcocho" } } })).status).toBe(404);
    const body = { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/bizcocho" } };
    const a = await srv.req("POST", "/v1/imports", { token: admin.token, body, headers: { "Idempotency-Key": "k1" } });
    const b = await srv.req("POST", "/v1/imports", { token: admin.token, body, headers: { "Idempotency-Key": "k1" } });
    expect(a.status).toBe(202);
    expect(b.body.id).toBe(a.body.id);
    await srv.req("DELETE", `/v1/imports/${a.body.id}`, { token: admin.token });
    await imp.idle();
    const got = await srv.req("GET", `/v1/imports/${a.body.id}`, { token: admin.token });
    expect(["canceled", "done"]).toContain(got.body.status);
    const list = await srv.req("GET", "/v1/imports?status=all", { token: admin.token });
    expect(list.body.items.length).toBe(1);
    expect((await srv.req("GET", `/v1/imports/${a.body.id}`, { token: eva.token })).status).toBe(404);
  });
});

/** PNG with the requested header dimensions (content is irrelevant: only the signature and IHDR are read). */
function pngOfSize(w: number, h: number, seed: number): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b[39] = seed;
  return b;
}

describe("duplicate photos in structured data", () => {
  test("\"same photo\" keys and header sizes", () => {
    const k = imageDedupKey;
    expect(k("https://x.example/wp-content/uploads/2024/05/tarta-de-queso-1200x800.jpg")).toBe(k("https://x.example/wp-content/uploads/2024/05/tarta-de-queso.jpg"));
    expect(k("https://x.example/u/tarta-de-queso-scaled.jpg")).toBe("tarta-de-queso");
    expect(k("https://i0.wp.com/x.example/u/tarta-de-queso.jpg?resize=600%2C400&ssl=1")).toBe("tarta-de-queso");
    expect(k("https://cdn.example/f/tarta-de-queso@2x.webp?w=300&q=80")).toBe("tarta-de-queso");
    expect(k("https://res.cloudinary.com/demo/image/upload/w_800,h_600,c_fill/v1712345678/tarta-de-queso.jpg")).toBe("tarta-de-queso");
    expect(k("https://cdn.example/2026/11/radicchio-salad-social.jpg")).toBe(k("https://cdn.example/2026/11/radicchio-salad-500x375.jpg"));
    expect(k("https://x.example/a/tarta.jpg")).not.toBe(k("https://x.example/a/lentejas.jpg"));
    // Generic names: the path counts, different photos are not matched.
    expect(k("https://x.example/recetas/1/image.jpg")).not.toBe(k("https://x.example/recetas/2/image.jpg"));
    expect(groupImageUrls(["https://x.example/t-1x1.jpg", "https://x.example/tarta-1200x1200.jpg", "https://x.example/tarta-1200x900.jpg", "https://x.example/otra.jpg", "https://x.example/tarta.jpg"])).toEqual([
      ["https://x.example/t-1x1.jpg"],
      ["https://x.example/tarta-1200x1200.jpg", "https://x.example/tarta-1200x900.jpg", "https://x.example/tarta.jpg"],
      ["https://x.example/otra.jpg"],
    ]);
    expect(imageSize(pngOfSize(640, 480, 1))).toEqual({ width: 640, height: 480 });
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x01, 0xe0, 0x02, 0x80, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageSize(jpeg)).toEqual({ width: 640, height: 480 });
    const webp = new Uint8Array(30);
    webp.set(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8X"), 0);
    webp.set([0x7f, 0x02, 0x00, 0xdf, 0x01, 0x00], 24);
    expect(imageSize(webp)).toEqual({ width: 640, height: 480 });
    expect(imageSize(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x80, 0x02, 0xe0, 0x01]))).toEqual({ width: 640, height: 480 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  test("JSON-LD + og:image of the same photo in several sizes → just one, the largest", async () => {
    PAGES["https://recetas.example/tarta"] = {
      type: "text/html",
      body: `<!doctype html><html><head><title>Tarta</title><meta property="og:image" content="https://recetas.example/wp/tarta-de-queso.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Tarta de queso",
"image":["https://recetas.example/wp/tarta-de-queso-1200x1200.png","https://recetas.example/wp/tarta-de-queso-1200x900.png","https://recetas.example/wp/tarta-de-queso-300x200.png","https://recetas.example/wp/emplatado.png"],
"recipeIngredient":["500 g de queso crema","4 huevos"],"recipeInstructions":[{"@type":"HowToStep","text":"Mezcla todo."},{"@type":"HowToStep","text":"Hornea 50 minutos."}]}</script></head><body></body></html>`,
    };
    PAGES["https://recetas.example/wp/tarta-de-queso-1200x1200.png"] = { type: "image/png", body: pngOfSize(1200, 1200, 1) };
    PAGES["https://recetas.example/wp/tarta-de-queso-1200x900.png"] = { type: "image/png", body: pngOfSize(1200, 900, 2) };
    PAGES["https://recetas.example/wp/tarta-de-queso-300x200.png"] = { type: "image/png", body: pngOfSize(300, 200, 3) };
    PAGES["https://recetas.example/wp/tarta-de-queso.png"] = { type: "image/png", body: pngOfSize(2400, 1600, 4) };
    PAGES["https://recetas.example/wp/emplatado.png"] = { type: "image/png", body: pngOfSize(800, 600, 5) };
    const { admin, space } = await setup();
    const job = await runImport(admin.token, { spaceId: space, locale: "es-ES", input: { kind: "url", url: "https://recetas.example/tarta" }, options: { save: false } });
    expect(job.body.status).toBe("done");
    expect(job.body.result.recipe.images).toEqual([
      { hash: sha256(pngOfSize(2400, 1600, 4)), url: "https://recetas.example/wp/tarta-de-queso.png", width: 2400, height: 1600 },
      { hash: sha256(pngOfSize(800, 600, 5)), url: "https://recetas.example/wp/emplatado.png", width: 800, height: 600 },
    ]);
    // Only the chosen ones are linked to the space.
    expect(srv.services.blobs.isLinked(space, sha256(pngOfSize(1200, 1200, 1)))).toBe(false);
  });
});
