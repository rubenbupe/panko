/** Discover (AR §10, §6.9): resolution, polling, items per space, per-user state, preview and import. */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { feedItemStateId } from "@panko/core/sync";
import { FeedService } from "../src/feeds/service";
import { createFeedService, feedModule } from "../src/feeds/routes";
import type { ImportService } from "../src/import/pipeline";
import { createImportService, importModule } from "../src/import/routes";
import { SHARED, makeServer, pngBytes, type Session, type TestServer } from "./helpers";

const RSS = readFileSync(join(SHARED, "fixtures", "feed-rss.xml"), "utf8");
const ATOM = readFileSync(join(SHARED, "fixtures", "feed-atom.xml"), "utf8");
const BLOG_HTML = `<!doctype html><html><head><title>Recipe Blog</title>
<link rel="alternate" type="application/atom+xml" href="/feed.atom"><link rel="icon" href="/favicon.png"></head><body>Hola</body></html>`;
const TARTA_HTML = `<!doctype html><html><head><title>Tarta de queso | Cocina Test</title><meta property="og:site_name" content="Cocina Test">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Tarta de queso al horno","totalTime":"PT1H10M",
"image":"https://www.cocinatest.com/img/tarta.jpg","recipeIngredient":["500 g de queso crema","4 huevos","200 g de azúcar"],
"recipeInstructions":[{"@type":"HowToStep","text":"Mezcla todo."},{"@type":"HowToStep","text":"Hornea 50 minutos a 200 °C."}]}</script></head><body></body></html>`;

type Page = { type: string; body: string | Uint8Array; status?: number; etag?: string };
let pages: Record<string, Page> = {};
let requests: { url: string; headers: Record<string, string> }[] = [];
const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  requests.push({ url: u, headers });
  const p = pages[u];
  if (!p) return new Response("no", { status: 404 });
  if (p.etag && headers["if-none-match"] === p.etag) return new Response(null, { status: 304 });
  return new Response(p.body as BodyInit, { status: p.status ?? 200, headers: { "Content-Type": p.type, ...(p.etag ? { ETag: p.etag } : {}) } });
}) as typeof fetch;
const fakeResolve = async () => ["93.184.216.34"];

const hlc = (t = Date.now()) => `${t}-0000-aaaaaaaaaaaaaaaa`;
const feedChange = (id: string, url: string, title = "", t = hlc()) => ({
  type: "feed",
  id,
  fields: { url: { v: url, t }, title: { v: title, t }, createdAt: { v: 1764900000000, t }, deleted: { v: false, t } },
});
const stateChange = (itemId: string, f: { read?: boolean; saved?: boolean; hidden?: boolean }, t = hlc()) => ({
  type: "feedItemState",
  id: feedItemStateId(itemId),
  fields: {
    itemId: { v: itemId, t },
    read: { v: f.read ?? false, t },
    saved: { v: f.saved ?? false, t },
    hidden: { v: f.hidden ?? false, t },
    createdAt: { v: 1764900000000, t },
    deleted: { v: false, t },
  },
});
const F1 = "0b9f6a3e-2c1d-4e5f-8a7b-000000000001";
const F2 = "0b9f6a3e-2c1d-4e5f-8a7b-000000000002";
const F3 = "0b9f6a3e-2c1d-4e5f-8a7b-000000000003";

let srv: TestServer;
let feeds: FeedService;
let imp: ImportService;
afterEach(() => srv?.close());

async function setup(): Promise<{ ana: Session; luis: Session; space: string }> {
  pages = {
    "https://www.cocinatest.com/feed/": { type: "application/rss+xml", body: RSS, etag: '"v1"' },
    "https://recipeblog.example/": { type: "text/html", body: BLOG_HTML },
    "https://recipeblog.example/feed.atom": { type: "application/atom+xml", body: ATOM },
    "https://www.cocinatest.com/tarta": { type: "text/html", body: TARTA_HTML },
    "https://www.cocinatest.com/lentejas": { type: "text/html", body: "<html><head><title>Lentejas</title></head><body>Hoy no hay receta, solo una historia.</body></html>" },
    "https://www.cocinatest.com/img/tarta.jpg": { type: "image/png", body: pngBytes(3) },
  };
  requests = [];
  srv = makeServer(
    // Huge retention by default: fixtures have fixed dates and tests must not expire over time.
    { AI_PROVIDER: "fake", PANKO_OPEN_SIGNUP: "true", FEED_ITEM_RETENTION_DAYS: "100000" },
    {
      modules: (s) => {
        imp = createImportService(s, { fetchImpl: fakeFetch, resolve: fakeResolve, timeoutMs: 5_000 });
        feeds = createFeedService(s, { fetchImpl: fakeFetch, resolve: fakeResolve });
        return [importModule(imp), feedModule(feeds, imp)];
      },
    },
  );
  const ana = await srv.register("ana@panko.test", { locale: "es-ES" });
  const luis = await srv.register("luis@panko.test", { locale: "es-ES" });
  return { ana, luis, space: ana.user.personalSpaceId };
}

