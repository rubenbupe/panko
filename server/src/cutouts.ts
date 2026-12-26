/**
 * AI cutouts for cutout cards (AR §4.6). The server sends a recipe's cover photo to the image model (Gemini
 * or OpenAI, chosen with `AI_IMAGE_PROVIDER`; a local fake with `AI_PROVIDER=fake`), finishes the result itself (OpenAI's comes transparent; Gemini's
 * flat light grey background is removed with the shared flood fill), stores the PNG as a blob of the space and writes
 * it into the recipe's `cutouts` as `status: "ready"`, so no device has to be open. One by one (`POST /v1/cutouts`) or
 * many as batch jobs (`POST /v1/cutouts/batch`), polled in the background. Each image counts against a per-account
 * monthly limit. Older `raw` entries (finished by the apps before) are finished here in the background too.
 */
import { Hono } from "hono";
import {
  CUTOUT_MAX_SIDE,
  CUTOUT_MIN_COVERAGE,
  alphaBounds,
  alphaOf,
  cleanEdges,
  coverHash,
  cutoutTint,
  floodFillBackground,
  judgeMask,
  putCutout,
  rawCutouts,
  type CutoutEntry,
} from "@panko/core/domain";
import { uuidv4 } from "@panko/core/sync";
import type { RouteModule } from "./app";
import type { UserRow } from "./accounts";
import { body, requireAuth, type AppEnv } from "./http";
import { msg } from "./i18n";
import type { ImageModelId, Services } from "./services";
import { HttpError, json, parseJson, sha256Hex } from "./util";

export const CUTOUT_PROMPT =
  "Isolate the dish from this food photo for a recipe app. Keep the food exactly as it is: same ingredients, quantities, arrangement, colours, textures and the same plate or bowl. Do not add or remove any food or garnish. If there are several dishes, keep only the main one. If the plate, bowl, pan or the food is cut off by the frame, complete the missing part naturally so the whole dish is visible. Remove everything that is not the dish or its plate (cutlery, cloths, bags, jars, boards, other dishes, table). Zoom out as needed: the whole dish, including the complete rim of its plate or bowl, must fit inside the image, centred, with empty background on all four sides (at least a tenth of the image on each side); nothing may touch or cross the edges of the image. Keep the same camera angle and lighting, on a plain, uniform, flat light grey background (#E6E6E6) with no shadow and no texture.";

/** For models that return transparency: the same, with the background left transparent (a backdrop described in
 * the prompt would win over the transparent output). */
export const CUTOUT_PROMPT_TRANSPARENT = CUTOUT_PROMPT.replace(
  /Keep the same camera angle and lighting, on a plain.*$/,
  "Keep the same camera angle and lighting. Everything around the dish must be fully transparent, with no shadow.",
);

/** Most items per batch request; larger requests are split into several batch jobs. */
export const BATCH_MAX_ITEMS = 500;
/** Inline Gemini batch requests must stay under 20 MB: photos are split into jobs of at most this many base64 bytes. */
const BATCH_MAX_INLINE_BYTES = 14 * 1024 * 1024;
/** A pending AI entry older than this is considered lost and may be requested again. */
const PENDING_STALE_MS = 10 * 60_000;
/** AI images are finished at this longest side. */
const FINISH_SIDE = 1024;
/** Requests at a time when a batch runs as single requests on the server. */
const QUEUE_CONCURRENCY = 4;

type Img = { bytes: Uint8Array; mime: string };
type BatchItem = { key: string; spaceId: string; recipeId: string; source: string };
type BatchResult = Map<string, Img | { error: string }>;
type BatchRow = { id: string; user_id: string; provider_name: string; items: string; created_at: number; model: ImageModelId };

export interface ImageModel {
  generate(src: Img): Promise<Img>;
  /** Submits a batch; returns the provider's batch name. */
  submitBatch(items: { key: string; src: Img }[]): Promise<string>;
  /** null while running; the results by key when finished. Throws when the batch failed as a whole. */
  pollBatch(name: string, items: { key: string; src: () => Promise<Img | null> }[], createdAt: number): Promise<BatchResult | null>;
}

