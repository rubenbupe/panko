/** Import jobs (AR §8): queue, cache, quotas, structured data, text parser, AI with escalation, blobs. */
import { hasIngredientsAndSteps, parseTextRecipe, splitLines, toSections } from "@panko/core/domain";
import {
  convertDraftUnits,
  fromSchemaOrgWithMethod,
  hostWithoutWww,
  normalizeDraft,
  normalizeUrl,
  pageImage,
  pageTitle,
  readableText,
  recipeToRecord,
  validateDraft,
} from "@panko/core/recipe";
import type { PankoRecipe } from "@panko/core/schema";
import { uuidv7 } from "@panko/core/sync";
import type { UserRow } from "../accounts";
import type { Services } from "../services";
import { DEFAULT_LANG, jobErrorMessage, msg, t, userLang, type Lang } from "../i18n";
import { HttpError, parseJson, sha256Hex } from "../util";
import { ExtractionInvalid, PIPELINE_VERSION, ProviderError, SourceUnavailable, type ExtractImage, type ExtractRequest, type ExtractResult, type RecipeExtractor, type Transcriber, type Units, createYoutubeReader } from "./providers";
import { ArchiveImports } from "./archives";
import { normalizeStoredImage } from "../image-processing";
import { groupImageUrls, imageSize } from "./images";
import { FetchError, MOBILE_UA, safeFetch, type Resolver } from "./safe-fetch";
import type { UploadRow, Uploads } from "./uploads";

type Status = "queued" | "downloading" | "transcribing" | "extracting" | "done" | "failed" | "canceled";
type ErrorCode = "not_a_recipe" | "fetch_failed" | "blocked_url" | "too_large" | "timeout" | "unsupported_media" | "video_unavailable" | "video_import_unavailable" | "extraction_failed" | "ai_not_allowed" | "quota_exceeded" | "canceled" | "internal";
type Method = "json-ld" | "microdata" | "text-parser" | "ai-cheap" | "ai-strong" | "video-description" | "video-full" | "video-gemini-url";

export interface ImportRequest {
  spaceId: string;
  locale?: string;
  units?: Units;
  input: Record<string, any> & { kind: "url" | "page" | "video" | "text" | "image" | "file" };
  options?: { ai?: boolean; language?: string | null; hint?: string | null; force?: boolean; save?: boolean };
  /** Internal use only (MCP): folders to save the recipe into if `save`. */
  collectionIds?: string[];
  /** Internal use only (Discover): feed item the URL comes from; stored in `input.feedItemId`. */
  feedItemId?: string;
}

interface JobRow {
  id: string;
  user_id: string;
  space_id: string;
  status: Status;
  stage: string | null;
  progress: number;
  input: string;
  options: string;
  locale: string;
  cache_key: string | null;
  cached: number;
  source: string | null;
  result: string | null;
  error: string | null;
  method: string | null;
  quota_charged: string | null;
  created_at: number;
  updated_at: number;
}

interface Source {
  title: string | null;
  text: string | null;
  caption: string | null;
  transcript: string | null;
  language: string | null;
}

/** job failure: `code` is the contract; the text is rendered in the job's language (i18n.ts `key` + technical `detail`) */
class JobFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail: string | null = null,
    readonly key: string = code,
  ) {
    super(jobErrorMessage(DEFAULT_LANG, key, detail));
  }
}
class Canceled extends Error {}

/** language of a job's messages: the one of its `locale` (that of the UI that requested it) */
const jobLang = (r: { locale: string | null }): Lang => userLang(r.locale);

const AI_KIND: Record<string, "text" | "image" | "file" | "video" | null> = { text: "text", image: "image", file: "file", video: "video", url: null, page: null };
const clip = (s: string | null | undefined, n = 50_000) => (s ? s.slice(0, n) : null);

export class ImportService {
  private running = new Map<string, { video: boolean; cancel: () => void }>();
  /** Reads a public YouTube link with Gemini (Google fetches the video; the server downloads nothing). null = not configured. */
  readonly youtubeReader: RecipeExtractor | null;
  private canceled = new Set<string>();
  /** Imports of exports from other apps (Paprika, Mela, Mealie…), which share the uploads. */
  readonly archives: ArchiveImports;
  private finishListeners: ((job: ReturnType<ImportService["toJson"]>, input: Record<string, unknown>) => void)[] = [];
  private stopped = false;

  constructor(
    private readonly s: Services,
    readonly uploads: Uploads,
    readonly extractor: RecipeExtractor | null,
    readonly transcriber: Transcriber | null,
    private readonly opts: { fetchImpl?: typeof fetch; resolve?: Resolver; timeoutMs?: number; youtubeReader?: RecipeExtractor | null } = {},
  ) {
    this.youtubeReader = opts.youtubeReader !== undefined ? opts.youtubeReader : createYoutubeReader(s.config);
    // On startup, in-flight jobs go back to the queue.
    s.db.query("UPDATE import_jobs SET status = 'queued', stage = NULL, progress = 0 WHERE status IN ('downloading', 'transcribing', 'extracting')").run();
    s.hooks.onClose.push(() => (this.stopped = true));
    this.archives = new ArchiveImports(s, uploads);
    // Archive imports are not resumed (they are idempotent: just launch them again).
    // No request here: each message goes in the language of the importer's profile.
    const interrupted = s.db
      .query<{ id: string; locale: string | null }, []>("SELECT a.id, u.locale FROM archive_imports a LEFT JOIN users u ON u.id = a.user_id WHERE a.status IN ('queued', 'running')")
      .all();
    const markInterrupted = s.db.query("UPDATE archive_imports SET status = 'failed', error = ?1, finished_at = ?2, updated_at = ?2 WHERE id = ?3");
    for (const row of interrupted) markInterrupted.run(JSON.stringify({ code: "interrupted", message: t(userLang(row.locale), "import_interrupted") }), s.now(), row.id);
  }

