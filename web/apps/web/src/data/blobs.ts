/**
 * Photos by hash (AR §4.4, §11.3): IndexedDB `blobs` store `{hash, mime, bytes}`, shown as `blob:` URLs.
 * Photos are stored as JPEG with a longest side of at most 1600 px (quality 0.82); a JPEG that already
 * fits and is small enough is kept as is (IMPORTERS §1).
 */
import * as React from "react";
import { sha256Hex } from "../core";
import { req, tx, type StoredBlob } from "./db";

const urls = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();
const listeners = new Set<() => void>();

const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** Maximum longest side of a stored photo, and the size below which a JPEG that already fits is not re-encoded. */
export const PHOTO_MAX_SIDE = 1600;
const PHOTO_KEEP_BYTES = 500 * 1024;
const PHOTO_QUALITY = 0.82;

/** a JPEG of at most PHOTO_MAX_SIDE px; null if it is not an image the browser can decode */
export async function toJpeg(bytes: Uint8Array, mime = ""): Promise<{ bytes: Uint8Array; width: number | null; height: number | null } | null> {
	const blob = new Blob([bytes as BlobPart], mime ? { type: mime } : undefined);
	let bitmap: ImageBitmap;
	try {
		// from-image: honors the EXIF orientation when drawing
		bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
	} catch {
		return isJpeg(bytes) ? { bytes, width: null, height: null } : null;
	}
	const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const width = Math.round(bitmap.width * scale);
	const height = Math.round(bitmap.height * scale);
	if (isJpeg(bytes) && scale === 1 && bytes.length <= PHOTO_KEEP_BYTES) {
		bitmap.close();
		return { bytes, width, height };
	}
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d")!;
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, width, height);
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(bitmap, 0, 0, width, height);
	bitmap.close();
	const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_QUALITY));
	if (!out) return null;
	const encoded = new Uint8Array(await out.arrayBuffer());
	// a JPEG that already fit and doesn't get smaller when re-encoded: keep the original
	if (isJpeg(bytes) && scale === 1 && encoded.length >= bytes.length) return { bytes, width, height };
	return { bytes: encoded, width, height };
}

/** stores an image and returns its `{hash, width, height}` reference (or null if it is not an image) */
export async function putImage(bytes: Uint8Array, mime = ""): Promise<{ hash: string; width: number | null; height: number | null } | null> {
	const jpeg = await toJpeg(bytes, mime);
	if (!jpeg) return null;
	const hash = await sha256Hex(jpeg.bytes);
	await putBlob(hash, jpeg.bytes, "image/jpeg");
	return { hash, width: jpeg.width, height: jpeg.height };
}

export async function putBlob(hash: string, bytes: Uint8Array | Blob, mime: string): Promise<void> {
	const body = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: mime });
	await tx(["blobs"], "readwrite", async (t) => {
		if (await t.get("blobs", hash)) return;
		await t.put("blobs", { hash, mime, bytes: body, size: body.size, createdAt: Date.now() } satisfies StoredBlob);
	});
	listeners.forEach((fn) => fn());
}

export async function getBlob(hash: string): Promise<StoredBlob | undefined> {
	return tx(["blobs"], "readonly", (t) => t.get<StoredBlob>("blobs", hash));
}

export async function hasBlob(hash: string): Promise<boolean> {
	return (await tx(["blobs"], "readonly", (t) => req(t.raw.objectStore("blobs").count(hash)))) > 0;
}

export async function allBlobHashes(): Promise<string[]> {
	return tx(["blobs"], "readonly", (t) => req(t.raw.objectStore("blobs").getAllKeys())) as Promise<string[]>;
}

/** Photo sizes: thumbnail for cards and lists, medium for the recipe page, full only when zoomed in. */
export type PhotoSize = "thumb" | "medium" | "full";
const WIDTH: Record<Exclude<PhotoSize, "full">, number> = { thumb: 480, medium: 1200 };