// ── Gemini ──

const GEMINI_ROOT = "https://generativelanguage.googleapis.com/v1beta";

type GeminiContent = { candidates?: { finishReason?: string; content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; text?: string }[] } }[]; promptFeedback?: { blockReason?: string } };

function geminiRequest(src: Img) {
  return {
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: src.mime, data: Buffer.from(src.bytes).toString("base64") } }, { text: CUTOUT_PROMPT }] }],
    // square: a wide close-up would otherwise come back as wide, with the dish still touching the sides
    generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } },
  };
}

function geminiImage(res: GeminiContent): Img {
  for (const p of res.candidates?.[0]?.content?.parts ?? [])
    if (p.inlineData?.data) return { bytes: new Uint8Array(Buffer.from(p.inlineData.data, "base64")), mime: p.inlineData.mimeType ?? "image/png" };
  throw new Error(`no image (${res.candidates?.[0]?.finishReason ?? res.promptFeedback?.blockReason ?? "empty"})`);
}

export class GeminiImageModel implements ImageModel {
  constructor(
    private readonly key: string,
    private readonly model: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${GEMINI_ROOT}/${path}`, { ...init, headers: { "Content-Type": "application/json", "x-goog-api-key": this.key } });
    const out = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${out.error?.message ?? "error"}`);
    return out;
  }

  async generate(src: Img): Promise<Img> {
    return geminiImage((await this.call(`models/${encodeURIComponent(this.model)}:generateContent`, { method: "POST", body: JSON.stringify(geminiRequest(src)) })) as GeminiContent);
  }

  async submitBatch(items: { key: string; src: Img }[]): Promise<string> {
    const out = await this.call(`models/${encodeURIComponent(this.model)}:batchGenerateContent`, {
      method: "POST",
      body: JSON.stringify({
        batch: {
          displayName: `panko-cutouts-${Date.now()}`,
          inputConfig: { requests: { requests: items.map((i) => ({ request: geminiRequest(i.src), metadata: { key: i.key } })) } },
        },
      }),
    });
    const name = (out.name as string | undefined) ?? ((out.metadata as { name?: string } | undefined)?.name ?? "");
    if (!name.startsWith("batches/")) throw new Error("Gemini batch: no batch name");
    return name;
  }

  async pollBatch(name: string, items: { key: string }[]): Promise<BatchResult | null> {
    const op = (await this.call(name)) as {
      done?: boolean;
      metadata?: { state?: string; output?: { inlinedResponses?: unknown } };
      response?: { inlinedResponses?: unknown };
      error?: { message?: string };
    };
    const state = op.metadata?.state ?? "";
    if (/(FAILED|CANCELLED|EXPIRED)$/.test(state) || op.error) throw new Error(`Gemini batch ${state || "failed"}: ${op.error?.message ?? ""}`);
    if (!op.done && !state.endsWith("SUCCEEDED")) return null;
    const inl = (op.response?.inlinedResponses ?? op.metadata?.output?.inlinedResponses) as { inlinedResponses?: unknown[] } | unknown[] | undefined;
    const list = (Array.isArray(inl) ? inl : (inl?.inlinedResponses ?? [])) as { response?: GeminiContent; error?: { message?: string }; metadata?: { key?: string } }[];
    const out: BatchResult = new Map();
    list.forEach((r, i) => {
      const key = r.metadata?.key ?? items[i]?.key;
      if (!key) return;
      try {
        out.set(key, r.response ? geminiImage(r.response) : { error: r.error?.message ?? "no response" });
      } catch (e) {
        out.set(key, { error: (e as Error).message });
      }
    });
    for (const i of items) if (!out.has(i.key)) out.set(i.key, { error: "missing from the batch output" });
    return out;
  }
}

// ── OpenAI (GPT Image: transparent PNG straight from the model) ──

const OPENAI_ROOT = "https://api.openai.com/v1";

type OpenAIImages = { data?: { b64_json?: string }[]; error?: { message?: string } };

function openaiImage(res: OpenAIImages): Img {
  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new Error(`no image (${res.error?.message ?? "empty"})`);
  return { bytes: new Uint8Array(Buffer.from(b64, "base64")), mime: "image/png" };
}

