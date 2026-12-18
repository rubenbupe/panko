/**
 * Server-backed Discover (AR §10, §6.9). Subscriptions are `feed` records in the active space (the server resolves
 * and polls them); items come from `GET /v1/spaces/{id}/feed-items` and the latest 300 per space are cached for
 * offline viewing; the read/saved/hidden state is a `feedItemState` record in the personal space (offline-first:
 * applied locally right away and synced). "Save to recipes" = importing the URL.
 */
import { feedItemStateId, uuidv4, type ImportJob } from "../core";
import { api } from "./api";
import { kvGet, kvSet } from "./db";
import { importLocale } from "./imports";
import { getSession } from "./session";
import { list, raw, write } from "./store";

export type FeedItemState = { read: boolean; saved: boolean; hidden: boolean };
export type FeedItem = {
	id: string;
	feedId: string;
	sourceId: string;
	feedTitle?: string;
	title: string;
	summary: string;
	url: string | null;
	imageUrl: string | null;
	publishedAt: number | null;
	state: FeedItemState;
};
export type FeedPreview = { isRecipe: boolean; title: string | null; imageUrl: string | null; totalTime: string | null; siteName: string | null };
export type ResolvedFeed = { feedUrl: string; title: string; siteUrl: string | null; iconUrl: string | null; preview: FeedItem[] };
export type ItemFilter = "visible" | "saved" | "hidden";

/** suggested recipe blogs (same as the apps; verified to have schema.org data) */
export const SUGGESTED_FEEDS: { title: string; url: string; language: "ES" | "EN" }[] = [
	{ title: "Directo al Paladar", url: "https://www.directoalpaladar.com/index.xml", language: "ES" },
	{ title: "Recetas de Rechupete", url: "https://www.recetasderechupete.com/feed/", language: "ES" },
	{ title: "PequeRecetas", url: "https://www.pequerecetas.com/feed/", language: "ES" },
	{ title: "Javi Recetas", url: "https://www.javirecetas.com/feed/", language: "ES" },
	{ title: "In Bloom Bakery", url: "https://www.inbloombakery.com/feed/", language: "EN" },
	{ title: "Love and Lemons", url: "https://www.loveandlemons.com/feed/", language: "EN" },
	{ title: "Smitten Kitchen", url: "https://smittenkitchen.com/feed/", language: "EN" },
	{ title: "Cookie and Kate", url: "https://cookieandkate.com/feed/", language: "EN" },
	{ title: "Budget Bytes", url: "https://www.budgetbytes.com/feed/", language: "EN" },
	{ title: "Sally's Baking Addiction", url: "https://sallysbakingaddiction.com/feed/", language: "EN" },
];

const CACHE_MAX = 300;
const cacheKey = (spaceId: string, filter: ItemFilter) => `discover:${spaceId}:${filter}`;

export async function cachedItems(spaceId: string, filter: ItemFilter): Promise<FeedItem[]> {
	try {
		return (await kvGet<FeedItem[]>(cacheKey(spaceId, filter))) ?? [];
	} catch {
		return [];
	}
}

/** one page of items; the first page is also cached */
export async function fetchItems(spaceId: string, filter: ItemFilter, cursor: string | null = null, limit = 60): Promise<{ items: FeedItem[]; nextCursor: string | null }> {
	const q = new URLSearchParams({ limit: String(limit) });
	if (filter !== "visible") q.set("state", filter);
	if (cursor) q.set("cursor", cursor);
	const res = await api<{ items: FeedItem[]; nextCursor: string | null }>(`/v1/spaces/${spaceId}/feed-items?${q}`);
	if (!cursor) void kvSet(cacheKey(spaceId, filter), res.items.slice(0, CACHE_MAX)).catch(() => undefined);
	return res;
}

export const resolveFeed = (url: string) => api<ResolvedFeed>("/v1/feeds/resolve", { method: "POST", body: { url } });