async function push(token: string, spaceId: string, changes: unknown[]) {
  const r = await srv.req("POST", `/v1/spaces/${spaceId}/sync`, { token, body: { cursor: 0, epoch: null, changes } });
  expect(r.status).toBe(200);
  expect(r.body.rejected).toEqual([]);
  await feeds.idle();
  return r.body;
}

describe("Discover", () => {
  test("resolve: direct feed, website with <link rel=alternate> and 422 not_a_feed", async () => {
    const { ana } = await setup();
    const direct = await srv.req("POST", "/v1/feeds/resolve", { token: ana.token, body: { url: "https://www.cocinatest.com/feed/" } });
    expect(direct.status).toBe(200);
    expect(direct.body).toMatchObject({ feedUrl: "https://www.cocinatest.com/feed/", title: "Cocina Test & Co", siteUrl: "https://www.cocinatest.com/" });
    expect(direct.body.preview.map((p: any) => p.title)).toEqual(["Lentejas con chorizo", "Tarta de queso al horno", "Sin imagen"]);
    const site = await srv.req("POST", "/v1/feeds/resolve", { token: ana.token, body: { url: "recipeblog.example" } });
    expect(site.body).toMatchObject({ feedUrl: "https://recipeblog.example/feed.atom", title: "Recipe Blog", siteUrl: "https://recipeblog.example/" });
    const none = await srv.req("POST", "/v1/feeds/resolve", { token: ana.token, body: { url: "https://www.cocinatest.com/lentejas" } });
    expect([none.status, none.body.error.code]).toEqual([422, "not_a_feed"]);
    expect((await srv.req("POST", "/v1/feeds/resolve", { body: { url: "https://x.example" } })).status).toBe(401);
  });

  test("subscription: the server resolves the feed record, polls once per source and lists the items", async () => {
    const { ana, luis, space } = await setup();
    await push(ana.token, space, [feedChange(F1, "https://www.cocinatest.com/feed/"), feedChange(F2, "https://recipeblog.example", "Mi blog")]);
    const rec = await srv.req("GET", `/v1/spaces/${space}/records/feed/${F1}`, { token: ana.token });
    const v = Object.fromEntries(Object.entries(rec.body.fields).map(([k, f]: any) => [k, f.v]));
    expect(v).toMatchObject({ url: "https://www.cocinatest.com/feed/", feedUrl: "https://www.cocinatest.com/feed/", title: "Cocina Test & Co", status: "ok", siteUrl: "https://www.cocinatest.com/" });
    expect(typeof v.sourceId).toBe("string");
    const rec2 = await srv.req("GET", `/v1/spaces/${space}/records/feed/${F2}`, { token: ana.token });
    expect(rec2.body.fields.title.v).toBe("Mi blog"); // the user's title is not overwritten
    expect(rec2.body.fields.iconUrl.v).toBe("https://recipeblog.example/favicon.png");

    // Luis follows the same feed in his space: same source, not downloaded again.
    const before = requests.filter((r) => r.url === "https://www.cocinatest.com/feed/").length;
    await push(luis.token, luis.user.personalSpaceId, [feedChange(F3, "https://www.cocinatest.com/feed/")]);
    expect(requests.filter((r) => r.url === "https://www.cocinatest.com/feed/").length).toBe(before);
    const recL = await srv.req("GET", `/v1/spaces/${luis.user.personalSpaceId}/records/feed/${F3}`, { token: luis.token });
    expect(recL.body.fields.sourceId.v).toBe(v.sourceId);

    const list = await srv.req("GET", `/v1/spaces/${space}/feed-items`, { token: ana.token });
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: any) => i.title)).toEqual(["Lentejas con chorizo", "Tarta de queso al horno", "Banana Bread", "Pad Thai", "Sin imagen"]);
    expect(list.body.items[0]).toMatchObject({ feedId: F1, feedTitle: "Cocina Test & Co", url: "https://www.cocinatest.com/lentejas", imageUrl: "https://www.cocinatest.com/img/lentejas.jpg", state: { read: false, saved: false, hidden: false } });
    // Cursor pagination.
    const p1 = await srv.req("GET", `/v1/spaces/${space}/feed-items?limit=2`, { token: ana.token });
    expect(p1.body.items).toHaveLength(2);
    const p2 = await srv.req("GET", `/v1/spaces/${space}/feed-items?limit=2&cursor=${p1.body.nextCursor}`, { token: ana.token });
    const p3 = await srv.req("GET", `/v1/spaces/${space}/feed-items?limit=2&cursor=${p2.body.nextCursor}`, { token: ana.token });
    expect([...p1.body.items, ...p2.body.items, ...p3.body.items].map((i: any) => i.id)).toEqual(list.body.items.map((i: any) => i.id));
    expect(p3.body.nextCursor).toBeNull();
    // Per feed.
    const only = await srv.req("GET", `/v1/spaces/${space}/feed-items?feedId=${F2}`, { token: ana.token });
    expect(only.body.items.map((i: any) => i.title)).toEqual(["Banana Bread", "Pad Thai"]);
    // Another user does not see the items of Ana's space.
    expect((await srv.req("GET", `/v1/spaces/${space}/feed-items`, { token: luis.token })).status).toBe(404);

    // Per-user state (feedItemState in the personal space): hidden, saved, read.
    const [lentejas, tarta, banana] = list.body.items;
    await push(ana.token, space, [stateChange(lentejas.id, { hidden: true }), stateChange(tarta.id, { saved: true, read: true }), stateChange(banana.id, { read: true })]);
    const vis = await srv.req("GET", `/v1/spaces/${space}/feed-items`, { token: ana.token });
    expect(vis.body.items.map((i: any) => i.title)).toEqual(["Tarta de queso al horno", "Banana Bread", "Pad Thai", "Sin imagen"]);
    expect((await srv.req("GET", `/v1/spaces/${space}/feed-items?state=unread`, { token: ana.token })).body.items.map((i: any) => i.title)).toEqual(["Pad Thai", "Sin imagen"]);
    expect((await srv.req("GET", `/v1/spaces/${space}/feed-items?state=saved`, { token: ana.token })).body.items.map((i: any) => i.title)).toEqual(["Tarta de queso al horno"]);
    expect((await srv.req("GET", `/v1/spaces/${space}/feed-items?state=hidden`, { token: ana.token })).body.items.map((i: any) => i.title)).toEqual(["Lentejas con chorizo"]);
    expect((await srv.req("GET", `/v1/spaces/${space}/feed-items?state=all`, { token: ana.token })).body.items).toHaveLength(5);
    expect((await srv.req("GET", `/v1/spaces/${space}/feed-items?state=raro`, { token: ana.token })).status).toBe(400);
    // Ana's state does not affect Luis.
    const luisList = await srv.req("GET", `/v1/spaces/${luis.user.personalSpaceId}/feed-items?state=unread`, { token: luis.token });
    expect(luisList.body.items).toHaveLength(3);

    // Deleting the subscription removes it from the list.
    await push(ana.token, space, [{ type: "feed", id: F2, fields: { deleted: { v: true, t: hlc(Date.now() + 1000) } } }]);
    expect((await srv.req("GET", `/v1/spaces/${space}/feed-items?state=all`, { token: ana.token })).body.items).toHaveLength(3);
  });

  test("polling: conditional (304), new items, backoff, error status after 7 days and cleanup", async () => {
    const { ana, space } = await setup();
    await push(ana.token, space, [feedChange(F1, "https://www.cocinatest.com/feed/")]);
    const src = srv.services.db.query<any, []>("SELECT * FROM feed_sources").get()!;
    expect(src.etag).toBe('"v1"');
    // No changes: 304 with If-None-Match.
    let t = Date.now() + 31 * 60_000;
    srv.setNow(t);
    expect(await feeds.tick()).toMatchObject({ polled: 1 });
    expect(requests.at(-1)!.headers["if-none-match"]).toBe('"v1"');
    // New item.
    pages["https://www.cocinatest.com/feed/"] = { type: "application/rss+xml", etag: '"v2"', body: RSS.replace("<item>", `<item><title>Gazpacho</title><link>https://www.cocinatest.com/gazpacho</link><guid>g-1</guid><pubDate>Wed, 02 Dec 2026 10:00:00 GMT</pubDate></item><item>`) };
    t += 31 * 60_000;
    srv.setNow(t);
    await feeds.tick();
    const items = await srv.req("GET", `/v1/spaces/${space}/feed-items`, { token: ana.token });
    expect(items.body.items[0].title).toBe("Gazpacho");
    // Errors: exponential backoff and, after 7 days of failures, error status on the record.
    delete pages["https://www.cocinatest.com/feed/"];
    t += 31 * 60_000;
    srv.setNow(t);
    await feeds.tick();
    let row = srv.services.db.query<any, []>("SELECT * FROM feed_sources").get()!;
    expect(row.error_count).toBe(1);
    expect(row.next_fetch_at).toBe(t + 60 * 60_000);
    t += 8 * 86_400_000;
    srv.setNow(t);
    await feeds.tick();
    await feeds.idle();
    row = srv.services.db.query<any, []>("SELECT * FROM feed_sources").get()!;
    expect(row.error_count).toBe(2);
    const rec = await srv.req("GET", `/v1/spaces/${space}/records/feed/${F1}`, { token: ana.token });
    expect(rec.body.fields.status.v).toBe("error");
    // No subscribers for 30 days: the source (and its items) are deleted.
    await push(ana.token, space, [{ type: "feed", id: F1, fields: { deleted: { v: true, t: hlc(t + 1000) } } }]);
    t += 31 * 86_400_000;
    srv.setNow(t);
    expect((await feeds.tick()).removed).toBe(1);
    expect(srv.services.db.query<any, []>("SELECT COUNT(*) AS n FROM feed_items").get()!.n).toBe(0);
  });

  test("retention: max per source and age", async () => {
    const { ana, space } = await setup();
    const items = Array.from({ length: 8 }, (_, i) => `<item><title>Receta ${i}</title><link>https://blog.example/${i}</link><pubDate>${new Date(Date.UTC(2026, 10, 20 + i)).toUTCString()}</pubDate></item>`).join("");
    pages["https://blog.example/feed"] = { type: "application/rss+xml", body: `<rss><channel><title>Blog</title><link>https://blog.example/</link>${items}<item><title>Muy antigua</title><link>https://blog.example/old</link><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate></item></channel></rss>` };
    srv.services.config.feedItemsMaxPerSource = 5;
    srv.services.config.feedItemRetentionDays = Math.floor((Date.now() - Date.UTC(2025, 0, 1)) / 86_400_000);
    await push(ana.token, space, [feedChange(F1, "https://blog.example/feed")]);
    const list = await srv.req("GET", `/v1/spaces/${space}/feed-items`, { token: ana.token });
    expect(list.body.items.map((i: any) => i.title)).toEqual(["Receta 7", "Receta 6", "Receta 5", "Receta 4", "Receta 3"]);
  });

  test("feed that is not a feed: error status and no retry loop", async () => {
    const { ana, space } = await setup();
    await push(ana.token, space, [feedChange(F1, "https://www.cocinatest.com/lentejas")]);
    const rec = await srv.req("GET", `/v1/spaces/${space}/records/feed/${F1}`, { token: ana.token });
    expect(rec.body.fields.status.v).toBe("error");
    expect(rec.body.fields.sourceId.v).toBeNull();
    const n = requests.length;
    await feeds.tick();
    expect(requests.length).toBe(n); // 1 h negative cache
  });

  test("preview (schema.org) and import of an item as a recipe", async () => {
    const { ana, luis, space } = await setup();
    await push(ana.token, space, [feedChange(F1, "https://www.cocinatest.com/feed/")]);
    const list = await srv.req("GET", `/v1/spaces/${space}/feed-items`, { token: ana.token });
    const tarta = list.body.items.find((i: any) => i.title === "Tarta de queso al horno");
    const lentejas = list.body.items.find((i: any) => i.title === "Lentejas con chorizo");
    const pv = await srv.req("GET", `/v1/feed-items/${tarta.id}/preview`, { token: ana.token });
    expect(pv.body).toEqual({ isRecipe: true, title: "Tarta de queso al horno", imageUrl: "https://www.cocinatest.com/img/tarta.jpg", totalTime: "PT1H10M", siteName: "Cocina Test" });
    const n = requests.length;
    await srv.req("GET", `/v1/feed-items/${tarta.id}/preview`, { token: ana.token });
    expect(requests.length).toBe(n); // cached
    expect((await srv.req("GET", `/v1/feed-items/${lentejas.id}/preview`, { token: ana.token })).body.isRecipe).toBe(false);
    // Luis does not follow that feed: 404.
    expect((await srv.req("GET", `/v1/feed-items/${tarta.id}/preview`, { token: luis.token })).status).toBe(404);

    const job = await srv.req("POST", `/v1/feed-items/${tarta.id}/import`, { token: ana.token, body: { locale: "es-ES" } });
    expect(job.status).toBe(202);
    expect(job.body.input).toMatchObject({ kind: "url", url: "https://www.cocinatest.com/tarta" });
    await imp.idle();
    const done = await srv.req("GET", `/v1/imports/${job.body.id}`, { token: ana.token });
    expect(done.body.status).toBe("done");
    expect(done.body.result.recipeId).toBeString();
    const recipe = await srv.req("GET", `/v1/spaces/${space}/records/recipe/${done.body.result.recipeId}`, { token: ana.token });
    expect(recipe.body.fields.title.v).toBe("Tarta de queso al horno");
    const saved = await srv.req("GET", `/v1/spaces/${space}/feed-items?state=saved`, { token: ana.token });
    expect(saved.body.items.map((i: any) => [i.title, i.state])).toEqual([["Tarta de queso al horno", { read: true, saved: true, hidden: false }]]);
  });
});
