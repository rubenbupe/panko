/**
 * Discover (AR §10): feed sources shared by the whole server, resolution of subscriptions (`feed` records
 * of a space), periodic polling with conditional requests and backoff, items and previews.
 */
import { discoverFeedLinks, looksLikeFeed, parseFeed, type ParsedFeed } from "@panko/core/feeds";
import { fromSchemaOrgWithMethod, hostWithoutWww, metaContent, pageImage, pageTitle } from "@panko/core/recipe";
import { feedItemId, feedItemStateId, uuidv7 } from "@panko/core/sync";
import type { UserRow } from "../accounts";
import { FetchError, MOBILE_UA, safeFetch, type Resolver } from "../import/safe-fetch";
import type { Services } from "../services";
import { msg } from "../i18n";
import { HttpError, parseJson } from "../util";

const FEED_MAX_BYTES = 5 * 1024 * 1024;
const FEED_ACCEPT = ["application/rss", "application/atom", "application/rdf", "application/xml", "text/xml", "application/feed", "text/html", "application/xhtml", "text/plain", "application/octet-stream"];
const RESOLUTION_TTL_MS = 24 * 3_600_000;
const RESOLUTION_RETRY_MS = 3_600_000;
const ERROR_STATUS_AFTER_MS = 7 * 86_400_000;
const MAX_BACKOFF_MS = 24 * 3_600_000;
const UNSUBSCRIBED_TTL_MS = 30 * 86_400_000;
const PREVIEW_TTL_MS = 7 * 86_400_000;

export interface SourceRow {
  id: string;
  url: string;
  title: string | null;
  site_url: string | null;
  icon_url: string | null;
  etag: string | null;
  last_modified: string | null;
  last_fetched_at: number | null;
  next_fetch_at: number;
  error_count: number;
  last_error: string | null;
  last_subscribed_at: number | null;
  first_error_at: number | null;
  created_at: number;
}

interface ItemRow {
  id: string;
  source_id: string;
  guid: string;
  url: string | null;
  title: string;
  summary: string | null;
  image_url: string | null;
  published_at: number | null;
  fetched_at: number;
}

export interface Resolved {
  feedUrl: string;
  title: string;
  siteUrl: string | null;
  iconUrl: string | null;
  feed: ParsedFeed;
  etag: string | null;
  lastModified: string | null;
}

export interface FeedItemJson {
  id: string;
  feedId: string;
  sourceId: string;
  feedTitle: string;
  title: string;
  summary: string;
  url: string | null;
  imageUrl: string | null;
  publishedAt: number | null;
  state: { read: boolean; saved: boolean; hidden: boolean };
}

export type ItemStateFilter = "unread" | "saved" | "hidden" | "all" | "visible";

export interface FeedPreview {
  isRecipe: boolean;
  title: string | null;
  imageUrl: string | null;
  totalTime: string | null;
  siteName: string | null;
}

/** Comparable feed URL: no fragment or whitespace, lowercase scheme and host. */
export function feedKey(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
}

