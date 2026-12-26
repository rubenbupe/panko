/**
 * Cutout cards (docs/ARCHITECTURE.md §4.6) on the web: the account's card style and cutout method, the background
 * worker that finishes AI images (the flood fill on the flat grey background; the web has no on-device
 * segmentation) and asks the server for AI cutouts one by one, the batch offered when switching to an AI method,
 * and the per-recipe actions (regenerate, discard).
 */
import * as React from "react";
import {
	CUTOUT_MAX_SIDE,
	CUTOUT_MIN_COVERAGE,
	alphaBounds,
	coverCutout,
	coverHash,
	cutoutTint,
	discardCutout,
	floodFillBackground,
	judgeMask,
	alphaOf,
	cleanEdges,
	needsAiCutout,
	putCutout,
	rawCutouts,
	type BatchCandidate,
	type CardPhotos,
	type CutoutEntry,
	type CutoutMethod,
} from "@panko/core/domain";
import { sha256Hex } from "../core";
import { api, ApiError, type Capabilities, type User } from "./api";
import { fullBlob, putBlob } from "./blobs";
import { get, list, raw, subscribe, update } from "./store";
import { canWrite, getCaps, getSession, getSpaces, isOnlineSession, subscribeSession, updateUser } from "./session";
import { getSettings, setSettings, useSettings } from "../state/settings";
import { getCardDesignDeviceOnly, setCardDesignDeviceOnly, useCardDesignDeviceOnly } from "../state/cardDesign";
import { getSyncStatus, syncAll } from "./sync";
import { isLeader } from "./tabs";
import type { Recipe } from "./recipes";

export type { CardPhotos, CutoutMethod };
export type CutoutCaps = NonNullable<Capabilities["cutout"]>;

/* ── settings: per account when signed in (User.cardPhotos / cutoutMethod), else this browser's; with "Use these
 *  settings only on this device" (the card design's switch, state/cardDesign.ts) always this browser's ── */

export type CardPrefs = { cardPhotos: CardPhotos; cutoutMethod: CutoutMethod };

/** the account's values are the ones shown (signed in, synced, a server that keeps them) */
function accountPrefs(): boolean {
	return !getCardDesignDeviceOnly() && !!getSession()?.cardPhotos;
}

export function getCardPrefs(): CardPrefs {
	const s = getSession();
	const local = getSettings();
	return accountPrefs() ? { cardPhotos: s!.cardPhotos!, cutoutMethod: s!.cutoutMethod ?? "device" } : { cardPhotos: local.cardPhotos, cutoutMethod: local.cutoutMethod };
}

/** when the method in use was chosen: covers set before it go to the AI only by batch */
function cutoutMethodAt(): number {
	return accountPrefs() ? (getSession()?.cutoutMethodAt ?? Number.MAX_SAFE_INTEGER) : getSettings().cutoutMethodAt;
}

export function useCardPrefs(): CardPrefs {
	React.useSyncExternalStore(subscribeSession, getSession, () => null);
	useSettings();
	useCardDesignDeviceOnly();
	return getCardPrefs();
}

let prefsChangedAt = 0;

/** Saves the setting (on the account when signed in and synced; the local copy always, for when signed out or this
 *  device keeps its own). */
export async function setCardPrefs(patch: Partial<CardPrefs>): Promise<void> {
	const methodChanged = patch.cutoutMethod !== undefined && patch.cutoutMethod !== getCardPrefs().cutoutMethod;
	setSettings(methodChanged ? { ...patch, cutoutMethodAt: Date.now() } : patch);
	prefsChangedAt = Date.now();
	const s = getSession();
	if (isOnlineSession(s) && !getCardDesignDeviceOnly()) await updateUser(await api<User>("/v1/me", { method: "PATCH", body: patch }));
	kick();
}

/** "Use these settings only on this device": on, this device keeps a copy of what it shows now (card photos, the
 *  cutout method, the design) and neither reads nor uploads the account's; off, it adopts the account's again. */
export function setCardSettingsDeviceOnly(on: boolean): void {
	if (on) {
		const now = getCardPrefs();
		setSettings({ ...now, cutoutMethodAt: accountPrefs() ? (getSession()?.cutoutMethodAt ?? 0) : getSettings().cutoutMethodAt });
	}
	setCardDesignDeviceOnly(on);
	kick();
}

/** AI cutouts are allowed: a session and the server's capability. */
export function aiCutoutState(c: Capabilities | null | undefined = getCaps()?.capabilities): {
	allowed: boolean;
	reason: "signed_out" | "not_configured" | "ai_disabled" | null;
	caps: CutoutCaps | null;
} {
	if (!isOnlineSession(getSession())) return { allowed: false, reason: "signed_out", caps: null };
	const cut = c?.cutout ?? null;
	if (!cut) return { allowed: false, reason: "not_configured", caps: null };
	return { allowed: cut.ai, reason: cut.ai ? null : (cut.reason ?? "not_configured"), caps: cut };
}

