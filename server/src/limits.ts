/** In-memory rate limits (AR §3.4, §13) and daily AI/video quotas (AR §6.6). */
import type { Database } from "bun:sqlite";
import { HttpError, nextUtcDay, nextUtcMonth, utcDay, utcMonth } from "./util";

export class RateLimiter {
  private hits = new Map<string, number[]>();

  /** Records an attempt; throws 429 if `max` is exceeded within `windowMs`. */
  hit(key: string, max: number, windowMs: number, now = Date.now()): void {
    const list = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (list.length >= max) {
      const retry = Math.max(1, Math.ceil((list[0]! + windowMs - now) / 1000));
      this.hits.set(key, list);
      throw new HttpError(429, "rate_limited", undefined, { retryAfter: retry }, { "Retry-After": String(retry) });
    }
    list.push(now);
    this.hits.set(key, list);
  }

  /** Checks without recording. */
  check(key: string, max: number, windowMs: number, now = Date.now()): void {
    const list = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (list.length >= max) {
      const retry = Math.max(1, Math.ceil((list[0]! + windowMs - now) / 1000));
      throw new HttpError(429, "rate_limited", undefined, { retryAfter: retry }, { "Retry-After": String(retry) });
    }
  }

  record(key: string, now = Date.now()): void {
    const list = this.hits.get(key) ?? [];
    list.push(now);
    this.hits.set(key, list);
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  clear(): void {
    this.hits.clear();
  }
}

export type QuotaKind = "ai" | "video" | "upload_bytes";
/** Counted per UTC month (the row's `day` holds `YYYY-MM`). */
export type MonthlyKind = "ai_image";

export class Usage {
  constructor(private readonly db: Database) {}

  used(userId: string, kind: QuotaKind, t = Date.now()): number {
    return this.db.query<{ count: number }, [string, string, string]>("SELECT count FROM usage_counters WHERE user_id = ?1 AND day = ?2 AND kind = ?3").get(userId, utcDay(t), kind)?.count ?? 0;
  }

  add(userId: string, kind: QuotaKind, n: number, t = Date.now()): void {
    this.db
      .query("INSERT INTO usage_counters (user_id, day, kind, count) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(user_id, day, kind) DO UPDATE SET count = MAX(0, count + excluded.count)")
      .run(userId, utcDay(t), kind, n);
  }

  usedMonth(userId: string, kind: MonthlyKind, t = Date.now()): number {
    return this.db.query<{ count: number }, [string, string, string]>("SELECT count FROM usage_counters WHERE user_id = ?1 AND day = ?2 AND kind = ?3").get(userId, utcMonth(t), kind)?.count ?? 0;
  }

  addMonth(userId: string, kind: MonthlyKind, n: number, t = Date.now()): void {
    this.db
      .query("INSERT INTO usage_counters (user_id, day, kind, count) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(user_id, day, kind) DO UPDATE SET count = MAX(0, count + excluded.count)")
      .run(userId, utcMonth(t), kind, n);
  }

  monthlyQuota(limit: number | null, used: number, t = Date.now()) {
    return { limit, used, remaining: limit === null ? null : Math.max(0, limit - used), resetAt: nextUtcMonth(t) };
  }

  quota(limit: number | null, used: number, t = Date.now()) {
    return { limit, used, remaining: limit === null ? null : Math.max(0, limit - used), resetAt: nextUtcDay(t) };
  }
}