const previews = new Map<string, Promise<FeedPreview | null>>();
/* the server fetches each post's page for its preview: a few at a time, not a whole page of posts at once */
const PREVIEW_CONCURRENCY = 6;
let previewsRunning = 0;
const previewQueue: (() => void)[] = [];
async function limited<T>(run: () => Promise<T>): Promise<T> {
	if (previewsRunning >= PREVIEW_CONCURRENCY) await new Promise<void>((go) => previewQueue.push(go));
	previewsRunning++;
	try {
		return await run();
	} finally {
		previewsRunning--;
		previewQueue.shift()?.();
	}
}
/** is the item a recipe? (the server checks schema.org; cached for 7 days there and in memory here) */
export function itemPreview(itemId: string): Promise<FeedPreview | null> {
	let p = previews.get(itemId);
	if (!p) {
		p = limited(() => api<FeedPreview>(`/v1/feed-items/${itemId}/preview`)).catch(() => {
			previews.delete(itemId);
			return null;
		});
		previews.set(itemId, p);
	}
	return p;
}

/** the site a post comes from, for its favicon («www.» left out) */
export function itemHost(item: Pick<FeedItem, "url">): string | null {
	if (!item.url) return null;
	try {
		return new URL(item.url).hostname.replace(/^www\./, "");
	} catch {
		return null;
	}
}

/** "Save to recipes": imports the URL through the server pipeline; saves the recipe and marks the item */
export function importItem(item: FeedItem, spaceId: string, units: "metric" | "imperial", ai: boolean): Promise<ImportJob> {
	return api<ImportJob>(`/v1/feed-items/${item.id}/import`, { method: "POST", idempotencyKey: uuidv4(), body: { spaceId, locale: importLocale(), units, save: true, ai } });
}

/** local state (feedItemState records in the personal space) wins over what the server returned */
export function localStates(): Map<string, FeedItemState> {
	const personal = getSession()?.personalSpaceId;
	const out = new Map<string, FeedItemState>();
	if (!personal) return out;
	for (const s of list("feedItemState", { space: personal })) out.set(s.itemId, { read: s.read, saved: s.saved, hidden: s.hidden });
	return out;
}

/** sets read/saved/hidden on an item (feedItemState record in the personal space) */
export async function setItemState(itemId: string, patch: Partial<FeedItemState>): Promise<void> {
	const personal = getSession()?.personalSpaceId;
	if (!personal) return;
	const id = feedItemStateId(itemId);
	const prev = raw("feedItemState", id);
	if (prev && prev.fields.deleted !== true) await write([{ type: "feedItemState", id, fields: patch }]);
	else await write([{ type: "feedItemState", id, space: personal, fields: { itemId, read: false, saved: false, hidden: false, ...patch, deleted: false } }]);
}

/** a new subscription in the active space (the server resolves and polls it) */
export async function subscribe(url: string, title: string): Promise<string> {
	const [id] = await write([{ type: "feed", fields: { url: url.trim().slice(0, 2000), title: title.trim().slice(0, 300) } }]);
	return id!;
}

/* ------------------------------------------------------------------ feed offer after an import (FeedOffer on iOS) */

const OFFERED_KEY = "panko-offered-feed-hosts";
const hostOf = (url: string) => {
	try {
		return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
	} catch {
		return null;
	}
};
function offeredHosts(): Set<string> {
	try {
		return new Set(JSON.parse(window.localStorage.getItem(OFFERED_KEY) ?? "[]") as string[]);
	} catch {
		return new Set();
	}
}
function markOffered(host: string) {
	const set = offeredHosts();
	set.add(host);
	try {
		window.localStorage.setItem(OFFERED_KEY, JSON.stringify([...set].slice(-200)));
	} catch {
		/* offered again next time */
	}
}

/**
 * «Detect feeds when importing» (Settings): after a recipe is imported from `url`, looks (on the server) for the
 * site's RSS/Atom feed; if it has one that isn't followed yet, returns it to offer «Follow this site?». Each site is
 * offered only once. Null when there is nothing to offer (or no account: Discover needs the server).
 */
export async function feedOfferFor(url: string): Promise<{ host: string; feedUrl: string; title: string } | null> {
	const host = hostOf(url);
	if (!host || !getSession() || offeredHosts().has(host)) return null;
	if (list("feed").some((f) => hostOf(f.url) === host)) return null;
	try {
		const root = new URL("/", url).toString();
		const found = await resolveFeed(root);
		markOffered(host);
		if (!found?.feedUrl || list("feed").some((f) => f.url === found.feedUrl)) return null;
		return { host, feedUrl: found.feedUrl, title: found.title?.trim() || host };
	} catch {
		return null;
	}
}
