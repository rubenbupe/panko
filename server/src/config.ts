/** Server configuration from environment variables (AR §14). */

export interface Config {
  publicUrl: string;
  /**
   * Optional public base for MCP and its OAuth (e.g. `https://mcp.example.com/<token>`), for a server whose
   * PUBLIC_URL is only reachable on a private network. Requests on its host must carry its path (the token) and may
   * only reach MCP, OAuth and their `.well-known` metadata (mcp/gate.ts). Null → everything uses PUBLIC_URL.
   */
  mcpPublicUrl: string | null;
  port: number;
  dataDir: string;
  webDistDir: string | null;
  trustProxy: boolean;
  logLevel: "debug" | "info" | "warn" | "error";
  openSignup: boolean;
  adminEmails: string[];
  requireEmailVerification: boolean;
  passwordMinLength: number;
  smtp: { host: string; port: number; user: string | null; pass: string | null; secure: boolean; from: string } | null;
  syncMaxSkewMs: number;
  tombstoneTtlDays: number;
  blobMaxBytes: number;
  /** photos uploaded by clients (`PUT …/blobs/{hash}`): maximum longest side and size (clients resize them) */
  photoMaxSide: number;
  photoMaxBytes: number;
  uploadMaxBytes: number;
  uploadDailyBytes: number;
  s3: { endpoint: string; publicEndpoint: string; bucket: string; region: string; accessKey: string; secretKey: string } | null;
  sseMaxPerUser: number;
  aiProvider: "anthropic" | "gemini" | "fake" | "none";
  anthropicApiKey: string | null;
  aiModelCheap: string;
  aiModelStrong: string;
  aiEffortCheap: "low" | "medium" | "high";
  aiEffortStrong: "low" | "medium" | "high";
  geminiApiKey: string | null;
  geminiModelCheap: string;
  geminiModelStrong: string;
  /** Cutout cards with AI (AR §4.6): image model, on/off, per-account monthly images and approximate prices. */
  aiImage: {
    enabled: boolean;
    /** Gemini image model and its prices. */
    model: string;
    monthlyLimit: number | null;
    priceUsd: number | null;
    batchPriceUsd: number | null;
    batchPollSec: number;
    fakeDelayMs: number;
    /** OpenAI image model (used when `OPENAI_API_KEY` is set). `batch` = through OpenAI's Batch API at half price;
     * off = a batch runs as one-by-one requests on the server at the full price. */
    openai: { model: string; quality: "low" | "medium" | "high"; batch: boolean; priceUsd: number | null; batchPriceUsd: number | null };
    /** The image model every AI cutout goes to (`AI_IMAGE_PROVIDER`): gemini | openai. */
    provider: "gemini" | "openai";
  };
  openaiApiKey: string | null;
  sttProvider: "gemini" | "openai-compatible" | "none" | "fake";
  sttModel: string | null;
  sttBaseUrl: string | null;
  sttApiKey: string | null;
  aiPrices: Record<string, { in: number; out: number }>;
  aiAccessDefault: "allow" | "deny";
  quotaAiDaily: number | null;
  quotaVideoDaily: number | null;
  /** shared spaces each person can own (the personal one does not count); null = unlimited */
  spacesMaxPerUser: number | null;
  importConcurrency: number;
  videoConcurrency: number;
  importCacheTtlDays: number;
  fetchTimeoutMs: number;
  fetchMaxBytes: number;
  videoYoutubeGemini: "auto" | "off";
  videoMaxDurationSec: number;
  videoMaxFrames: number;
  feedPollIntervalMin: number;
  feedItemRetentionDays: number;
  /** Maximum number of items kept per source (the most recent ones). */
  feedItemsMaxPerSource: number;
  /** Grace period of the orphan blob sweep: a link newer than this is not deleted (AR §5.6). */
  blobGcGraceHours: number;
  /** How often orphan blobs and tombstones are swept. */
  gcIntervalMin: number;
  /** Maximum size of an export from another app (Paprika, Mela, Crouton… zip) uploaded for server-side import. */
  archiveMaxBytes: number;
  mcpEnabled: boolean;
  oauthAccessTtlSec: number;
  oauthRefreshTtlDays: number;
  /** `<TeamID>.<bundle id>` for apple-app-site-association; null → no iOS app is associated. */
  appleAppId: string | null;
  androidPackage: string;
  androidCertSha256: string[];
  webPush: { publicKey: string; privateKey: string; subject: string } | null;
  /** APNs token auth (AR §7.2). null → no iOS push; set only when the key file, key ID and team ID are all given. */
  apns: { keyFile: string; keyId: string; teamId: string; topic: string | null } | null;
  /** Silent push coalescing per device (AR §7.2). */
  pushDebounceMs: number;
  pushMinIntervalMs: number;
  /** Secret to sign local URLs (uploads in local mode); if missing, it is generated and stored in `meta`. */
  sessionSecret: string | null;
  /** Disables periodic tasks (tests). */
  disableTimers: boolean;
  /** Allows resolving private hosts in safeFetch (tests only). */
  allowPrivateFetch: boolean;
}