/* ── in-flight single AI requests (their cards show the "reveal" placeholder) ── */

const inFlight = new Set<string>();
const busyListeners = new Set<() => void>();
const emitBusy = () => busyListeners.forEach((f) => f());
const subscribeBusy = (f: () => void) => (busyListeners.add(f), () => void busyListeners.delete(f));
export const useCutoutBusy = (id: string) =>
	React.useSyncExternalStore(
		subscribeBusy,
		() => inFlight.has(id),
		() => false,
	);

/* ── pixels ── */

async function decode(blob: Blob, maxSide: number): Promise<{ data: ImageData; w: number; h: number }> {
	const bmp = await createImageBitmap(blob);
	const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
	const w = Math.max(1, Math.round(bmp.width * k));
	const h = Math.max(1, Math.round(bmp.height * k));
	const c = new OffscreenCanvas(w, h);
	const g = c.getContext("2d")!;
	g.drawImage(bmp, 0, 0, w, h);
	bmp.close();
	return { data: g.getImageData(0, 0, w, h), w, h };
}

/** AI image → transparent PNG cropped to the dish (≤ 768 px) and its tint; null only when no dish is left (an AI
 * image is kept even when the dish touches the frame: it was paid for). */
export async function finishAiImage(blob: Blob): Promise<{ png: Uint8Array; tint: string } | null> {
	const { data, w, h } = await decode(blob, 1024);
	const share = floodFillBackground(data.data, w, h);
	if (share < CUTOUT_MIN_COVERAGE) return null;
	if (judgeMask(alphaOf(data.data, w, h), w, h) === "no_subject") return null;
	cleanEdges(data.data, w, h);
	const b = alphaBounds(data.data, w, h);
	if (!b) return null;
	const src = new OffscreenCanvas(w, h);
	src.getContext("2d")!.putImageData(data, 0, 0);
	const k = Math.min(1, CUTOUT_MAX_SIDE / Math.max(b.w, b.h));
	const ow = Math.max(1, Math.round(b.w * k));
	const oh = Math.max(1, Math.round(b.h * k));
	const out = new OffscreenCanvas(ow, oh);
	const g = out.getContext("2d")!;
	g.drawImage(src, b.x, b.y, b.w, b.h, 0, 0, ow, oh);
	const px = g.getImageData(0, 0, ow, oh).data;
	const tint = cutoutTint(px, ow, oh);
	if (!tint) return null;
	const png = new Uint8Array(await (await out.convertToBlob({ type: "image/png" })).arrayBuffer());
	return { png, tint };
}

/* ── record writes ── */

async function writeEntry(recipeId: string, entry: CutoutEntry) {
	const r = get("recipe", recipeId);
	if (!r || r.deleted) return;
	await update("recipe", recipeId, { cutouts: putCutout(r.cutouts ?? [], entry, coverHash(r)) });
}

/** Finishes an AI entry (`raw`) of a recipe: writes `ready` or `failed`. */
async function finishRaw(recipeId: string, e: CutoutEntry) {
	const blob = e.raw ? await fullBlob(e.raw) : null;
	if (!blob) return; // not downloadable yet: the next pass tries again
	let done: Awaited<ReturnType<typeof finishAiImage>> = null;
	try {
		done = await finishAiImage(blob);
	} catch {
		done = null;
	}
	if (!done) return writeEntry(recipeId, { ...e, status: "failed", raw: null, at: Date.now() });
	const hash = await sha256Hex(done.png);
	await putBlob(hash, done.png, "image/png");
	await writeEntry(recipeId, { source: e.source, method: "ai", status: "ready", hash, raw: null, tint: done.tint, at: Date.now() });
}

/**
 * Asks the server for one AI cutout of the recipe's cover. The server finishes it and writes it to the recipe (`ready`,
 * which arrives with a sync); an older server answers `raw`, which is finished here.
 */
export async function requestAiCutout(recipe: Recipe): Promise<"ready" | "failed" | "pending"> {
	const source = coverHash(recipe);
	if (!source || !recipe.spaceId || inFlight.has(recipe.id)) return "pending";
	inFlight.add(recipe.id);
	emitBusy();
	try {
		const res = await api<{ status: "ready" | "raw" | "pending" | "failed"; raw: string | null }>("/v1/cutouts", {
			method: "POST",
			body: { spaceId: recipe.spaceId, recipeId: recipe.id, source },
		});
		if (res.status === "ready") {
			// pulled now, with the placeholder still on, so the card turns straight into the cutout
			await syncAll({ only: [recipe.spaceId] }).catch(() => undefined);
			return "ready";
		}
		if (res.status !== "raw" || !res.raw) return res.status === "failed" ? "failed" : "pending";
		await syncAll({ only: [recipe.spaceId] }).catch(() => undefined);
		await finishRaw(recipe.id, { source, method: "ai", status: "raw", hash: null, raw: res.raw, tint: null, at: Date.now() });
		return coverCutout(get("recipe", recipe.id) ?? recipe).state === "ready" ? "ready" : "failed";
	} finally {
		inFlight.delete(recipe.id);
		emitBusy();
	}
}

