/** Server service container: DB, stores, events, capabilities, periodic tasks. */
import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { referencedBlobs, type FieldMap, type StoredRecord } from "@panko/core/sync";
import { Accounts, type UserRow } from "./accounts";
import { BlobStore } from "./blobs";
import type { Config } from "./config";
import { getMeta, openDb, setMeta } from "./db/index";
import { EventHub } from "./events";
import { RateLimiter, Usage } from "./limits";
import { createMailer, type Mailer } from "./mail";
import { PushService, type ApnsTransport } from "./push";
import { RecordStore } from "./records";
import { makeLogger, now, parseJson, randomToken, type Logger } from "./util";

export interface Services {
  config: Config;
  db: Database;
  log: Logger;
  accounts: Accounts;
  records: RecordStore;
  blobs: BlobStore;
  events: EventHub;
  limiter: RateLimiter;
  usage: Usage;
  mailer: Mailer;
  /** Silent push to closed apps (APNs; AR §7.2). */
  push: PushService;
  /** Server key for signed URLs. */
  secret: string;
  /** Server clock (injectable in tests). */
  now(): number;
  capabilities(user: UserRow): Capabilities;
  aiEnabled(user: UserRow): { enabled: boolean; reason: Capabilities["ai"]["reason"] };
  aiLimit(user: UserRow): number | null;
  /** AI cutouts available to the user (AR §4.6). */
  aiImage(user: UserRow): { enabled: boolean; reason: Capabilities["cutout"]["reason"] };
  /** The image model AI cutouts go to (`AI_IMAGE_PROVIDER`), null when it isn't configured (AR §4.6). */
  imageModel(): ImageModelId | null;
  videoLimit(user: UserRow): number | null;
  /** Hooks added by other modules (import, MCP, feeds). */
  hooks: { onClose: (() => void)[]; tools: { videoTools: boolean } };
  gcTombstones(t?: number): number;
  gcBlobs(t?: number): { unlinked: number; deleted: number };
  close(): void;
}

export interface Capabilities {
  version: 1;
  fetchedAt: number;
  ttlSec: number;
  import: { structuredUrl: boolean };
  ai: {
    enabled: boolean;
    reason: "not_configured" | "denied_by_admin" | "disabled_by_default" | null;
    kinds: { text: boolean; urlFallback: boolean; image: boolean; file: boolean; video: boolean };
    quota: { ai: Quota; video: Quota };
  };
  mcp: { enabled: boolean; url: string | null };
  /** Cutout cards with AI (AR §4.6). */
  cutout: {
    ai: boolean;
    reason: "not_configured" | "ai_disabled" | null;
    /** Approximate USD per image (one by one / in a batch); null = unknown (clients show only the count). */
    priceUsd: number | null;
    batchPriceUsd: number | null;
    /** Images per calendar month (UTC). */
    quota: Quota;
  };
  push: { apns: boolean; fcm: boolean; webPush: boolean; vapidPublicKey: string | null };
}
export type ImageModelId = "gemini" | "openai";
type Quota = { limit: number | null; used: number; remaining: number | null; resetAt: number };