type Env = Record<string, string | undefined>;

const bool = (v: string | undefined, d: boolean) => (v === undefined || v === "" ? d : ["1", "true", "yes", "on"].includes(v.toLowerCase()));
const int = (v: string | undefined, d: number) => {
  if (v === undefined || v === "") return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : d;
};
const intOrNull = (v: string | undefined, d: number | null) => (v === undefined ? d : v.trim() === "" ? null : int(v, d ?? 0));
const str = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
/** A price in USD; empty = unknown (null: clients show only the count). */
const price = (v: string | undefined, d: number) => {
  if (v === undefined) return d;
  const n = Number(v);
  return v.trim() === "" || !Number.isFinite(n) || n < 0 ? null : n;
};

export function isPrivateHostUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return (
      h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".test") || h === "::1" ||
      /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^0\.0\.0\.0$/.test(h)
    );
  } catch {
    return false;
  }
}

export function loadConfig(env: Env = process.env): Config {
  const publicUrl = (str(env.PUBLIC_URL) ?? "http://localhost:8080").replace(/\/+$/, "");
  const mcpPublicUrl = str(env.MCP_PUBLIC_URL)?.replace(/\/+$/, "") ?? null;
  if (mcpPublicUrl) {
    let u: URL;
    try {
      u = new URL(mcpPublicUrl);
    } catch {
      throw new Error("MCP_PUBLIC_URL is not a valid URL");
    }
    if (u.protocol !== "https:" && !isPrivateHostUrl(mcpPublicUrl)) throw new Error("MCP_PUBLIC_URL must use https");
    if (u.search || u.hash) throw new Error("MCP_PUBLIC_URL can't have a query or fragment");
    if (u.host === new URL(publicUrl).host) throw new Error("MCP_PUBLIC_URL must use a different host than PUBLIC_URL");
  }
  const anthropicApiKey = str(env.ANTHROPIC_API_KEY);
  const geminiApiKey = str(env.GEMINI_API_KEY);
  const openaiApiKey = str(env.OPENAI_API_KEY);
  const openaiQuality = str(env.OPENAI_IMAGE_QUALITY) ?? "medium";
  if (!["low", "medium", "high"].includes(openaiQuality)) throw new Error(`invalid OPENAI_IMAGE_QUALITY: ${openaiQuality}`);
  const openaiBatch = bool(env.OPENAI_IMAGE_BATCH, false);
  const openaiPrice = price(env.OPENAI_IMAGE_PRICE_USD, 0.055);
  const imageProvider = str(env.AI_IMAGE_PROVIDER) ?? (geminiApiKey || !openaiApiKey ? "gemini" : "openai");
  if (!["gemini", "openai"].includes(imageProvider)) throw new Error(`invalid AI_IMAGE_PROVIDER: ${imageProvider}`);
  const aiProvider = (str(env.AI_PROVIDER) ?? (anthropicApiKey ? "anthropic" : geminiApiKey ? "gemini" : "none")) as Config["aiProvider"];
  if (!["anthropic", "gemini", "fake", "none"].includes(aiProvider)) throw new Error(`invalid AI_PROVIDER: ${aiProvider}`);
  if (aiProvider === "fake" && !isPrivateHostUrl(publicUrl)) {
    throw new Error("AI_PROVIDER=fake is only allowed with PUBLIC_URL on localhost or a private IP");
  }
  const sttProvider = (str(env.STT_PROVIDER) ?? (aiProvider === "fake" ? "fake" : geminiApiKey ? "gemini" : "none")) as Config["sttProvider"];
  let aiPrices: Config["aiPrices"] = {
    "claude-haiku-5-5": { in: 0.1, out: 0.5 },
    "claude-opus-5-5": { in: 4, out: 20 },
  };
  if (str(env.AI_PRICES_JSON)) {
    try {
      aiPrices = { ...aiPrices, ...(JSON.parse(env.AI_PRICES_JSON!) as Config["aiPrices"]) };
    } catch {
      throw new Error("AI_PRICES_JSON is not valid JSON");
    }
  }
  const smtpHost = str(env.SMTP_HOST);
  const s3Endpoint = str(env.S3_ENDPOINT);
  const s3 =
    s3Endpoint && str(env.S3_BUCKET) && str(env.S3_ACCESS_KEY) && str(env.S3_SECRET_KEY)
      ? {
          endpoint: s3Endpoint.replace(/\/+$/, ""),
          publicEndpoint: (str(env.S3_PUBLIC_ENDPOINT) ?? s3Endpoint).replace(/\/+$/, ""),
          bucket: env.S3_BUCKET!.trim(),
          region: str(env.S3_REGION) ?? "auto",
          accessKey: env.S3_ACCESS_KEY!.trim(),
          secretKey: env.S3_SECRET_KEY!.trim(),
        }
      : null;
  const vapidPublic = str(env.VAPID_PUBLIC_KEY);
  const vapidPrivate = str(env.VAPID_PRIVATE_KEY);
  return {
    publicUrl,
    mcpPublicUrl,
    port: int(env.PORT, 8080),
    dataDir: str(env.PANKO_DATA_DIR) ?? "/data",
    webDistDir: env.WEB_DIST_DIR === "" ? null : (str(env.WEB_DIST_DIR) ?? "/app/web"),
    trustProxy: bool(env.TRUST_PROXY, false),
    logLevel: (str(env.LOG_LEVEL) ?? "info") as Config["logLevel"],
    openSignup: bool(env.PANKO_OPEN_SIGNUP, false),
    adminEmails: (env.PANKO_ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    requireEmailVerification: bool(env.PANKO_REQUIRE_EMAIL_VERIFICATION, false),
    passwordMinLength: int(env.PASSWORD_MIN_LENGTH, 10),
    smtp: smtpHost
      ? {
          host: smtpHost,
          port: int(env.SMTP_PORT, 587),
          user: str(env.SMTP_USER),
          pass: str(env.SMTP_PASS),
          secure: bool(env.SMTP_SECURE, false),
          from: str(env.SMTP_FROM) ?? `Panko <no-reply@${new URL(publicUrl).hostname}>`,
        }
      : null,
    syncMaxSkewMs: int(env.SYNC_MAX_SKEW_MS, 300_000),
    tombstoneTtlDays: int(env.TOMBSTONE_TTL_DAYS, 90),
    blobMaxBytes: int(env.BLOB_MAX_BYTES, 15 * 1024 * 1024),
    photoMaxSide: int(env.PHOTO_MAX_SIDE, 1600),
    photoMaxBytes: int(env.PHOTO_MAX_BYTES, 2 * 1024 * 1024),
    uploadMaxBytes: int(env.UPLOAD_MAX_BYTES, 25 * 1024 * 1024),
    uploadDailyBytes: int(env.UPLOAD_DAILY_BYTES, 500 * 1024 * 1024),
    s3,
    sseMaxPerUser: int(env.SSE_MAX_PER_USER, 10),
    aiProvider,
    anthropicApiKey,
    aiModelCheap: str(env.AI_MODEL_CHEAP) ?? "claude-haiku-5-5",
    aiModelStrong: str(env.AI_MODEL_STRONG) ?? "claude-opus-5-5",
    aiEffortCheap: (str(env.AI_EFFORT_CHEAP) ?? "low") as Config["aiEffortCheap"],
    aiEffortStrong: (str(env.AI_EFFORT_STRONG) ?? "medium") as Config["aiEffortStrong"],
    geminiApiKey,
    geminiModelCheap: str(env.GEMINI_MODEL_CHEAP) ?? "gemini-flash-lite-latest",
    geminiModelStrong: str(env.GEMINI_MODEL_STRONG) ?? "gemini-flash-latest",
    aiImage: {
      enabled: bool(env.AI_IMAGE_ENABLED, true),
      model: str(env.GEMINI_MODEL_IMAGE) ?? "gemini-3.1-flash-image",
      monthlyLimit: intOrNull(env.AI_IMAGE_MONTHLY_LIMIT, 300),
      priceUsd: price(env.AI_IMAGE_PRICE_USD, 0.067),
      batchPriceUsd: price(env.AI_IMAGE_BATCH_PRICE_USD, 0.034),
      batchPollSec: int(env.AI_IMAGE_BATCH_POLL_SEC, 120),
      fakeDelayMs: int(env.AI_IMAGE_FAKE_DELAY_MS, 4000),
      openai: {
        model: str(env.OPENAI_MODEL_IMAGE) ?? "gpt-image-2.6-flare",
        quality: openaiQuality as Config["aiImage"]["openai"]["quality"],
        batch: openaiBatch,
        priceUsd: openaiPrice,
        // without the Batch API a batch costs what single images cost
        batchPriceUsd: openaiBatch ? price(env.OPENAI_IMAGE_BATCH_PRICE_USD, 0.028) : openaiPrice,
      },
      provider: imageProvider as Config["aiImage"]["provider"],
    },
    openaiApiKey,
    sttProvider,
    sttModel: str(env.STT_MODEL),
    sttBaseUrl: str(env.STT_BASE_URL),
    sttApiKey: str(env.STT_API_KEY),
    aiPrices,
    aiAccessDefault: str(env.AI_ACCESS_DEFAULT) === "allow" ? "allow" : "deny",
    quotaAiDaily: intOrNull(env.IMPORT_QUOTA_AI_DAILY, 50),
    quotaVideoDaily: intOrNull(env.IMPORT_QUOTA_VIDEO_DAILY, 15),
    spacesMaxPerUser: intOrNull(env.SPACES_MAX_PER_USER, 5),
    importConcurrency: int(env.IMPORT_CONCURRENCY, 2),
    videoConcurrency: int(env.VIDEO_CONCURRENCY, 1),
    importCacheTtlDays: int(env.IMPORT_CACHE_TTL_DAYS, 30),
    fetchTimeoutMs: int(env.FETCH_TIMEOUT_MS, 20_000),
    fetchMaxBytes: int(env.FETCH_MAX_BYTES, 10 * 1024 * 1024),
    videoYoutubeGemini: str(env.VIDEO_YOUTUBE_GEMINI) === "off" ? "off" : "auto",
    videoMaxDurationSec: int(env.VIDEO_MAX_DURATION_SEC, 1200),
    videoMaxFrames: int(env.VIDEO_MAX_FRAMES, 10),
    feedPollIntervalMin: int(env.FEED_POLL_INTERVAL_MIN, 30),
    feedItemRetentionDays: int(env.FEED_ITEM_RETENTION_DAYS, 90),
    feedItemsMaxPerSource: int(env.FEED_ITEMS_MAX_PER_SOURCE, 200),
    blobGcGraceHours: int(env.BLOB_GC_GRACE_HOURS, 24),
    gcIntervalMin: int(env.GC_INTERVAL_MIN, 360),
    archiveMaxBytes: int(env.ARCHIVE_MAX_BYTES, 512 * 1024 * 1024),
    mcpEnabled: bool(env.MCP_ENABLED, true),
    oauthAccessTtlSec: int(env.OAUTH_ACCESS_TTL_SEC, 3600),
    oauthRefreshTtlDays: int(env.OAUTH_REFRESH_TTL_DAYS, 30),
    appleAppId: str(env.APPLE_APP_ID) ?? null,
    androidPackage: str(env.ANDROID_PACKAGE) ?? "com.panko",
    androidCertSha256: (env.ANDROID_CERT_SHA256 ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    webPush: bool(env.WEB_PUSH_ENABLED, false) && vapidPublic && vapidPrivate ? { publicKey: vapidPublic, privateKey: vapidPrivate, subject: str(env.VAPID_SUBJECT) ?? `mailto:admin@${new URL(publicUrl).hostname}` } : null,
    apns:
      str(env.APNS_KEY_FILE) && str(env.APNS_KEY_ID) && str(env.APNS_TEAM_ID)
        ? { keyFile: str(env.APNS_KEY_FILE)!, keyId: str(env.APNS_KEY_ID)!, teamId: str(env.APNS_TEAM_ID)!, topic: str(env.APNS_TOPIC) }
        : null,
    pushDebounceMs: int(env.PUSH_DEBOUNCE_SEC, 10) * 1000,
    pushMinIntervalMs: int(env.PUSH_MIN_INTERVAL_SEC, 60) * 1000,
    sessionSecret: str(env.SESSION_SECRET),
    disableTimers: bool(env.PANKO_DISABLE_TIMERS, false),
    allowPrivateFetch: bool(env.PANKO_ALLOW_PRIVATE_FETCH, false),
  };
}