  /** Notifies when a job ends (done/failed/canceled). Used by Discover to mark the item as saved. */
  onFinish(fn: (job: ReturnType<ImportService["toJson"]>, input: Record<string, unknown>) => void): void {
    this.finishListeners.push(fn);
  }

  // ── API ──

  async create(user: UserRow, req: ImportRequest, idemKey: string | null): Promise<{ status: number; job: unknown }> {
    const s = this.s;
    if (idemKey) {
      const prev = s.db.query<JobRow, [string, string]>("SELECT * FROM import_jobs WHERE user_id = ?1 AND idempotency_key = ?2").get(user.id, idemKey);
      if (prev) return { status: 202, job: this.toJson(prev) };
    }
    const spaceId = req.spaceId.toLowerCase();
    s.accounts.requireRole(spaceId, user.id, "editor");
    const locale = req.locale ?? req.options?.language ?? user.locale;
    if (!locale) throw new HttpError(400, "invalid_request", msg("missing_locale"));
    const units: Units = req.units ?? user.units;
    const input = { ...req.input };
    if (req.feedItemId) input.feedItemId = req.feedItemId;
    if (input.kind === "url" || input.kind === "page" || input.kind === "video") {
      const n = normalizeUrl(String(input.url));
      if (!n) throw new HttpError(400, "invalid_request", msg("invalid_url"));
      if (input.kind === "url" && n.platform) input.kind = "video";
    }
    // Uploads: the user's own, completed and of the right kind.
    if (input.kind === "image") for (const id of input.uploadIds as string[]) this.uploads.requireReady(user.id, id, ["image"]);
    if (input.kind === "file") this.uploads.requireReady(user.id, input.uploadId, ["pdf", "html", "image"]);
    if (input.kind === "page" && input.uploadId) this.uploads.requireReady(user.id, input.uploadId, ["html"]);
    if (input.kind === "video") {
      if (input.audioUploadId) this.uploads.requireReady(user.id, input.audioUploadId, ["audio"]);
      for (const id of (input.frameUploadIds as string[] | undefined) ?? []) this.uploads.requireReady(user.id, id, ["frames", "image"]);
      if (input.thumbnailUploadId) this.uploads.requireReady(user.id, input.thumbnailUploadId, ["image", "frames"]);
    }

    const cacheKey = await this.cacheKey(input, locale, units);
    const options = { ai: req.options?.ai !== false, hint: req.options?.hint ?? null, force: req.options?.force === true, save: req.options?.save === true, collectionIds: req.collectionIds ?? [] };
    const cachedHit = !options.force && this.cacheLookup(cacheKey, user.id) !== null;
    const aiKind = AI_KIND[input.kind];
    if (aiKind && !cachedHit) {
      const caps = s.capabilities(user);
      if (!caps.ai.kinds[aiKind]) throw new HttpError(403, "ai_not_allowed");
      this.checkQuota(user, aiKind === "video" ? ["ai", "video"] : ["ai"]);
    }

    const t = s.now();
    const id = uuidv7(t);
    s.db
      .query(
        `INSERT INTO import_jobs (id, user_id, space_id, status, stage, progress, input, options, locale, cache_key, idempotency_key, cached, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'queued', NULL, 0, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?9)`,
      )
      .run(id, user.id, spaceId, JSON.stringify(input), JSON.stringify({ ...options, units }), locale, cacheKey, idemKey, t);
    queueMicrotask(() => this.pump());
    return { status: 202, job: this.toJson(this.row(id)!) };
  }

  get(user: UserRow, id: string) {
    const r = this.row(id);
    if (!r || r.user_id !== user.id) throw new HttpError(404, "not_found");
    return this.toJson(r);
  }

  list(user: UserRow, status: "active" | "all", limit: number) {
    const rows = this.s.db
      .query<JobRow, [string, number, number]>(
        "SELECT * FROM import_jobs WHERE user_id = ?1 AND (?2 = 0 OR status IN ('queued','downloading','transcribing','extracting')) ORDER BY created_at DESC LIMIT ?3",
      )
      .all(user.id, status === "active" ? 1 : 0, limit);
    return { items: rows.map((r) => this.toJson(r)), nextCursor: null };
  }

  cancel(user: UserRow, id: string): void {
    const r = this.row(id);
    if (!r || r.user_id !== user.id) throw new HttpError(404, "not_found");
    if (["done", "failed", "canceled"].includes(r.status)) return;
    this.canceled.add(id);
    this.running.get(id)?.cancel();
    this.finish(r, "canceled", { error: { code: "canceled", message: jobErrorMessage(jobLang(r), "canceled") } });
  }