export function createServices(config: Config, opts: { db?: Database; mailer?: Mailer; log?: Logger; now?: () => number; apnsTransport?: ApnsTransport } = {}): Services {
  const log = opts.log ?? makeLogger(config.logLevel);
  const db = opts.db ?? openDb(join(config.dataDir, "panko.sqlite"));
  const accounts = new Accounts(db, config);
  const records = new RecordStore(db);
  const blobs = new BlobStore(db, config.dataDir, config.blobMaxBytes);
  const events = new EventHub({ maxPerUser: config.sseMaxPerUser });
  const usage = new Usage(db);
  const push = new PushService(config, db, events, log, opts.now ?? Date.now, opts.apnsTransport);
  let secret = config.sessionSecret ?? getMeta(db, "server_secret");
  if (!secret) {
    secret = randomToken("");
    setMeta(db, "server_secret", secret);
  }

  const aiEnabled = (u: UserRow) => {
    const configured = (config.aiProvider === "anthropic" && !!config.anthropicApiKey) || (config.aiProvider === "gemini" && !!config.geminiApiKey) || config.aiProvider === "fake";
    if (!configured) return { enabled: false, reason: "not_configured" as const };
    const access = u.ai_access !== "default" ? u.ai_access : accounts.isAdmin(u) ? "allow" : config.aiAccessDefault;
    if (access === "deny") return { enabled: false, reason: u.ai_access === "deny" ? ("denied_by_admin" as const) : ("disabled_by_default" as const) };
    if (config.requireEmailVerification && u.email_verified_at === null) return { enabled: false, reason: "disabled_by_default" as const };
    return { enabled: true, reason: null };
  };
  const imageModel = (): ImageModelId | null => {
    const id = config.aiImage.provider;
    if (!config.aiImage.enabled) return null;
    // the fake provider stands in for either
    if (config.aiProvider === "fake") return id;
    return (id === "openai" ? config.openaiApiKey : config.geminiApiKey) ? id : null;
  };
  const imagePrices = (id: ImageModelId) =>
    id === "openai"
      ? { priceUsd: config.aiImage.openai.priceUsd, batchPriceUsd: config.aiImage.openai.batchPriceUsd }
      : { priceUsd: config.aiImage.priceUsd, batchPriceUsd: config.aiImage.batchPriceUsd };
  const aiImage = (u: UserRow) => {
    if (!imageModel()) return { enabled: false, reason: "not_configured" as const };
    return aiEnabled(u).enabled ? { enabled: true, reason: null } : { enabled: false, reason: "ai_disabled" as const };
  };
  const aiLimit = (u: UserRow) => (u.ai_daily_limit_set ? u.ai_daily_limit : config.quotaAiDaily);
  const videoLimit = (u: UserRow) => (u.video_daily_limit_set ? u.video_daily_limit : config.quotaVideoDaily);

  const services: Services = {
    config,
    db,
    log,
    accounts,
    records,
    blobs,
    events,
    limiter: new RateLimiter(),
    usage,
    mailer: opts.mailer ?? createMailer(config, log),
    push,
    secret,
    now: opts.now ?? Date.now,
    aiEnabled,
    aiLimit,
    aiImage,
    imageModel,
    videoLimit,
    hooks: { onClose: [], tools: { videoTools: false } },
    capabilities(u) {
      const t = services.now();
      const ai = aiEnabled(u);
      const mcpOn = config.mcpEnabled && !(config.requireEmailVerification && u.email_verified_at === null);
      return {
        version: 1,
        fetchedAt: t,
        ttlSec: 3600,
        import: { structuredUrl: true },
        ai: {
          enabled: ai.enabled,
          reason: ai.reason,
          kinds: {
            text: ai.enabled,
            urlFallback: ai.enabled,
            image: ai.enabled,
            file: ai.enabled,
            video: ai.enabled,
          },
          quota: {
            ai: usage.quota(aiLimit(u), usage.used(u.id, "ai", t), t),
            video: usage.quota(videoLimit(u), usage.used(u.id, "video", t), t),
          },
        },
        mcp: { enabled: mcpOn, url: mcpOn ? `${config.publicUrl}/mcp` : null },
        cutout: (() => {
          const img = aiImage(u);
          return {
            ai: img.enabled,
            reason: img.reason,
            ...imagePrices(config.aiImage.provider),
            quota: usage.monthlyQuota(config.aiImage.monthlyLimit, usage.usedMonth(u.id, "ai_image", t), t),
          };
        })(),
        push: { apns: push.apnsAvailable, fcm: false, webPush: !!config.webPush, vapidPublicKey: config.webPush?.publicKey ?? null },
      };
    },
    gcTombstones(t = now()) {
      const limit = t - config.tombstoneTtlDays * 86_400_000;
      let purged = 0;
      const rows = db
        .query<{ space_id: string; type: string; id: string; seq: number; clocks: string }, []>("SELECT space_id, type, id, seq, clocks FROM records WHERE deleted = 1")
        .all();
      db.transaction(() => {
        for (const r of rows) {
          const t2 = parseJson<Record<string, string>>(r.clocks, {}).deleted;
          if (!t2 || Number(t2.slice(0, 13)) >= limit) continue;
          db.query("DELETE FROM records WHERE space_id = ?1 AND type = ?2 AND id = ?3").run(r.space_id, r.type, r.id);
          db.query("DELETE FROM recipes_fts WHERE space_id = ?1 AND id = ?2").run(r.space_id, r.id);
          db.query("UPDATE spaces SET gc_seq = MAX(gc_seq, ?1) WHERE id = ?2").run(r.seq, r.space_id);
          purged++;
        }
      })();
      return purged;
    },
    gcBlobs(t = services.now()) {
      const grace = config.blobGcGraceHours * 3_600_000;
      return blobs.gc((spaceId) => {
        // Every record still in the table counts, deleted ones too (trash): they can be restored
        // until the tombstone GC purges them, and their photos with them.
        const refs = new Set<string>();
        const rows = db.query<{ type: string; fields: string }, [string]>("SELECT type, fields FROM records WHERE space_id = ?1").all(spaceId);
        for (const r of rows) {
          const values = parseJson<Record<string, unknown>>(r.fields, {});
          const fields: FieldMap = {};
          for (const k of ["images", "steps", "cutouts"]) if (k in values) fields[k] = { v: values[k] as never, t: "" };
          for (const h of referencedBlobs({ type: r.type, fields })) refs.add(h);
        }
        // Recent import drafts (e.g. `save: false` not yet saved): their photos are kept during the grace period.
        const jobs = db
          .query<{ result: string | null }, [string, number]>("SELECT result FROM import_jobs WHERE space_id = ?1 AND result IS NOT NULL AND COALESCE(finished_at, updated_at) >= ?2")
          .all(spaceId, t - grace);
        for (const j of jobs) {
          const images = parseJson<{ recipe?: { images?: { hash?: unknown }[] } }>(j.result ?? "", {}).recipe?.images ?? [];
          for (const i of images) if (typeof i?.hash === "string") refs.add(i.hash);
        }
        return refs;
      }, t - grace);
    },
    close() {
      for (const f of services.hooks.onClose) f();
      push.close();
      events.closeAll();
      db.close();
    },
  };

  // `space` event to every member when the seq advances, and a silent push to their closed apps (AR §7.1–7.2).
  records.onWrite((spaceId: string, recs: StoredRecord[], originDeviceId: string | null) => {
    if (!recs.length) return;
    const space = records.getSpace(spaceId);
    if (!space) return;
    for (const userId of accounts.memberIds(spaceId)) events.sendSpace(userId, { spaceId, seq: space.seq, epoch: space.epoch });
    try {
      push.spaceChanged(spaceId, space.seq, originDeviceId);
    } catch (e) {
      log.error("Push scheduling failed", e);
    }
  });

  if (!config.disableTimers) {
    const gc = setInterval(() => {
      try {
        const n = services.gcTombstones();
        const b = services.gcBlobs();
        db.query("DELETE FROM idempotency WHERE created_at < ?1").run(now() - 86_400_000);
        log.info(`GC: ${n} tombstones purged, ${b.unlinked} links and ${b.deleted} orphan blobs removed`);
      } catch (e) {
        log.error("GC failed", e);
      }
    }, Math.max(1, config.gcIntervalMin) * 60_000);
    services.hooks.onClose.push(() => clearInterval(gc));
  }
  return services;
}