export class OpenAIImageModel implements ImageModel {
  private readonly queue: QueuedBatches;

  constructor(
    private readonly key: string,
    private readonly model: string,
    private readonly quality: "low" | "medium" | "high",
    /** Through OpenAI's Batch API (half price); else a batch runs as single requests here. */
    private readonly useBatchApi: boolean,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.queue = new QueuedBatches((src) => this.generate(src));
  }

  private body(src: Img) {
    return {
      model: this.model,
      prompt: CUTOUT_PROMPT_TRANSPARENT,
      images: [{ image_url: `data:${src.mime};base64,${Buffer.from(src.bytes).toString("base64")}` }],
      background: "transparent",
      output_format: "png",
      size: "1024x1024",
      quality: this.quality,
      n: 1,
    };
  }

  private async call(path: string, init: RequestInit = {}, raw = false): Promise<any> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.key}` };
    if (typeof init.body === "string") headers["Content-Type"] = "application/json";
    const res = await this.fetchImpl(`${OPENAI_ROOT}/${path}`, { ...init, headers });
    if (raw && res.ok) return res.text();
    const out = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${out.error?.message ?? "error"}`);
    return out;
  }

  async generate(src: Img): Promise<Img> {
    return openaiImage((await this.call("images/edits", { method: "POST", body: JSON.stringify(this.body(src)) })) as OpenAIImages);
  }

  async submitBatch(items: { key: string; src: Img }[]): Promise<string> {
    if (!this.useBatchApi) return this.queue.submit(items);
    const lines = items.map((i) => JSON.stringify({ custom_id: i.key, method: "POST", url: "/v1/images/edits", body: this.body(i.src) })).join("\n");
    const form = new FormData();
    form.append("purpose", "batch");
    form.append("file", new Blob([lines], { type: "application/jsonl" }), `panko-cutouts-${Date.now()}.jsonl`);
    const file = (await this.call("files", { method: "POST", body: form })) as { id?: string };
    if (!file.id) throw new Error("OpenAI batch: no file id");
    const batch = (await this.call("batches", { method: "POST", body: JSON.stringify({ input_file_id: file.id, endpoint: "/v1/images/edits", completion_window: "24h" }) })) as { id?: string };
    if (!batch.id) throw new Error("OpenAI batch: no batch id");
    return `openai:${batch.id}`;
  }

  async pollBatch(name: string, items: { key: string }[]): Promise<BatchResult | null> {
    if (!name.startsWith("openai:")) return this.queue.poll(name);
    const b = (await this.call(`batches/${name.slice(7)}`)) as { status?: string; output_file_id?: string | null; error_file_id?: string | null; errors?: { data?: { message?: string }[] } };
    if (["failed", "expired", "cancelled", "cancelling"].includes(b.status ?? "")) throw new Error(`OpenAI batch ${b.status}: ${b.errors?.data?.[0]?.message ?? ""}`);
    if (b.status !== "completed") return null;
    const out: BatchResult = new Map();
    for (const id of [b.output_file_id, b.error_file_id]) {
      if (!id) continue;
      const text = (await this.call(`files/${id}/content`, {}, true)) as string;
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        const r = JSON.parse(line) as { custom_id?: string; response?: { status_code?: number; body?: OpenAIImages }; error?: { message?: string } | null };
        if (!r.custom_id) continue;
        try {
          if (r.error || !r.response || (r.response.status_code ?? 500) >= 300) throw new Error(r.error?.message ?? r.response?.body?.error?.message ?? "error");
          out.set(r.custom_id, openaiImage(r.response.body ?? {}));
        } catch (e) {
          out.set(r.custom_id, { error: (e as Error).message });
        }
      }
    }
    for (const i of items) if (!out.has(i.key)) out.set(i.key, { error: "missing from the batch output" });
    return out;
  }
}

/** A "batch" run here as single requests, a few at a time (models without a usable batch API). In memory: a restart
 * loses it, and the batch then fails as a whole (its images are refunded). */
class QueuedBatches {
  private readonly jobs = new Map<string, { done: boolean; out: BatchResult }>();