  /** Waits until no active jobs remain (tests). */
  async idle(timeoutMs = 10_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const n = this.s.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM import_jobs WHERE status IN ('queued','downloading','transcribing','extracting')").get()!.n;
      if (!n && !this.running.size) return;
      await Bun.sleep(10);
    }
    throw new Error("import idle timeout");
  }

  // ── Queue ──

  private pump(): void {
    if (this.stopped) return;
    const cfg = this.s.config;
    while (this.running.size < cfg.importConcurrency) {
      const videoRunning = [...this.running.values()].filter((r) => r.video).length;
      const next = this.s.db
        .query<JobRow, [string]>(
          `SELECT * FROM import_jobs WHERE status = 'queued' AND id NOT IN (SELECT value FROM json_each(?1))
           ORDER BY created_at LIMIT 20`,
        )
        .all(JSON.stringify([...this.running.keys()]))
        .find((j) => videoRunning < cfg.videoConcurrency || parseJson<{ kind: string }>(j.input, { kind: "" }).kind !== "video");
      if (!next) return;
      const video = parseJson<{ kind: string }>(next.input, { kind: "" }).kind === "video";
      // Aborting kills the job's subprocesses (yt-dlp) on cancel or timeout.
      const ac = new AbortController();
      let cancel = () => {};
      const aborted = new Promise<never>((_, rej) => (cancel = () => (ac.abort(), rej(new Canceled()))));
      aborted.catch(() => {});
      this.running.set(next.id, { video, cancel });
      const limit = this.opts.timeoutMs ?? (video ? 10 * 60_000 : 2 * 60_000);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, rej) => (timer = setTimeout(() => (ac.abort(), rej(new JobFailure("timeout"))), limit)));
      Promise.race([this.run(next, ac.signal), aborted, timeout])
        .catch((e) => this.onError(next.id, e))
        .finally(() => {
          clearTimeout(timer);
          this.running.delete(next.id);
          this.canceled.delete(next.id);
          this.pump();
        });
    }
  }

  private onError(id: string, e: unknown): void {
    const r = this.row(id);
    if (!r || ["done", "failed", "canceled"].includes(r.status)) return;
    if (e instanceof Canceled) return;
    if (e instanceof JobFailure) return this.finish(r, "failed", { error: { code: e.code, message: jobErrorMessage(jobLang(r), e.key, e.detail) } });
    if (e instanceof FetchError) return this.finish(r, "failed", { error: { code: e.code, message: jobErrorMessage(jobLang(r), e.code) } });
    if (e instanceof ProviderError) this.s.log.warn(`import ${id}: AI provider: ${e.message}`);
    else this.s.log.error(`import ${id}`, e);
    this.refund(r);
    this.finish(r, "failed", { error: { code: "internal", message: jobErrorMessage(jobLang(r), "internal") } });
  }

  private row(id: string): JobRow | null {
    return this.s.db.query<JobRow, [string]>("SELECT * FROM import_jobs WHERE id = ?1").get(id);
  }

  private update(id: string, status: Status, stage: string | null, progress: number): void {
    if (this.canceled.has(id)) throw new Canceled();
    const t = this.s.now();
    this.s.db.query("UPDATE import_jobs SET status = ?1, stage = ?2, progress = ?3, updated_at = ?4, started_at = COALESCE(started_at, ?4) WHERE id = ?5").run(status, stage, progress, t, id);
    const r = this.row(id)!;
    this.s.events.send(r.user_id, "import", { jobId: id, status, stage, progress });
  }

  private finish(r: JobRow, status: "done" | "failed" | "canceled", p: { result?: unknown; error?: { code: string; message: string }; cached?: boolean; source?: Source | null; method?: string }): void {
    const t = this.s.now();
    this.s.db
      .query("UPDATE import_jobs SET status = ?1, stage = NULL, progress = ?2, result = ?3, error = ?4, cached = ?5, source = COALESCE(?6, source), method = ?7, updated_at = ?8, finished_at = ?8 WHERE id = ?9")
      .run(status, status === "done" ? 1 : r.progress, p.result ? JSON.stringify(p.result) : null, p.error ? JSON.stringify(p.error) : null, p.cached ? 1 : 0, p.source ? JSON.stringify(p.source) : null, p.method ?? null, t, r.id);
    this.s.events.send(r.user_id, "import", { jobId: r.id, status, stage: null, progress: status === "done" ? 1 : r.progress });
    const row = this.row(r.id);
    if (row)
      for (const fn of this.finishListeners) {
        try {
          fn(this.toJson(row), parseJson(row.input, {}));
        } catch (e) {
          this.s.log.error(`import ${r.id}: listener`, e);
        }
      }
  }

  toJson(r: JobRow) {
    const opts = parseJson<{ units?: Units }>(r.options, {});
    return {
      id: r.id,
      spaceId: r.space_id,
      status: r.status,
      stage: r.stage,
      progress: r.progress,
      input: this.publicInput(parseJson(r.input, {})),
      cached: r.cached === 1,
      locale: r.locale,
      units: opts.units ?? "metric",
      source: parseJson<Source | null>(r.source, null),
      result: parseJson(r.result, null),
      error: parseJson(r.error, null),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  /** The input as returned: without the full HTML (it may be huge). */
  private publicInput(input: Record<string, unknown>) {
    if (input.kind === "page" && typeof input.html === "string") return { ...input, html: input.html.slice(0, 2_000) };
    return input;
  }

  // ── Cache and quotas ──

  private async cacheKey(input: ImportRequest["input"], locale: string, units: Units): Promise<string> {
    let base: string;
    if (input.kind === "url" || input.kind === "page" || input.kind === "video") base = `url:${normalizeUrl(String(input.url))!.url}`;
    else if (input.kind === "text") base = `sha256:${sha256Hex(String(input.text).trim().replace(/\r\n?/g, "\n"))}`;
    else {
      const ids: string[] = input.kind === "image" ? input.uploadIds : [input.uploadId];
      const hashes = [];
      for (const id of ids) hashes.push(sha256Hex(await this.uploads.bytes(this.uploads.get(id)!)));
      base = `sha256:${sha256Hex(hashes.join(","))}`;
    }
    return `${PIPELINE_VERSION}|${locale.toLowerCase()}|${units}|${base}`;
  }

  private cacheLookup(key: string, userId: string): { recipe: PankoRecipe; method: Method; warnings: string[]; source: Source | null } | null {
    const r = this.s.db
      .query<{ result: string }, [string, string, number]>(
        "SELECT result FROM import_cache WHERE cache_key = ?1 AND (scope_user_id = '' OR scope_user_id = ?2) AND expires_at > ?3 ORDER BY scope_user_id ASC LIMIT 1",
      )
      .get(key, userId, this.s.now());
    return r ? parseJson(r.result, null) : null;
  }

  private cacheStore(key: string, scopeUserId: string, value: unknown): void {
    const t = this.s.now();
    this.s.db
      .query("INSERT INTO import_cache (cache_key, scope_user_id, result, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(cache_key, scope_user_id) DO UPDATE SET result = excluded.result, created_at = excluded.created_at, expires_at = excluded.expires_at")
      .run(key, scopeUserId, JSON.stringify(value), t, t + this.s.config.importCacheTtlDays * 86_400_000);
  }

  private checkQuota(user: UserRow, kinds: ("ai" | "video")[]): void {
    const t = this.s.now();
    for (const k of kinds) {
      const limit = k === "ai" ? this.s.aiLimit(user) : this.s.videoLimit(user);
      if (limit !== null && this.s.usage.used(user.id, k, t) >= limit) {
        throw new HttpError(429, "quota_exceeded", undefined, { kind: k, limit, resetAt: this.s.usage.quota(limit, 0, t).resetAt });
      }
    }
  }

  private charge(r: JobRow, kinds: ("ai" | "video")[]): void {
    const already = parseJson<string[]>(r.quota_charged, []);
    const todo = kinds.filter((k) => !already.includes(k));
    if (!todo.length) return;
    const user = this.s.accounts.userById(r.user_id)!;
    try {
      this.checkQuota(user, todo);
    } catch {
      throw new JobFailure("quota_exceeded");
    }
    for (const k of todo) this.s.usage.add(r.user_id, k, 1, this.s.now());
    this.s.db.query("UPDATE import_jobs SET quota_charged = ?1 WHERE id = ?2").run(JSON.stringify([...already, ...todo]), r.id);
    r.quota_charged = JSON.stringify([...already, ...todo]);
  }

  private refund(r: JobRow): void {
    const fresh = this.row(r.id);
    for (const k of parseJson<string[]>(fresh?.quota_charged ?? null, [])) this.s.usage.add(r.user_id, k as "ai", -1, Date.parse(new Date(r.created_at).toISOString()));
    this.s.db.query("UPDATE import_jobs SET quota_charged = NULL WHERE id = ?1").run(r.id);
  }

  // ── Execution ──

  private async run(r: JobRow, signal?: AbortSignal): Promise<void> {
    const input = parseJson<ImportRequest["input"]>(r.input, { kind: "text" });
    const options = parseJson<Ctx["options"]>(r.options, { ai: true, hint: null, force: false, save: false, units: "metric", collectionIds: [] });
    const user = this.s.accounts.userById(r.user_id);
    if (!user) throw new JobFailure("internal");

    if (!options.force && r.cache_key) {
      const hit = this.cacheLookup(r.cache_key, r.user_id);
      if (hit) {
        for (const img of hit.recipe.images ?? []) {
          const h = (img as { hash?: string }).hash;
          if (h && this.s.blobs.exists(h)) this.s.blobs.link(r.space_id, h);
        }
        const recipeId = options.save ? this.save(r, user, hit.recipe) : null;
        return this.finish(r, "done", { result: { recipe: hit.recipe, method: hit.method, warnings: hit.warnings, recipeId }, cached: true, source: hit.source, method: hit.method });
      }
    }

    const ctx = { r, user, input, options, warnings: [] as string[], source: { title: null, text: null, caption: null, transcript: null, language: null } as Source, imageUrls: [] as string[], clientContent: false, signal };
    let out: { recipe: PankoRecipe; method: Method };
    switch (input.kind) {
      case "url":
        out = await this.fromUrl(ctx);
        break;
      case "page":
        out = await this.fromPage(ctx);
        break;
      case "text":
        out = await this.fromText(ctx, String(input.text));
        break;
      case "image":
        out = await this.fromImages(ctx, (input.uploadIds as string[]).map((id) => this.uploads.get(id)!));
        break;
      case "file":
        out = await this.fromFile(ctx, this.uploads.get(input.uploadId)!);
        break;
      case "video":
        out = await this.fromVideo(ctx);
        break;
      default:
        throw new JobFailure("unsupported_media");
    }

    // Common post-processing.
    this.update(r.id, "extracting", "validating", 0.85);
    let recipe = normalizeDraft(out.recipe, { language: r.locale });
    recipe = convertDraftUnits(recipe, options.units, r.locale);
    if (!recipe.source && "url" in input && input.url) {
      const n = normalizeUrl(String(input.url));
      recipe = { ...recipe, source: { kind: input.kind === "video" ? "video" : "web", url: n?.url ?? String(input.url), name: hostWithoutWww(n?.url ?? null), platform: (n?.platform ?? null) as never } };
    }
    if (!recipe.source) recipe = { ...recipe, source: { kind: input.kind === "image" ? "image" : input.kind === "file" ? "file" : "text" } };
    const check = validateDraft(recipe);
    if (!check.ok) throw new JobFailure("extraction_failed", check.errors.slice(0, 3).join("; "));

    this.update(r.id, "extracting", "saving_images", 0.9);
    recipe = { ...recipe, images: await this.saveImages(ctx, recipe) };

    const result = { recipe, method: out.method, warnings: ctx.warnings };
    if (r.cache_key) this.cacheStore(r.cache_key, ctx.clientContent || !["url", "video"].includes(input.kind) ? r.user_id : "", { ...result, source: ctx.source });
    let recipeId: string | null = null;
    if (options.save) {
      this.update(r.id, "extracting", "saving_recipe", 0.95);
      recipeId = this.save(r, user, recipe);
    }
    const hasSource = Object.values(ctx.source).some((v) => v);
    this.finish(r, "done", { result: { ...result, recipeId }, source: hasSource ? ctx.source : null, method: out.method });
  }

  private save(r: JobRow, user: UserRow, recipe: PankoRecipe): string {
    const id = uuidv7(this.s.now());
    const opts = parseJson<{ collectionIds?: string[] }>(r.options, {});
    const values = recipeToRecord(recipe, { createdAt: this.s.now(), collectionIds: opts.collectionIds ?? [] });
    const res = this.s.records.write(r.space_id, "recipe", id, values as Record<string, unknown>, { updatedBy: user.id, personalSpaceId: user.personal_space_id });
    if (!res.ok) throw new JobFailure("extraction_failed", res.rejection?.reason ?? null, "save_failed");
    return id;
  }

  private aiAllowed(user: UserRow, kind: "text" | "image" | "file" | "video" | "urlFallback", extractor: RecipeExtractor | null = this.extractor): boolean {
    return !!extractor && this.s.capabilities(user).ai.kinds[kind];
  }

  private async fromUrl(ctx: Ctx): Promise<{ recipe: PankoRecipe; method: Method }> {
    const url = normalizeUrl(String(ctx.input.url))!.url;
    this.update(ctx.r.id, "downloading", "fetching_page", 0.1);
    const page = await safeFetch(url, {
      maxBytes: this.s.config.fetchMaxBytes,
      timeoutMs: this.s.config.fetchTimeoutMs,
      accept: ["text/html", "application/xhtml", "text/plain", "application/ld+json", "application/json"],
      allowPrivate: this.s.config.allowPrivateFetch,
      fetchImpl: this.opts.fetchImpl,
      resolve: this.opts.resolve,
      userAgent: MOBILE_UA,
    });
    const html = new TextDecoder().decode(page.bytes);
    return this.fromHtml(ctx, html, page.url);
  }

  private async fromPage(ctx: Ctx): Promise<{ recipe: PankoRecipe; method: Method }> {
    ctx.clientContent = true;
    this.update(ctx.r.id, "downloading", "reading_client_content", 0.1);
    const url = normalizeUrl(String(ctx.input.url))!.url;
    ctx.imageUrls = ((ctx.input.imageUrls as string[] | undefined) ?? []).slice(0, 20);
    let html: string | null = typeof ctx.input.html === "string" ? ctx.input.html : null;
    if (!html && ctx.input.uploadId) html = new TextDecoder().decode(await this.uploads.bytes(this.uploads.get(ctx.input.uploadId)!));
    if (html) return this.fromHtml(ctx, html, url);
    const text = String(ctx.input.text ?? "");
    ctx.source.text = clip(text);
    return this.withAi(ctx, "urlFallback", { kind: "page", sourceUrl: url, texts: [{ label: "page text", text: text.slice(0, 60_000) }] });
  }

  private async fromHtml(ctx: Ctx, html: string, url: string): Promise<{ recipe: PankoRecipe; method: Method }> {
    this.update(ctx.r.id, "extracting", "reading_structured_data", 0.3);
    const text = readableText(html, 30_000);
    ctx.source.title = pageTitle(html);
    ctx.source.text = clip(text);
    const og = pageImage(html);
    if (og) ctx.imageUrls.push(new URL(og, url).href);
    const structured = fromSchemaOrgWithMethod(html, url);
    if (structured && structured.recipe.ingredients.length && structured.recipe.steps.length) return structured;
    if (!ctx.options.ai) throw new JobFailure("not_a_recipe");
    if (!this.aiAllowed(ctx.user, "urlFallback")) throw new JobFailure("ai_not_allowed");
    return this.withAi(ctx, "urlFallback", { kind: "page", sourceUrl: url, texts: [{ label: "page title", text: ctx.source.title ?? "" }, { label: "page text", text }] });
  }

  private async fromText(ctx: Ctx, text: string): Promise<{ recipe: PankoRecipe; method: Method }> {
    ctx.source.text = clip(text);
    this.update(ctx.r.id, "extracting", "reading_structured_data", 0.2);
    const parsed = parseTextRecipe(text);
    if (hasIngredientsAndSteps(parsed)) {
      const recipe = {
        title: parsed.title.slice(0, 300) || t(jobLang(ctx.r), "import_untitled"),
        summary: parsed.summary,
        ingredients: toSections(splitLines(parsed.ingredientsText), "ingredients"),
        steps: toSections(splitLines(parsed.stepsText), "steps"),
        notes: parsed.notes,
        yield: parsed.servings > 0 ? { servings: parsed.servings, text: null } : null,
        source: { kind: "text" },
      } as unknown as PankoRecipe;
      // The local parser does not translate: if AI is available, it is used to honor the requested language only if the user is allowed to.
      return { recipe, method: "text-parser" };
    }
    if (!ctx.options.ai || !this.aiAllowed(ctx.user, "text")) throw new JobFailure(ctx.options.ai ? "ai_not_allowed" : "not_a_recipe");
    return this.withAi(ctx, "text", { kind: "text", sourceUrl: null, texts: [{ label: "text", text }] });
  }

  private async fromImages(ctx: Ctx, rows: UploadRow[]): Promise<{ recipe: PankoRecipe; method: Method }> {
    this.update(ctx.r.id, "extracting", "ocr", 0.2);
    const images: ExtractImage[] = [];
    for (const [i, row] of rows.entries()) images.push({ label: `photo ${i + 1}`, mime: row.mime, bytes: await this.uploads.bytes(row), url: this.uploads.presignGet(row) });
    return this.withAi(ctx, "image", { kind: "image", sourceUrl: null, texts: [], images });
  }

  private async fromFile(ctx: Ctx, row: UploadRow): Promise<{ recipe: PankoRecipe; method: Method }> {
    if (row.kind === "image") return this.fromImages(ctx, [row]);
    const bytes = await this.uploads.bytes(row);
    if (row.kind === "html") {
      const text = new TextDecoder().decode(bytes);
      if (row.mime === "text/html") return this.fromHtml(ctx, text, "https://archivo.invalid/");
      return this.fromText(ctx, text);
    }
    this.update(ctx.r.id, "extracting", "reading_structured_data", 0.2);
    return this.withAi(ctx, "file", { kind: "pdf", sourceUrl: null, texts: [], pdf: { bytes, url: this.uploads.presignGet(row) } });
  }

  private async fromVideo(ctx: Ctx): Promise<{ recipe: PankoRecipe; method: Method }> {
    const i = ctx.input;
    const url = normalizeUrl(String(i.url))!;
    const hasClient = !!(i.caption || i.transcript || i.audioUploadId || (i.frameUploadIds as string[] | undefined)?.length || i.thumbnailUploadId || i.title);
    // The server never downloads videos. Without client content only a YouTube link can be read, by Gemini.
    if (!hasClient) return this.fromYoutubeUrl(ctx, url);
    ctx.clientContent = true;
    this.update(ctx.r.id, "downloading", "reading_client_content", 0.1);
    const title: string | null = i.title ?? null;
    const author: string | null = i.author ?? null;
    const caption: string | null = i.caption ?? null;
    ctx.source.title = title;
    ctx.source.caption = clip(caption);
    let transcript: string | null = i.transcript ? String(i.transcript).replace(/^WEBVTT.*$|^\d\d:\d\d[:.\d\s\->]+$/gm, "").replace(/\n{2,}/g, "\n").trim() : null;
    if (!transcript && i.audioUploadId && this.transcriber) {
      this.charge(ctx.r, ["ai", "video"]);
      this.update(ctx.r.id, "transcribing", "transcribing_audio", 0.3);
      const row = this.uploads.get(i.audioUploadId)!;
      const heard = await this.transcriber.transcribe({ mime: row.mime, bytes: await this.uploads.bytes(row), url: this.uploads.presignGet(row) }, null).catch((e) => {
        throw new ProviderError((e as Error).message);
      });
      transcript = heard.text.trim() || null;
      ctx.source.language = heard.language;
    } else if (!transcript && i.audioUploadId) ctx.warnings.push(t(jobLang(ctx.r), "warn_no_transcriber"));
    ctx.source.transcript = clip(transcript);
    const images: ExtractImage[] = [];
    const frameIds = (i.frameUploadIds as string[] | undefined) ?? [];
    const times = (i.frameTimesSec as number[] | undefined) ?? [];
    for (const [n, id] of frameIds.entries()) {
      const row = this.uploads.get(id)!;
      const at = times[n];
      images.push({ label: `frame ${n + 1}${at !== undefined ? ` @ ${Math.floor(at / 60)}:${String(Math.floor(at % 60)).padStart(2, "0")}` : ""}`, mime: row.mime, bytes: await this.uploads.bytes(row), url: this.uploads.presignGet(row) });
    }
    const texts = [
      title ? { label: "video title", text: String(title) } : null,
      author ? { label: "author", text: String(author) } : null,
      caption ? { label: "description", text: String(caption) } : null,
      transcript ? { label: "transcript", text: transcript.slice(0, 100_000) } : null,
    ].filter((x): x is { label: string; text: string } => !!x);
    const full = !!transcript || images.length > 0;
    const res = await this.withAi(ctx, "video", { kind: full ? "video" : "video-description", sourceUrl: url.url, texts, images }, ["ai", "video"]);
    // Cover: the chosen frame or the client's thumbnail.
    const cover = res.coverFrame !== null && frameIds[res.coverFrame] ? frameIds[res.coverFrame] : (i.thumbnailUploadId ?? null);
    if (cover) ctx.coverUploadId = cover;
    const durationSec = i.durationSec;
    if (durationSec && res.recipe) res.recipe = { ...res.recipe, video: { ...(res.recipe.video ?? {}), url: url.url, platform: (i.platform ?? url.platform ?? "other") as never, durationSec } as never };
    return { recipe: res.recipe, method: full ? "video-full" : "video-description" };
  }

  /** YouTube link with nothing captured by a client: Gemini reads the public URL itself (low media resolution). */
  private async fromYoutubeUrl(ctx: Ctx, url: { url: string; platform?: string | null; videoId?: string | null }): Promise<{ recipe: PankoRecipe; method: Method }> {
    if (url.platform !== "youtube" || !this.youtubeReader) throw new JobFailure("video_import_unavailable");
    if (!ctx.options.ai) throw new JobFailure("not_a_recipe");
    let res: Awaited<ReturnType<ImportService["withAi"]>>;
    try {
      res = await this.withAi(ctx, "video", { kind: "video-url", sourceUrl: url.url, texts: [] }, ["ai", "video"], this.youtubeReader);
    } catch (e) {
      if (e instanceof SourceUnavailable) {
        this.refund(ctx.r);
        throw new JobFailure("video_unavailable", e.message);
      }
      throw e;
    }
    // The platform's thumbnail as the cover (an image, like a page's og:image; never the video).
    if (url.videoId) ctx.imageUrls.push(`https://i.ytimg.com/vi/${url.videoId}/hqdefault.jpg`);
    if (res.recipe) res.recipe = { ...res.recipe, video: { ...(res.recipe.video ?? {}), url: url.url, platform: "youtube" } as never };
    return { recipe: res.recipe, method: "video-gemini-url" };
  }

  /** Cheap AI → validate → (escalate to the strong one once). */
  private async withAi(
    ctx: Ctx,
    kind: "text" | "image" | "file" | "video" | "urlFallback",
    req: Partial<ExtractRequest> & Pick<ExtractRequest, "kind" | "sourceUrl">,
    quota: ("ai" | "video")[] = ["ai"],
    extractor: RecipeExtractor | null = this.extractor,
  ): Promise<{ recipe: PankoRecipe; method: Method; coverFrame: number | null }> {
    if (!ctx.options.ai && kind === "urlFallback") throw new JobFailure("not_a_recipe");
    if (!extractor || !this.aiAllowed(ctx.user, kind, extractor)) throw new JobFailure("ai_not_allowed");
    this.charge(ctx.r, quota);
    const full: ExtractRequest = {
      outputLanguage: ctx.r.locale,
      units: ctx.options.units,
      hint: ctx.options.hint,
      texts: [],
      images: [],
      pdf: null,
      draft: null,
      validationErrors: [],
      ...req,
    };
    let last: ExtractResult | null = null;
    let errors: string[] = [];
    for (const tier of ["cheap", "strong"] as const) {
      this.update(ctx.r.id, "extracting", tier === "cheap" ? "ai_extraction" : "ai_escalation", tier === "cheap" ? 0.5 : 0.7);
      try {
        last = await extractor.extract({ ...full, draft: tier === "strong" ? (last?.recipe ?? null) : null, validationErrors: errors }, tier);
      } catch (e) {
        const usage = (e as { usage?: ExtractResult["usage"] }).usage;
        if (usage) this.recordUsage(ctx.r, usage);
        if (e instanceof ExtractionInvalid) {
          errors = [e.message];
          continue;
        }
        if (e instanceof ProviderError) {
          this.s.log.warn(`IA: ${e.message}`);
          throw e;
        }
        throw e;
      }
      this.recordUsage(ctx.r, last.usage);
      if (last.sourceLanguage) ctx.source.language = last.sourceLanguage;
      if (!last.isRecipe || !last.recipe) throw new JobFailure("not_a_recipe");
      if (last.candidates?.length) ctx.warnings.push(t(jobLang(ctx.r), "warn_more_recipes", { titles: last.candidates.slice(0, 5).join(", ") }));
      const check = validateDraft(normalizeDraft(last.recipe, { language: ctx.r.locale }));
      if (check.ok) return { recipe: last.recipe, method: tier === "cheap" ? "ai-cheap" : "ai-strong", coverFrame: last.coverFrame };
      errors = check.errors;
    }
    throw new JobFailure("extraction_failed", errors.length ? errors.slice(0, 3).join("; ") : null);
  }

  private recordUsage(r: JobRow, u: ExtractResult["usage"]): void {
    this.s.db
      .query("INSERT INTO ai_usage (user_id, job_id, provider, model, input_tokens, output_tokens, cost_usd, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
      .run(r.user_id, r.id, u.provider, u.model, u.inputTokens, u.outputTokens, u.costUsd, this.s.now());
  }

  /** Downloads images (http/https, SSRF guard) to space blobs. For MCP's `create_recipe`/`update_recipe`. */
  async downloadImages(spaceId: string, urls: string[]): Promise<{ images: { hash: string; url: string }[]; warnings: string[] }> {
    // MCP tools answer in English, so their warnings do too.
    const ctx = { r: { space_id: spaceId, locale: "en" } as JobRow, warnings: [] as string[], imageUrls: urls } as unknown as Ctx;
    const images = await this.saveImages(ctx, { images: [] } as unknown as PankoRecipe);
    return { images: images as { hash: string; url: string }[], warnings: ctx.warnings };
  }

  /**
   * Photos the client uploaded itself (MCP `create_upload` with kind "image", then `image_upload_ids`): each upload is
   * completed, normalized like the clients' photos, stored as a space blob and deleted. Order kept (the first is the cover).
   */
  async storeUploadedImages(userId: string, spaceId: string, uploadIds: string[]): Promise<{ hash: string; width?: number; height?: number }[]> {
    const out: { hash: string; width?: number; height?: number }[] = [];
    for (const id of uploadIds) {
      await this.uploads.complete(userId, id);
      const row = this.uploads.requireReady(userId, id, ["image"]);
      const img = await this.storeImageBytes(spaceId, await this.uploads.bytes(row));
      if (!out.some((i) => i.hash === img.hash)) out.push(img);
      await this.uploads.remove(row);
    }
    return out;
  }

  /**
   * One photo's bytes (e.g. an upload) → normalized like the clients' photos and stored
   * as a space blob. Throws `HttpError` 415 when the bytes are not an image the blob store accepts.
   */
  async storeImageBytes(spaceId: string, bytes: Uint8Array): Promise<{ hash: string; width?: number; height?: number }> {
    const norm = await normalizeStoredImage(bytes);
    const hash = sha256Hex(norm.bytes);
    await this.s.blobs.put(hash, norm.bytes, null);
    this.s.blobs.link(spaceId, hash);
    const size = norm.width && norm.height ? { width: norm.width, height: norm.height } : imageSize(norm.bytes);
    return { hash, ...(size && size.width > 0 && size.height > 0 ? { width: size.width, height: size.height } : {}) };
  }

  /** Cover + up to 4 more images as space blobs (`images[] = [{hash, url}]`). */
  private async saveImages(ctx: Ctx, recipe: PankoRecipe): Promise<PankoRecipe["images"]> {
    const out: NonNullable<PankoRecipe["images"]> = [];
    const seen = new Set<string>();
    const add = async (original: Uint8Array, url: string | null) => {
      // Like the clients: JPEG ≤ 1600 px, quality 82, EXIF applied (a JPEG that already fits and weighs ≤ 500 KB stays as is).
      const norm = await normalizeStoredImage(original);
      const bytes = norm.bytes;
      const hash = sha256Hex(bytes);
      if (seen.has(hash)) return;
      try {
        await this.s.blobs.put(hash, bytes, null);
      } catch {
        ctx.warnings.push(url ? t(jobLang(ctx.r), "warn_image_unsupported_url", { url }) : t(jobLang(ctx.r), "warn_image_unsupported"));
        return;
      }
      this.s.blobs.link(ctx.r.space_id, hash);
      seen.add(hash);
      const size = norm.width && norm.height ? { width: norm.width, height: norm.height } : imageSize(bytes);
      out.push({ hash, ...(url ? { url } : {}), ...(size && size.width > 0 && size.height > 0 ? { width: size.width, height: size.height } : {}) });
    };
    if (ctx.coverUploadId) {
      const row = this.uploads.get(ctx.coverUploadId);
      if (row) await add(await this.uploads.bytes(row), null);
    }
    const urls = [...(recipe.images ?? []).map((i) => (i as { url?: string }).url).filter((u): u is string => !!u && /^https?:/.test(u)), ...ctx.imageUrls];
    // The same photo often comes several times in different sizes (JSON-LD + og:image, `-1200x800` crops): for each
    // group every variant is downloaded (max. 4) and the highest resolution one is kept.
    for (const group of groupImageUrls([...new Set(urls)])) {
      if (out.length >= 5) break;
      let best: { bytes: Uint8Array; url: string; area: number } | null = null;
      for (const url of group.slice(0, 4)) {
        try {
          const img = await safeFetch(url, {
            maxBytes: 15 * 1024 * 1024,
            timeoutMs: this.s.config.fetchTimeoutMs,
            accept: ["image/"],
            allowPrivate: this.s.config.allowPrivateFetch,
            fetchImpl: this.opts.fetchImpl,
            resolve: this.opts.resolve,
          });
          const size = imageSize(img.bytes);
          const area = size ? size.width * size.height : 0;
          if (!best || area > best.area || (area === best.area && img.bytes.length > best.bytes.length)) best = { bytes: img.bytes, url, area };
        } catch (e) {
          ctx.warnings.push(t(jobLang(ctx.r), "warn_image_download", { url, detail: (e as Error).message }));
        }
      }
      if (best) await add(best.bytes, best.url);
    }
    // Images with a hash already in the draft (e.g. from cache) are kept if they are still on disk.
    for (const i of recipe.images ?? []) {
      const h = (i as { hash?: string }).hash;
      if (h && !seen.has(h) && this.s.blobs.exists(h)) {
        this.s.blobs.link(ctx.r.space_id, h);
        seen.add(h);
        out.push(i);
      }
    }
    return out;
  }
}

interface Ctx {
  r: JobRow;
  user: UserRow;
  input: ImportRequest["input"];
  options: { ai: boolean; hint: string | null; force: boolean; save: boolean; units: Units; collectionIds?: string[] };
  warnings: string[];
  source: Source;
  imageUrls: string[];
  clientContent: boolean;
  coverUploadId?: string;
  signal?: AbortSignal;
}