/** "Discard cutout": the cover goes back to the photo card and isn't cut out again automatically. */
export async function discardRecipeCutout(recipe: Recipe) {
	const source = coverHash(recipe);
	if (!source) return;
	await update("recipe", recipe.id, { cutouts: discardCutout(recipe.cutouts ?? [], source, source, Date.now()) });
}

/** "Regenerate thumbnail". The web has no on-device segmentation: every method that can use AI asks for it. */
export async function regenerateCutout(recipe: Recipe): Promise<"ready" | "failed" | "pending"> {
	return requestAiCutout(recipe);
}

/* ── batch when switching to an AI method ── */

export type BatchItem = BatchCandidate & { spaceId: string; source: string };

/** Covers of every space the user can edit that would go to the AI in a batch for `method` (the web has no on-device
 *  segmentation: with device+ai every cover without a cutout counts). Cut it to the month's images left with
 *  `splitBatch`. */
export function planBatch(method: CutoutMethod): BatchItem[] {
	const out: BatchItem[] = [];
	for (const sp of getSpaces()) {
		if (!canWrite(sp)) continue;
		for (const r of list("recipe", { space: sp.id }))
			if (needsAiCutout(r, method, { batch: true }))
				out.push({ spaceId: sp.id, recipeId: r.id, source: coverHash(r)!, viewedAt: (r as { lastViewedAt?: number }).lastViewedAt ?? 0, updatedAt: r.updatedAt });
	}
	return out;
}

export async function submitBatch(items: BatchItem[]): Promise<{ accepted: number; skipped: number }> {
	let accepted = 0;
	let skipped = 0;
	for (let i = 0; i < items.length; i += 500) {
		const chunk = items.slice(i, i + 500).map(({ spaceId, recipeId, source }) => ({ spaceId, recipeId, source }));
		const r = await api<{ accepted: number; skipped: number }>("/v1/cutouts/batch", { method: "POST", body: { items: chunk } });
		accepted += r.accepted;
		skipped += r.skipped;
	}
	await syncAll().catch(() => undefined);
	return { accepted, skipped };
}

/* ── background worker ── */

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
/** AI requests that failed for this page's lifetime (quota, network…): not retried automatically. */
const gaveUp = new Set<string>();
let aiStopped = false;

function kick(delay = 3000) {
	if (timer) clearTimeout(timer);
	timer = setTimeout(() => {
		timer = null;
		void pass();
	}, delay);
}

async function pass() {
	if (running || !isLeader()) return;
	const prefs = getCardPrefs();
	if (prefs.cardPhotos !== "cutout" || !isOnlineSession(getSession())) return;
	running = true;
	try {
		const writable = getSpaces().filter(canWrite);
		// 1. AI images waiting to be made transparent
		for (const sp of writable) for (const r of list("recipe", { space: sp.id })) for (const e of rawCutouts(r)) if (!inFlight.has(r.id)) await finishRaw(r.id, e).catch(() => undefined);
		// 2. one by one AI, only once a sync has run since the method changed (a batch's `pending` marks come with it)
		const synced = (getSyncStatus().lastSyncAt ?? 0) > prefsChangedAt;
		if (prefs.cutoutMethod === "device" || aiStopped || !synced || !aiCutoutState().allowed) return;
		// covers set before the method was chosen were offered in the batch: never sent one by one
		const methodAt = cutoutMethodAt();
		for (const sp of writable)
			for (const r of list("recipe", { space: sp.id })) {
				const key = `${r.id}:${coverHash(r)}`;
				if (gaveUp.has(key) || inFlight.has(r.id) || !needsAiCutout(r, prefs.cutoutMethod, { deviceAvailable: false, coverAt: coverAt(r.id), methodAt })) continue;
				try {
					const out = await requestAiCutout(r);
					// finished by the server: its entry arrives with the sync, so it isn't requested again meanwhile
					if (out === "failed" || out === "ready") gaveUp.add(key);
				} catch (e) {
					gaveUp.add(key);
					if (e instanceof ApiError && (e.status === 429 || e.status === 403)) aiStopped = true;
					return;
				}
			}
	} finally {
		running = false;
	}
}

/** Wall time (ms) of the last write of the recipe's photos, from the field's clock. */
function coverAt(id: string): number {
	const h = raw("recipe", id)?.clocks.images;
	return h ? Number(h.slice(0, 13)) : 0;
}

/** Starts the worker: it runs a few seconds after any change of the records, the session or the settings. */
export function installCutouts() {
	subscribe(() => kick());
	subscribeSession(() => {
		aiStopped = false;
		kick();
	});
	kick(5000);
}

/** For the settings screen: re-arms the AI requests after a change of method. */
export function cutoutPrefsChanged() {
	prefsChangedAt = Date.now();
	aiStopped = false;
	gaveUp.clear();
	kick();
}