  constructor(private readonly generate: (src: Img) => Promise<Img>) {}

  submit(items: { key: string; src: Img }[]): string {
    const name = `queue:${uuidv4()}`;
    const job = { done: false, out: new Map() as BatchResult };
    this.jobs.set(name, job);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const it = items[next++]!;
        try {
          job.out.set(it.key, await this.generate(it.src));
        } catch (e) {
          job.out.set(it.key, { error: (e as Error).message });
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(QUEUE_CONCURRENCY, items.length) }, worker)).then(() => (job.done = true));
    return name;
  }

  poll(name: string): BatchResult | null {
    const job = this.jobs.get(name);
    if (!job) throw new Error("the server restarted while the batch was running");
    if (!job.done) return null;
    this.jobs.delete(name);
    return job.out;
  }
}

// ── Finishing (on the server: no device has to be open) ──

/**
 * AI image → transparent PNG cropped to the dish (≤ 768 px) and its tint, as the apps do: an image that already has
 * transparency keeps it; otherwise the flat background is removed with the shared flood fill. null only when no dish
 * is left: an AI image whose dish touches the frame is kept (it was paid for).
 */
export async function finishAiImage(img: Img): Promise<{ png: Uint8Array; tint: string } | null> {
  const sharp = ((await import("sharp")) as unknown as { default: typeof import("sharp") }).default;
  const { data, info } = await sharp(img.bytes)
    .rotate()
    .resize(FINISH_SIDE, FINISH_SIDE, { fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const px = new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
  // transparent already when a good part of the border is see-through
  let clear = 0;
  for (let x = 0; x < w; x++) clear += (px[x * 4 + 3]! < 128 ? 1 : 0) + (px[((h - 1) * w + x) * 4 + 3]! < 128 ? 1 : 0);
  for (let y = 0; y < h; y++) clear += (px[y * w * 4 + 3]! < 128 ? 1 : 0) + (px[(y * w + w - 1) * 4 + 3]! < 128 ? 1 : 0);
  if (clear < (w + h) * 2 * 0.5 && floodFillBackground(px, w, h) < CUTOUT_MIN_COVERAGE) return null;
  if (judgeMask(alphaOf(px, w, h), w, h) === "no_subject") return null;
  cleanEdges(px, w, h);
  const b = alphaBounds(px, w, h);
  if (!b) return null;
  const k = Math.min(1, CUTOUT_MAX_SIDE / Math.max(b.w, b.h));
  const ow = Math.max(1, Math.round(b.w * k));
  const oh = Math.max(1, Math.round(b.h * k));
  const out = await sharp(Buffer.from(px.buffer, px.byteOffset, px.length), { raw: { width: w, height: h, channels: 4 } })
    .extract({ left: b.x, top: b.y, width: b.w, height: b.h })
    .resize(ow, oh)
    .raw()
    .toBuffer();
  const tint = cutoutTint(out, ow, oh);
  if (!tint) return null;
  const png = await sharp(out, { raw: { width: ow, height: oh, channels: 4 } }).png().toBuffer();
  return { png: new Uint8Array(png), tint };
}

// ── Fake (development and tests): the photo in a circle on flat grey, after a delay ──

export class FakeImageModel implements ImageModel {
  constructor(private readonly delayMs: number) {}

  static async render(src: Img): Promise<Img> {
    const sharp = ((await import("sharp")) as unknown as { default: typeof import("sharp") }).default;
    const size = 1024;
    const r = 400;
    const circle = Buffer.from(`<svg width="${r * 2}" height="${r * 2}"><circle cx="${r}" cy="${r}" r="${r}" fill="#fff"/></svg>`);
    const dish = await sharp(src.bytes).rotate().resize(r * 2, r * 2, { fit: "cover" }).ensureAlpha().composite([{ input: circle, blend: "dest-in" }]).png().toBuffer();
    const out = await sharp({ create: { width: size, height: size, channels: 3, background: "#e6e6e6" } })
      .composite([{ input: dish, left: size / 2 - r, top: size / 2 - r }])
      .png()
      .toBuffer();
    return { bytes: new Uint8Array(out), mime: "image/png" };
  }

  async generate(src: Img): Promise<Img> {
    await Bun.sleep(this.delayMs);
    return FakeImageModel.render(src);
  }

  async submitBatch(): Promise<string> {
    return `fake:${uuidv4()}`;
  }

  async pollBatch(_name: string, items: { key: string; src: () => Promise<Img | null> }[], createdAt: number): Promise<BatchResult | null> {
    if (Date.now() - createdAt < this.delayMs * 2) return null;
    const out: BatchResult = new Map();
    for (const i of items) {
      const src = await i.src();
      out.set(i.key, src ? await FakeImageModel.render(src) : { error: "source missing" });
    }
    return out;
  }
}

// ── Service ──

export type CutoutRequest = { spaceId: string; recipeId: string; source: string };

export class CutoutService {
  private readonly models: Partial<Record<ImageModelId, ImageModel>>;
  private polling = false;
  /** Older `raw` entries are looked for once per start, then finished a few per tick. */
  private backlog: { spaceId: string; recipeId: string; entry: CutoutEntry }[] | null = null;

  /** `model` (tests) stands in for every model. */
  constructor(
    private readonly s: Services,
    model?: ImageModel | null,
  ) {
    const cfg = s.config;
    if (model !== undefined) {
      this.models = model ? { gemini: model, openai: model } : {};
    } else if (cfg.aiProvider === "fake") {
      const fake = new FakeImageModel(cfg.aiImage.fakeDelayMs);
      this.models = { gemini: fake, openai: fake };
    } else {
      const o = cfg.aiImage.openai;
      this.models = {
        ...(cfg.geminiApiKey ? { gemini: new GeminiImageModel(cfg.geminiApiKey, cfg.aiImage.model) } : {}),
        ...(cfg.openaiApiKey ? { openai: new OpenAIImageModel(cfg.openaiApiKey, o.model, o.quality, o.batch) } : {}),
      };
    }
  }

  /** The configured model (null: none). */
  private current(): { id: ImageModelId; model: ImageModel } | null {
    const id = this.s.imageModel();
    const model = id ? this.models[id] : undefined;
    return id && model ? { id, model } : null;
  }

  private requireAi(u: UserRow): { id: ImageModelId; model: ImageModel } {
    const m = this.current();
    if (!m || !this.s.aiImage(u).enabled) throw new HttpError(403, "ai_not_allowed", msg("cutout_unavailable"));
    return m;
  }

  private requireQuota(u: UserRow, n: number) {
    const t = this.s.now();
    const limit = this.s.config.aiImage.monthlyLimit;
    const used = this.s.usage.usedMonth(u.id, "ai_image", t);
    if (limit !== null && used + n > limit)
      throw new HttpError(429, "quota_exceeded", msg("image_quota"), { kind: "ai_image", limit, used, resetAt: this.s.usage.monthlyQuota(limit, used, t).resetAt });
  }

  /** Checks the request and returns the recipe's current values. */
  private target(u: UserRow, r: CutoutRequest): Record<string, unknown> {
    this.s.accounts.requireRole(r.spaceId, u.id, "editor");
    const values = this.s.records.values(r.spaceId, "recipe", r.recipeId);
    if (!values || values.deleted) throw new HttpError(404, "not_found");
    if (coverHash(values as never) !== r.source) throw new HttpError(409, "invalid_request", msg("cutout_not_cover"));
    if (!this.s.blobs.isLinked(r.spaceId, r.source) || !this.s.blobs.exists(r.source)) throw new HttpError(409, "invalid_request", msg("cutout_not_cover"));
    return values;
  }

  private aiEntry(values: Record<string, unknown>, source: string): CutoutEntry | undefined {
    return ((values.cutouts as CutoutEntry[] | undefined) ?? []).find((c) => c.source === source && c.method === "ai");
  }

  /** Writes one entry into the recipe's `cutouts` (server write; skipped when the recipe is gone). */
  writeEntry(userId: string | null, spaceId: string, recipeId: string, entry: CutoutEntry): void {
    const values = this.s.records.values(spaceId, "recipe", recipeId);
    if (!values || values.deleted) return;
    const list = putCutout((values.cutouts as CutoutEntry[] | undefined) ?? [], entry, coverHash(values as never));
    const r = this.s.records.write(spaceId, "recipe", recipeId, { cutouts: list }, { updatedBy: userId, now: this.s.now() });
    if (!r.ok) this.s.log.warn(`cutout write rejected for ${recipeId}: ${JSON.stringify(r.rejection)}`);
  }

  private async source(spaceId: string, hash: string): Promise<Img | null> {
    if (!this.s.blobs.isLinked(spaceId, hash) || !this.s.blobs.exists(hash)) return null;
    const info = this.s.blobs.info(hash);
    return { bytes: new Uint8Array(await this.s.blobs.file(hash).arrayBuffer()), mime: info?.mime ?? "image/jpeg" };
  }

  /** Finishes the model's image and stores it as a blob of the space: the `ready` entry, or `failed` when no dish
   * is left. */
  private async finish(spaceId: string, source: string, img: Img): Promise<CutoutEntry> {
    const done = await finishAiImage(img);
    if (!done) return this.entry(source, "failed");
    const hash = sha256Hex(done.png);
    await this.s.blobs.put(hash, done.png, "image/png");
    this.s.blobs.link(spaceId, hash, this.s.now());
    return { source, method: "ai", status: "ready", hash, raw: null, tint: done.tint, at: this.s.now() };
  }

  private entry(source: string, status: CutoutEntry["status"]): CutoutEntry {
    return { source, method: "ai", status, hash: null, raw: null, tint: null, at: this.s.now() };
  }

  /** One cover, synchronously (≈ 10–60 s). The result is also written to the recipe for every client. `hash` and
   * `tint` come with `ready`; `raw` is always null now (older servers returned an image for the app to finish). */
  async single(u: UserRow, r: CutoutRequest): Promise<{ status: "ready" | "pending" | "failed"; raw: null; hash: string | null; tint: string | null }> {
    const { model } = this.requireAi(u);
    const values = this.target(u, r);
    const prev = this.aiEntry(values, r.source);
    if (prev?.status === "pending" && prev.at > this.s.now() - PENDING_STALE_MS) return { status: "pending", raw: null, hash: null, tint: null };
    this.requireQuota(u, 1);
    this.s.limiter.hit(`cutout:${u.id}`, 30, 60_000);
    const src = (await this.source(r.spaceId, r.source))!;
    this.s.usage.addMonth(u.id, "ai_image", 1, this.s.now());
    this.writeEntry(u.id, r.spaceId, r.recipeId, this.entry(r.source, "pending"));
    let img: Img;
    try {
      img = await model.generate(src);
    } catch (e) {
      this.s.log.warn(`AI cutout failed for ${r.recipeId}`, (e as Error).message);
      this.s.usage.addMonth(u.id, "ai_image", -1, this.s.now());
      this.writeEntry(u.id, r.spaceId, r.recipeId, this.entry(r.source, "failed"));
      return { status: "failed", raw: null, hash: null, tint: null };
    }
    // the image was made (and paid for): it counts even if no dish is left in it
    const e = await this.finish(r.spaceId, r.source, img).catch((err) => {
      this.s.log.warn(`AI cutout finishing failed for ${r.recipeId}`, (err as Error).message);
      return this.entry(r.source, "failed");
    });
    this.writeEntry(u.id, r.spaceId, r.recipeId, e);
    return { status: e.status === "ready" ? "ready" : "failed", raw: null, hash: e.hash, tint: e.tint };
  }

  /**
   * Many covers as Gemini Batch jobs (half price; results in minutes to hours). Items already pending, or no longer
   * the cover, are skipped. Every accepted item is marked `pending` in its recipe right away.
   */
  async batch(u: UserRow, items: CutoutRequest[]): Promise<{ accepted: number; skipped: number; batches: string[] }> {
    const { id: modelId, model } = this.requireAi(u);
    const ok: (BatchItem & { src: Img })[] = [];
    let skipped = 0;
    for (const r of items) {
      let values: Record<string, unknown>;
      try {
        values = this.target(u, r);
      } catch {
        skipped++;
        continue;
      }
      const prev = this.aiEntry(values, r.source);
      if (prev && (prev.status === "ready" || prev.status === "raw" || (prev.status === "pending" && prev.at > this.s.now() - PENDING_STALE_MS))) {
        skipped++;
        continue;
      }
      if (ok.some((o) => o.spaceId === r.spaceId && o.recipeId === r.recipeId)) {
        skipped++;
        continue;
      }
      const src = await this.source(r.spaceId, r.source);
      if (!src) {
        skipped++;
        continue;
      }
      ok.push({ ...r, key: uuidv4(), src });
    }
    this.requireQuota(u, ok.length);
    this.s.limiter.hit(`cutout-batch:${u.id}`, 10, 3_600_000);
    // split by inline size
    const chunks: (typeof ok)[] = [];
    let cur: typeof ok = [];
    let size = 0;
    for (const it of ok) {
      const b = Math.ceil(it.src.bytes.length / 3) * 4;
      if (cur.length && size + b > BATCH_MAX_INLINE_BYTES) chunks.push(cur), (cur = []), (size = 0);
      cur.push(it);
      size += b;
    }
    if (cur.length) chunks.push(cur);
    const ids: string[] = [];
    for (const chunk of chunks) {
      const t = this.s.now();
      const id = uuidv4();
      const name = await model.submitBatch(chunk.map((c) => ({ key: c.key, src: c.src })));
      const rows: BatchItem[] = chunk.map(({ key, spaceId, recipeId, source }) => ({ key, spaceId, recipeId, source }));
      // a batch run here is checked on every tick; a provider's batch every `batchPollSec`
      const firstPoll = name.startsWith("queue:") ? 0 : Math.min(this.s.config.aiImage.batchPollSec * 1000, this.s.config.aiImage.fakeDelayMs * 2 + 1000);
      this.s.db
        .query("INSERT INTO cutout_batches (id, user_id, provider_name, status, items, error, created_at, updated_at, next_poll_at, model) VALUES (?1, ?2, ?3, 'running', ?4, NULL, ?5, ?5, ?6, ?7)")
        .run(id, u.id, name, json(rows), t, t + firstPoll, modelId);
      this.s.usage.addMonth(u.id, "ai_image", chunk.length, t);
      for (const c of chunk) this.writeEntry(u.id, c.spaceId, c.recipeId, this.entry(c.source, "pending"));
      ids.push(id);
    }
    return { accepted: ok.length, skipped, batches: ids };
  }

  /** Polls the running batches that are due; applies finished ones. */
  async tick(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const t = this.s.now();
      const due = this.s.db
        .query<BatchRow, [number]>(
          "SELECT id, user_id, provider_name, items, created_at, model FROM cutout_batches WHERE status = 'running' AND next_poll_at <= ?1 ORDER BY next_poll_at LIMIT 20",
        )
        .all(t);
      for (const b of due) await this.pollOne(b);
      await this.finishBacklog();
    } finally {
      this.polling = false;
    }
  }

  /** Finishes `raw` entries left by older versions (the apps used to finish them), a few per tick. */
  async finishBacklog(perTick = 8): Promise<number> {
    if (!this.backlog) {
      this.backlog = [];
      for (const { id: spaceId } of this.s.db.query<{ id: string }, []>("SELECT id FROM spaces").all())
        for (const r of this.s.records.list(spaceId, "recipe"))
          for (const entry of rawCutouts(r.values as never)) this.backlog.push({ spaceId, recipeId: r.id, entry });
      if (this.backlog.length) this.s.log.info(`finishing ${this.backlog.length} AI cutouts left raw`);
    }
    let n = 0;
    while (this.backlog.length && n < perTick) {
      const { spaceId, recipeId, entry } = this.backlog.shift()!;
      // still raw (an app may have finished it meanwhile)?
      const values = this.s.records.values(spaceId, "recipe", recipeId);
      const cur = values && !values.deleted ? this.aiEntry(values, entry.source) : undefined;
      if (cur?.status !== "raw" || cur.raw !== entry.raw || !entry.raw) continue;
      n++;
      try {
        const img = await this.source(spaceId, entry.raw);
        if (!img) continue;
        this.writeEntry(null, spaceId, recipeId, await this.finish(spaceId, entry.source, img));
      } catch (e) {
        this.s.log.warn(`finishing raw cutout of ${recipeId}`, (e as Error).message);
      }
    }
    return n;
  }

  private async pollOne(b: BatchRow): Promise<void> {
    const items = parseJson<BatchItem[]>(b.items, []);
    const t = this.s.now();
    const finish = (status: "done" | "failed", error: string | null) =>
      this.s.db.query("UPDATE cutout_batches SET status = ?1, error = ?2, updated_at = ?3 WHERE id = ?4").run(status, error, this.s.now(), b.id);
    let res: BatchResult | null;
    try {
      const model = this.models[b.model];
      if (!model) throw new Error(`the ${b.model} image model is no longer configured`);
      res = await model.pollBatch(
        b.provider_name,
        items.map((i) => ({ key: i.key, src: () => this.source(i.spaceId, i.source) })),
        b.created_at,
      );
    } catch (e) {
      this.s.log.warn(`cutout batch ${b.id} failed`, (e as Error).message);
      finish("failed", (e as Error).message);
      this.s.usage.addMonth(b.user_id, "ai_image", -items.length, t);
      for (const i of items) this.writeEntry(b.user_id, i.spaceId, i.recipeId, this.entry(i.source, "failed"));
      return;
    }
    if (!res) {
      this.s.db.query("UPDATE cutout_batches SET next_poll_at = ?1, updated_at = ?2 WHERE id = ?3").run(t + this.s.config.aiImage.batchPollSec * 1000, t, b.id);
      return;
    }
    let failed = 0;
    for (const i of items) {
      const out = res.get(i.key);
      try {
        if (!out || "error" in out) throw new Error(out && "error" in out ? out.error : "missing");
        // made (and paid for): counts even if no dish is left in it
        this.writeEntry(b.user_id, i.spaceId, i.recipeId, await this.finish(i.spaceId, i.source, out).catch(() => this.entry(i.source, "failed")));
      } catch (e) {
        failed++;
        this.s.log.warn(`cutout batch ${b.id} item ${i.recipeId}`, (e as Error).message);
        this.writeEntry(b.user_id, i.spaceId, i.recipeId, this.entry(i.source, "failed"));
      }
    }
    if (failed) this.s.usage.addMonth(b.user_id, "ai_image", -failed, t);
    finish("done", null);
  }
}

const REQ = {
  type: "object",
  required: ["spaceId", "recipeId", "source"],
  additionalProperties: false,
  properties: {
    spaceId: { type: "string", pattern: "^[0-9a-fA-F-]{36}$" },
    recipeId: { type: "string", pattern: "^[0-9a-fA-F-]{36}$" },
    source: { type: "string", pattern: "^[0-9a-f]{64}$" },
  },
} as const;

const lower = (r: CutoutRequest): CutoutRequest => ({ spaceId: r.spaceId.toLowerCase(), recipeId: r.recipeId.toLowerCase(), source: r.source });

export function cutoutModule(service: CutoutService): RouteModule {
  return (app, s) => {
    if (!s.config.disableTimers) {
      const t = setInterval(() => void service.tick().catch((e) => s.log.error("cutout batches", e)), 15_000);
      s.hooks.onClose.push(() => clearInterval(t));
    }
    const r = new Hono<AppEnv>();
    r.post("/cutouts", requireAuth, async (c) => {
      const b = await body<CutoutRequest>(c, REQ);
      return c.json(await service.single(c.get("auth").user, lower(b)));
    });
    r.post("/cutouts/batch", requireAuth, async (c) => {
      const b = await body<{ items: CutoutRequest[] }>(c, {
        type: "object",
        required: ["items"],
        additionalProperties: false,
        properties: { items: { type: "array", minItems: 1, maxItems: BATCH_MAX_ITEMS, items: REQ } },
      });
      return c.json(await service.batch(c.get("auth").user, b.items.map(lower)));
    });
    app.route("/v1", r);
  };
}