/**
 * hook to download missing blobs (set by sync while signed in): the original (`width` null) or a WebP
 * thumbnail (`?w=`)
 */
let fetchMissing: ((hash: string, width?: number | null) => Promise<Blob | null>) | null = null;

export function setBlobFetcher(fn: typeof fetchMissing) {
	fetchMissing = fn;
}

/** IndexedDB key of a downloaded thumbnail; it is not a hash, so it is never uploaded or exported */
const derivedKey = (hash: string, width: number) => `${hash}@w${width}`;

/**
 * The URL of a photo at the requested size. The local copy first (photos taken or imported here are stored
 * in full); otherwise from the server: thumbnails are stored in the browser, the full photo is not (it only
 * lives in memory while shown).
 */
export function blobUrl(hash: string, size: PhotoSize = "thumb"): Promise<string | null> {
	const key = `${hash}:${size}`;
	const hit = urls.get(key);
	if (hit) return Promise.resolve(hit);
	const p = pending.get(key);
	if (p) return p;
	const job = (async () => {
		let b: Blob | null = (await getBlob(hash))?.bytes ?? null;
		// no original: a stored thumbnail. The recipe-page one works for cards; the card one only works for the
		// recipe page when signed out (there is nowhere to download another from)
		if (!b && size !== "full") {
			const widths = size === "thumb" ? [WIDTH.thumb, WIDTH.medium] : fetchMissing ? [WIDTH.medium] : [WIDTH.medium, WIDTH.thumb];
			for (const w of widths) {
				b = (await getBlob(derivedKey(hash, w)))?.bytes ?? null;
				if (b) break;
			}
		}
		if (!b && fetchMissing) {
			if (size === "full") b = await fetchMissing(hash, null).catch(() => null);
			else {
				const width = WIDTH[size];
				b = await fetchMissing(hash, width).catch(() => null);
				if (b) await putBlob(derivedKey(hash, width), b, b.type || "image/webp");
				// server without thumbnails: the original, without storing it
				else b = await fetchMissing(hash, null).catch(() => null);
			}
		}
		if (!b) return null;
		const url = URL.createObjectURL(b);
		urls.set(key, url);
		return url;
	})().finally(() => pending.delete(key));
	pending.set(key, job);
	return job;
}

/** the original photo: the local copy or, if missing, from the server (not stored); used for export */
export async function fullBlob(hash: string): Promise<Blob | null> {
	const local = (await getBlob(hash))?.bytes;
	if (local) return local;
	return fetchMissing ? fetchMissing(hash, null).catch(() => null) : null;
}

/** releases the in-memory URL of a full photo (when the viewer closes) */
export function releaseFull(hash: string) {
	const key = `${hash}:full`;
	const url = urls.get(key);
	if (!url) return;
	URL.revokeObjectURL(url);
	urls.delete(key);
}

/** the URL of a stored photo (or null while loading or if missing) */
export function useBlobUrl(hash: string | null | undefined, size: PhotoSize = "thumb"): string | null {
	const [url, setUrl] = React.useState<string | null>(() => (hash ? (urls.get(`${hash}:${size}`) ?? null) : null));
	const [tick, setTick] = React.useState(0);
	React.useEffect(() => {
		const fn = () => setTick((n) => n + 1);
		listeners.add(fn);
		return () => void listeners.delete(fn);
	}, []);
	React.useEffect(() => {
		if (!hash) return setUrl(null);
		let live = true;
		const hit = urls.get(`${hash}:${size}`);
		if (hit) return setUrl(hit);
		void blobUrl(hash, size).then((u) => live && setUrl(u));
		return () => {
			live = false;
		};
	}, [hash, size, tick]);
	return url;
}

export function bytesToBase64(bytes: Uint8Array): string {
	let s = "";
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
	return btoa(s);
}
export function base64ToBytes(b64: string): Uint8Array {
	const s = atob(b64.replace(/^data:[^,]*,/, "").replace(/\s+/g, ""));
	const out = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
	return out;
}