/** What the user types: "blog.com" → "https://blog.com/". */
export function userFeedUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  return feedKey(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const unb64 = <T>(s: string): T | null => {
  try {
    return JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
};

export class FeedService {
  private pending = new Set<Promise<unknown>>();
  private inflight = new Set<string>();
  private stopped = false;

  constructor(
    readonly s: Services,
    private readonly opts: { fetchImpl?: typeof fetch; resolve?: Resolver; timeoutMs?: number } = {},
  ) {
    // When a `feed` record appears or changes, it is resolved in the background (AR §10).
    s.records.onWrite((spaceId, recs) => {
      for (const r of recs) if (r.type === "feed") this.track(this.reconcile(spaceId, r.id));
    });
  }

  private track(p: Promise<unknown>): void {
    const q = p.catch((e) => this.s.log.error("feeds", e)).finally(() => this.pending.delete(q));
    this.pending.add(q);
  }

  /** Waits for in-flight resolutions to finish (tests). */
  async idle(timeoutMs = 10_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (this.pending.size) {
      if (Date.now() > end) throw new Error("feeds idle timeout");
      await Promise.all([...this.pending]);
    }
  }

  stop(): void {
    this.stopped = true;
  }

  // ── Download and resolution ──

  private fetchOpts(extra: { headers?: Record<string, string>; ua?: string; accept?: string[] } = {}) {
    return {
      maxBytes: FEED_MAX_BYTES,
      timeoutMs: this.opts.timeoutMs ?? this.s.config.fetchTimeoutMs,
      accept: extra.accept ?? FEED_ACCEPT,
      userAgent: extra.ua ?? `Panko/1 (+${this.s.config.publicUrl})`,
      allowPrivate: this.s.config.allowPrivateFetch,
      fetchImpl: this.opts.fetchImpl,
      resolve: this.opts.resolve,
      headers: extra.headers,
      allowNotModified: true,
    };
  }

  /** Resolves what the user added (feed or blog website) to a parsed feed. 422 `not_a_feed` if there is no feed. */
  async resolve(raw: string): Promise<Resolved> {
    const url = userFeedUrl(raw);
    if (!url) throw new HttpError(400, "invalid_request", msg("invalid_url"));
    let page;
    try {
      page = await safeFetch(url, this.fetchOpts());
    } catch (e) {
      throw fetchHttpError(e);
    }
    const body = new TextDecoder().decode(page.bytes);
    if (looksLikeFeed(body)) {
      const feed = parseFeed(body);
      if (feed) return this.resolved(page.url, feed, null, undefined, page.headers);
    }
    for (const link of discoverFeedLinks(body, page.url).slice(0, 3)) {
      try {
        const f = await safeFetch(link, this.fetchOpts());
        const feed = parseFeed(new TextDecoder().decode(f.bytes));
        if (feed) return this.resolved(f.url, feed, page.url, body, f.headers);
      } catch {
        /* next link */
      }
    }
    throw new HttpError(422, "not_a_feed");
  }

  private resolved(feedUrl: string, feed: ParsedFeed, pageUrl: string | null, html: string | undefined, headers: Headers): Resolved {
    const siteUrl = absolute(feed.siteUrl, feedUrl) ?? (pageUrl ? origin(pageUrl) : origin(feedUrl));
    const icon = absolute(feed.iconUrl, feedUrl) ?? (html ? htmlIcon(html, pageUrl!) : null);
    return {
      feedUrl: feedKey(feedUrl) ?? feedUrl,
      title: feed.title || hostWithoutWww(siteUrl) || feedUrl,
      siteUrl,
      iconUrl: icon,
      feed,
      etag: headers.get("etag"),
      lastModified: headers.get("last-modified"),
    };
  }

  /** Cached resolution (positive 24 h, negative 1 h). */
  private async resolveCached(url: string): Promise<{ ok: true; r: Omit<Resolved, "feed"> & { feed: ParsedFeed | null } } | { ok: false; error: string }> {
    const key = userFeedUrl(url) ?? url;
    const t = this.s.now();
    const row = this.s.db
      .query<{ feed_url: string | null; title: string | null; site_url: string | null; icon_url: string | null; error: string | null; resolved_at: number }, [string]>(
        "SELECT * FROM feed_resolutions WHERE url = ?1",
      )
      .get(key);
    if (row && row.feed_url && t - row.resolved_at < RESOLUTION_TTL_MS)
      return { ok: true, r: { feedUrl: row.feed_url, title: row.title ?? "", siteUrl: row.site_url, iconUrl: row.icon_url, feed: null, etag: null, lastModified: null } };
    if (row && !row.feed_url && row.error && t - row.resolved_at < RESOLUTION_RETRY_MS) return { ok: false, error: row.error };
    try {
      const r = await this.resolve(url);
      this.s.db
        .query("INSERT INTO feed_resolutions (url, feed_url, title, site_url, icon_url, error, resolved_at) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6) ON CONFLICT(url) DO UPDATE SET feed_url = excluded.feed_url, title = excluded.title, site_url = excluded.site_url, icon_url = excluded.icon_url, error = NULL, resolved_at = excluded.resolved_at")
        .run(key, r.feedUrl, r.title, r.siteUrl, r.iconUrl, t);
      return { ok: true, r };
    } catch (e) {
      const msg = e instanceof HttpError ? e.code : (e as Error).message;
      this.s.db
        .query("INSERT INTO feed_resolutions (url, feed_url, error, resolved_at) VALUES (?1, NULL, ?2, ?3) ON CONFLICT(url) DO UPDATE SET feed_url = NULL, error = excluded.error, resolved_at = excluded.resolved_at")
        .run(key, msg, t);
      return { ok: false, error: msg };
    }
  }

  // ── Subscriptions (`feed` records) ──

  /** Checks a `feed` record and, if needed, resolves it and writes the server fields. */
  async reconcile(spaceId: string, recordId: string): Promise<void> {
    if (this.stopped) return;
    const key = `${spaceId}/${recordId}`;
    if (this.inflight.has(key)) return;
    const v = this.s.records.values(spaceId, "feed", recordId);
    if (!v || v.deleted === true || typeof v.url !== "string" || !v.url) return;
    const url = v.url;
    // Already resolved with this same url: nothing to do.
    const cached = this.s.db.query<{ feed_url: string | null }, [string]>("SELECT feed_url FROM feed_resolutions WHERE url = ?1").get(userFeedUrl(url) ?? url);
    if (v.sourceId && v.feedUrl && cached?.feed_url === v.feedUrl) return;
    if (v.sourceId && v.feedUrl && !cached && (feedKey(url) === v.feedUrl)) return;
    this.inflight.add(key);
    try {
      const res = await this.resolveCached(url);
      // It may have changed in the meantime.
      const now = this.s.records.values(spaceId, "feed", recordId);
      if (!now || now.deleted === true || now.url !== url) return;
      if (!res.ok) {
        this.writeServerFields(spaceId, recordId, now, { status: "error" });
        return;
      }
      const src = this.ensureSource(res.r.feedUrl, res.r);
      if (!src.last_fetched_at) await this.poll(src, res.r.feed ? { feed: res.r.feed, etag: res.r.etag, lastModified: res.r.lastModified } : null);
      const fresh = this.source(src.id)!;
      const values: Record<string, unknown> = {
        feedUrl: fresh.url,
        siteUrl: fresh.site_url ?? res.r.siteUrl,
        iconUrl: fresh.icon_url ?? res.r.iconUrl,
        sourceId: fresh.id,
        status: fresh.first_error_at && this.s.now() - fresh.first_error_at > ERROR_STATUS_AFTER_MS ? "error" : fresh.last_fetched_at ? "ok" : "pending",
      };
      if (!String(now.title ?? "").trim() && (fresh.title || res.r.title)) values.title = (fresh.title || res.r.title).slice(0, 300);
      this.writeServerFields(spaceId, recordId, now, values);
      this.s.db.query("UPDATE feed_sources SET last_subscribed_at = ?1 WHERE id = ?2").run(this.s.now(), fresh.id);
    } finally {
      this.inflight.delete(key);
    }
  }

  /** Writes only the fields that change (avoids loops with the write listener). */
  private writeServerFields(spaceId: string, id: string, current: Record<string, unknown>, values: Record<string, unknown>): void {
    const diff: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(values)) if (JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)) diff[k] = v;
    if (!Object.keys(diff).length) return;
    const res = this.s.records.write(spaceId, "feed", id, diff, { updatedBy: null });
    if (!res.ok) this.s.log.warn(`feeds: could not update ${spaceId}/${id}: ${res.rejection?.reason}`);
  }

  private source(id: string): SourceRow | null {
    return this.s.db.query<SourceRow, [string]>("SELECT * FROM feed_sources WHERE id = ?1").get(id);
  }

  ensureSource(feedUrl: string, meta: { title?: string | null; siteUrl?: string | null; iconUrl?: string | null }): SourceRow {
    const url = feedKey(feedUrl) ?? feedUrl;
    const prev = this.s.db.query<SourceRow, [string]>("SELECT * FROM feed_sources WHERE url = ?1").get(url);
    if (prev) return prev;
    const t = this.s.now();
    const id = uuidv7(t);
    this.s.db
      .query("INSERT INTO feed_sources (id, url, title, site_url, icon_url, next_fetch_at, last_subscribed_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)")
      .run(id, url, meta.title ?? null, meta.siteUrl ?? null, meta.iconUrl ?? null, t);
    return this.source(id)!;
  }

  /** Non-deleted `feed` records that follow a source (in any space). */
  subscribers(sourceId: string): { spaceId: string; id: string; values: Record<string, unknown> }[] {
    return this.s.db
      .query<{ space_id: string; id: string; fields: string }, [string]>(
        "SELECT space_id, id, fields FROM records WHERE type = 'feed' AND deleted = 0 AND json_extract(fields, '$.sourceId') = ?1",
      )
      .all(sourceId)
      .map((r) => ({ spaceId: r.space_id, id: r.id, values: parseJson(r.fields, {}) }));
  }

  // ── Polling ──

  /** Downloads (conditionally) and stores a source's items. `prefetched` avoids downloading again after resolving. */
  async poll(src: SourceRow, prefetched?: { feed: ParsedFeed; etag: string | null; lastModified: string | null } | null): Promise<{ ok: boolean; items: number; notModified?: boolean }> {
    const t = this.s.now();
    const interval = Math.max(1, this.s.config.feedPollIntervalMin) * 60_000;
    try {
      let feed = prefetched?.feed ?? null;
      let etag = prefetched ? prefetched.etag : src.etag;
      let lastModified = prefetched ? prefetched.lastModified : src.last_modified;
      if (!feed) {
        const headers: Record<string, string> = {};
        if (src.etag) headers["If-None-Match"] = src.etag;
        if (src.last_modified) headers["If-Modified-Since"] = src.last_modified;
        const res = await safeFetch(src.url, this.fetchOpts({ headers }));
        if (res.status === 304) {
          this.s.db
            .query("UPDATE feed_sources SET last_fetched_at = ?1, next_fetch_at = ?2, error_count = 0, first_error_at = NULL, last_error = NULL WHERE id = ?3")
            .run(t, t + interval, src.id);
          this.markSubscribers(src.id, "ok");
          return { ok: true, items: 0, notModified: true };
        }
        feed = parseFeed(new TextDecoder().decode(res.bytes));
        if (!feed) throw new Error("not_a_feed");
        etag = res.headers.get("etag");
        lastModified = res.headers.get("last-modified");
      }
      const n = this.storeItems(src.id, feed, t);
      this.s.db
        .query(
          `UPDATE feed_sources SET title = COALESCE(NULLIF(?1, ''), title), site_url = COALESCE(?2, site_url), icon_url = COALESCE(?3, icon_url),
             etag = ?4, last_modified = ?5, last_fetched_at = ?6, next_fetch_at = ?7, error_count = 0, first_error_at = NULL, last_error = NULL WHERE id = ?8`,
        )
        .run(feed.title, absolute(feed.siteUrl, src.url), absolute(feed.iconUrl, src.url), etag, lastModified, t, t + interval, src.id);
      this.markSubscribers(src.id, "ok");
      return { ok: true, items: n };
    } catch (e) {
      const count = src.error_count + 1;
      const firstError = src.first_error_at ?? t;
      const backoff = Math.min(MAX_BACKOFF_MS, interval * 2 ** Math.min(count, 10));
      this.s.db
        .query("UPDATE feed_sources SET error_count = ?1, first_error_at = ?2, last_error = ?3, next_fetch_at = ?4 WHERE id = ?5")
        .run(count, firstError, (e as Error).message.slice(0, 300), t + backoff, src.id);
      if (t - firstError > ERROR_STATUS_AFTER_MS) this.markSubscribers(src.id, "error");
      return { ok: false, items: 0 };
    }
  }

  private markSubscribers(sourceId: string, status: "ok" | "error"): void {
    const src = this.source(sourceId);
    for (const sub of this.subscribers(sourceId)) {
      const values: Record<string, unknown> = { status };
      if (src && !String(sub.values.title ?? "").trim() && src.title) values.title = src.title.slice(0, 300);
      if (src?.site_url && !sub.values.siteUrl) values.siteUrl = src.site_url;
      if (src?.icon_url && !sub.values.iconUrl) values.iconUrl = src.icon_url;
      this.writeServerFields(sub.spaceId, sub.id, sub.values, values);
    }
  }

  /** Inserts or updates items and trims: max N per source and nothing older than the retention period. */
  storeItems(sourceId: string, feed: ParsedFeed, t: number): number {
    const upsert = this.s.db.query(
      `INSERT INTO feed_items (id, source_id, guid, url, title, summary, image_url, published_at, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT(source_id, guid) DO UPDATE SET url = excluded.url, title = excluded.title, summary = excluded.summary,
         image_url = excluded.image_url, published_at = COALESCE(excluded.published_at, feed_items.published_at)`,
    );
    let n = 0;
    this.s.db.transaction(() => {
      for (const it of feed.items) {
        const guid = (it.id || it.link || "").trim();
        if (!guid || (!it.title && !it.link)) continue;
        const link = it.link ? absolute(it.link, this.source(sourceId)?.url ?? null) : null;
        upsert.run(feedItemId(sourceId, guid), sourceId, guid, link, (it.title || link || "").slice(0, 500), it.summary.slice(0, 500) || null, absolute(it.imageUrl, link), it.publishedAt, t);
        n++;
      }
      this.prune(sourceId, t);
    })();
    return n;
  }

  private prune(sourceId: string, t: number): void {
    const cutoff = t - this.s.config.feedItemRetentionDays * 86_400_000;
    this.s.db.query("DELETE FROM feed_items WHERE source_id = ?1 AND COALESCE(published_at, fetched_at) < ?2").run(sourceId, cutoff);
    this.s.db
      .query(
        `DELETE FROM feed_items WHERE source_id = ?1 AND id NOT IN (
           SELECT id FROM feed_items WHERE source_id = ?1 ORDER BY (published_at IS NULL), published_at DESC, fetched_at DESC, id LIMIT ?2)`,
      )
      .run(sourceId, this.s.config.feedItemsMaxPerSource);
  }

  /**
   * Periodic task: resolves pending subscriptions, polls due sources that have subscribers and deletes
   * sources without subscribers for 30 days.
   */
  async tick(maxPolls = 20): Promise<{ resolved: number; polled: number; removed: number }> {
    const t = this.s.now();
    let resolved = 0;
    const pendingRecs = this.s.db
      .query<{ space_id: string; id: string }, []>(
        "SELECT space_id, id FROM records WHERE type = 'feed' AND deleted = 0 AND json_extract(fields, '$.sourceId') IS NULL LIMIT 50",
      )
      .all();
    for (const r of pendingRecs) {
      if (this.stopped) break;
      await this.reconcile(r.space_id, r.id);
      resolved++;
    }
    let polled = 0;
    const due = this.s.db.query<SourceRow, [number]>("SELECT * FROM feed_sources WHERE next_fetch_at <= ?1 ORDER BY next_fetch_at LIMIT 200").all(t);
    for (const src of due) {
      if (this.stopped || polled >= maxPolls) break;
      if (!this.subscribers(src.id).length) {
        this.s.db.query("UPDATE feed_sources SET next_fetch_at = ?1 WHERE id = ?2").run(t + this.s.config.feedPollIntervalMin * 60_000, src.id);
        continue;
      }
      this.s.db.query("UPDATE feed_sources SET last_subscribed_at = ?1 WHERE id = ?2").run(t, src.id);
      await this.poll(src);
      polled++;
    }
    const stale = this.s.db
      .query<{ id: string }, [number]>("SELECT id FROM feed_sources WHERE COALESCE(last_subscribed_at, created_at) < ?1")
      .all(t - UNSUBSCRIBED_TTL_MS)
      .filter((s) => !this.subscribers(s.id).length);
    for (const s of stale) this.s.db.query("DELETE FROM feed_sources WHERE id = ?1").run(s.id);
    this.s.db.query("DELETE FROM feed_item_previews WHERE fetched_at < ?1").run(t - PREVIEW_TTL_MS);
    return { resolved, polled, removed: stale.length };
  }

  // ── Reading ──

  /** `GET /v1/spaces/{id}/feed-items` (AR §6.9). */
  listItems(user: UserRow, spaceId: string, q: { feedId?: string | null; state?: ItemStateFilter; cursor?: string | null; limit?: number }): { items: FeedItemJson[]; nextCursor: string | null } {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 100);
    const feeds = this.s.records.list(spaceId, "feed").filter((f) => typeof f.values.sourceId === "string");
    const bySource = new Map<string, { id: string; title: string }>();
    for (const f of feeds.sort((a, b) => Number(a.values.createdAt ?? 0) - Number(b.values.createdAt ?? 0) || a.id.localeCompare(b.id))) {
      const sid = f.values.sourceId as string;
      if (q.feedId && f.id !== q.feedId) continue;
      if (!bySource.has(sid)) bySource.set(sid, { id: f.id, title: String(f.values.title ?? "") });
    }
    if (!bySource.size) return { items: [], nextCursor: null };
    const states = new Map<string, { read: boolean; saved: boolean; hidden: boolean }>();
    if (user.personal_space_id)
      for (const st of this.s.records.list(user.personal_space_id, "feedItemState"))
        states.set(String(st.values.itemId), { read: st.values.read === true, saved: st.values.saved === true, hidden: st.values.hidden === true });
    const state = q.state ?? "visible";
    const keep = (s: { read: boolean; saved: boolean; hidden: boolean }) =>
      state === "all" ? true : state === "hidden" ? s.hidden : state === "saved" ? s.saved : state === "unread" ? !s.read && !s.hidden : !s.hidden;

    let after = q.cursor ? unb64<{ p: number | null; id: string }>(q.cursor) : null;
    if (q.cursor && !after) throw new HttpError(400, "invalid_request", msg("invalid_cursor"));
    const sources = JSON.stringify([...bySource.keys()]);
    const out: FeedItemJson[] = [];
    let exhausted = false;
    while (out.length <= limit && !exhausted) {
      const rows = this.pageRows(sources, after, 200);
      if (rows.length < 200) exhausted = true;
      for (const r of rows) {
        after = { p: r.published_at, id: r.id };
        const st = states.get(r.id) ?? { read: false, saved: false, hidden: false };
        if (!keep(st)) continue;
        const feed = bySource.get(r.source_id)!;
        out.push({
          id: r.id,
          feedId: feed.id,
          sourceId: r.source_id,
          feedTitle: feed.title,
          title: r.title,
          summary: r.summary ?? "",
          url: r.url,
          imageUrl: r.image_url,
          publishedAt: r.published_at,
          state: st,
        });
        if (out.length > limit) break;
      }
      if (!rows.length) break;
    }
    const more = out.length > limit;
    const items = out.slice(0, limit);
    const tail = items[items.length - 1];
    return { items, nextCursor: more && tail ? b64({ p: tail.publishedAt, id: tail.id }) : null };
  }

  /** Page sorted by `publishedAt` desc (nulls last) and `id`, with a keyset cursor. */
  private pageRows(sources: string, after: { p: number | null; id: string } | null, n: number): ItemRow[] {
    const base = "SELECT * FROM feed_items WHERE source_id IN (SELECT value FROM json_each(?1))";
    const order = " ORDER BY (published_at IS NULL), published_at DESC, id ASC LIMIT ?2";
    if (!after) return this.s.db.query<ItemRow, [string, number]>(base + order).all(sources, n);
    if (after.p === null)
      return this.s.db.query<ItemRow, [string, number, string]>(base + " AND published_at IS NULL AND id > ?3" + order).all(sources, n, after.id);
    return this.s.db
      .query<ItemRow, [string, number, number, string]>(base + " AND (published_at IS NULL OR published_at < ?3 OR (published_at = ?3 AND id > ?4))" + order)
      .all(sources, n, after.p, after.id);
  }

  /** Item visible to the user (its source is followed by some space they are a member of) or 404. */
  itemFor(user: UserRow, itemId: string): ItemRow & { spaceIds: string[] } {
    const item = this.s.db.query<ItemRow, [string]>("SELECT * FROM feed_items WHERE id = ?1").get(itemId);
    if (!item) throw new HttpError(404, "not_found");
    const spaces = new Set(this.s.db.query<{ space_id: string }, [string]>("SELECT space_id FROM memberships WHERE user_id = ?1").all(user.id).map((r) => r.space_id));
    const spaceIds = this.subscribers(item.source_id).map((s) => s.spaceId).filter((s) => spaces.has(s));
    if (!spaceIds.length) throw new HttpError(404, "not_found");
    return { ...item, spaceIds };
  }

  /** `GET /v1/feed-items/{id}/preview`: is the page a recipe? (schema.org; 7-day cache). */
  async preview(user: UserRow, itemId: string): Promise<FeedPreview> {
    const item = this.itemFor(user, itemId);
    const t = this.s.now();
    const hit = this.s.db.query<{ data: string; fetched_at: number }, [string]>("SELECT data, fetched_at FROM feed_item_previews WHERE item_id = ?1").get(itemId);
    if (hit && t - hit.fetched_at < PREVIEW_TTL_MS) return parseJson<FeedPreview>(hit.data, { isRecipe: false, title: null, imageUrl: null, totalTime: null, siteName: null });
    if (!item.url) return { isRecipe: false, title: item.title, imageUrl: item.image_url, totalTime: null, siteName: null };
    let page;
    try {
      page = await safeFetch(item.url, { ...this.fetchOpts({ ua: MOBILE_UA, accept: ["text/html", "application/xhtml", "text/plain"] }), maxBytes: this.s.config.fetchMaxBytes, allowNotModified: false });
    } catch (e) {
      throw fetchHttpError(e);
    }
    const html = new TextDecoder().decode(page.bytes);
    const structured = fromSchemaOrgWithMethod(html, page.url);
    const r = structured?.recipe;
    const isRecipe = !!r && r.ingredients.length > 0 && r.steps.length > 0;
    const img = (r?.images ?? []).map((i) => (i as { url?: string }).url).find((u): u is string => !!u) ?? absolute(pageImage(html), page.url) ?? item.image_url;
    const out: FeedPreview = {
      isRecipe,
      title: (isRecipe ? r!.title : null) || pageTitle(html) || item.title,
      imageUrl: img ?? null,
      totalTime: (isRecipe ? (r!.totalTime ?? null) : null) as string | null,
      siteName: metaContent(html, ["og:site_name", "application-name"]) || hostWithoutWww(page.url),
    };
    this.s.db
      .query("INSERT INTO feed_item_previews (item_id, data, fetched_at) VALUES (?1, ?2, ?3) ON CONFLICT(item_id) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at")
      .run(itemId, JSON.stringify(out), t);
    return out;
  }

  /** Marks an item as saved (and read) in the user's personal space. */
  markSaved(userId: string, itemId: string): void {
    const user = this.s.accounts.userById(userId);
    if (!user?.personal_space_id) return;
    const id = feedItemStateId(itemId);
    const prev = this.s.records.values(user.personal_space_id, "feedItemState", id);
    const values: Record<string, unknown> = prev && prev.deleted !== true ? { saved: true, read: true } : { itemId, saved: true, read: true, hidden: false, createdAt: this.s.now(), deleted: false };
    const res = this.s.records.write(user.personal_space_id, "feedItemState", id, values, { updatedBy: userId, personalSpaceId: user.personal_space_id });
    if (!res.ok) this.s.log.warn(`feeds: could not mark ${itemId} as saved: ${res.rejection?.reason}`);
  }
}

function fetchHttpError(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  if (e instanceof FetchError) {
    if (e.code === "blocked_url") return new HttpError(400, "blocked_url");
    if (e.code === "too_large") return new HttpError(422, "too_large");
    if (e.code === "timeout") return new HttpError(504, "timeout");
    return new HttpError(502, "fetch_failed", msg("fetch_failed_detail", { detail: e.message }));
  }
  return new HttpError(502, "fetch_failed");
}

function absolute(u: string | null | undefined, base: string | null): string | null {
  if (!u) return null;
  try {
    const r = new URL(u, base ?? undefined);
    return r.protocol === "http:" || r.protocol === "https:" ? r.href : null;
  } catch {
    return null;
  }
}

function origin(u: string): string | null {
  try {
    return new URL(u).origin + "/";
  } catch {
    return null;
  }
}

function htmlIcon(html: string, base: string): string | null {
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(m[1]!)?.[1]?.toLowerCase() ?? "";
    if (!/(^|\s)(apple-touch-icon|icon)(\s|$)/.test(rel)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1]!);
    const v = href?.[1] ?? href?.[2] ?? href?.[3];
    if (v) return absolute(v, base);
  }
  return null;
}
