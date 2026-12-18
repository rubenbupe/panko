/**
 * Image processing with sharp (libvips): WebP thumbnails of blobs (`?w=`) and normalization of the photos the server
 * itself stores when importing (AR §5.6). sharp is loaded on demand so the rest of the server does not depend on it.
 */
import { msg } from "./i18n";
import { HttpError } from "./util";

/** thumbnail widths accepted by `GET /v1/spaces/{id}/blobs/{hash}?w=` */
export const THUMB_WIDTHS = [480, 1200] as const;
export type ThumbWidth = (typeof THUMB_WIDTHS)[number];

/** photos stored by the server: JPEG, longest side ≤ 1600 px, quality 82 (same rule as the clients) */
export const STORED_MAX_SIDE = 1600;
export const STORED_QUALITY = 82;
export const STORED_KEEP_MAX_BYTES = 500 * 1024;
export const THUMB_QUALITY = 75;

type Sharp = typeof import("sharp");
let sharpMod: Promise<Sharp> | null = null;
function sharp(): Promise<Sharp> {
  sharpMod ??= import("sharp").then((m) => ((m as { default?: Sharp }).default ?? m) as Sharp);
  return sharpMod;
}

export function parseThumbWidth(v: string | undefined): ThumbWidth | null {
  if (v === undefined) return null;
  const n = Number(v);
  if (!/^\d+$/.test(v) || !(THUMB_WIDTHS as readonly number[]).includes(n)) {
    throw new HttpError(400, "invalid_request", msg("thumb_width", { widths: THUMB_WIDTHS.join(", ") }));
  }
  return n as ThumbWidth;
}

/** WebP thumbnail (longest side ≤ w, no upscaling, EXIF orientation applied). 415 `not_an_image` if it cannot be decoded. */
export async function makeThumbnail(bytes: Uint8Array, w: number): Promise<Uint8Array> {
  const s = await sharp();
  try {
    const out = await s(bytes, { failOn: "error" })
      .rotate()
      .resize({ width: w, height: w, fit: "inside", withoutEnlargement: true })
      .webp({ quality: THUMB_QUALITY })
      .toBuffer();
    return new Uint8Array(out);
  } catch {
    throw new HttpError(415, "not_an_image");
  }
}

export type StoredImage = { bytes: Uint8Array; width: number | null; height: number | null };

/**
 * Normalizes a photo before storing it as a blob: a JPEG without EXIF rotation that already fits in 1600 px and weighs ≤ 500 KB
 * is kept as is; anything else is re-encoded as JPEG (≤ 1600 px longest side, quality 82, EXIF orientation applied).
 * If it cannot be decoded, the original bytes are returned (and `BlobStore.put` decides whether they are accepted).
 */
export async function normalizeStoredImage(bytes: Uint8Array): Promise<StoredImage> {
  const s = await sharp();
  try {
    const meta = await s(bytes).metadata();
    const rotated = (meta.orientation ?? 1) >= 5;
    const w0 = meta.width ?? 0;
    const h0 = meta.height ?? 0;
    const width = rotated ? h0 : w0;
    const height = rotated ? w0 : h0;
    const upright = (meta.orientation ?? 1) === 1;
    if (meta.format === "jpeg" && upright && Math.max(width, height) <= STORED_MAX_SIDE && bytes.length <= STORED_KEEP_MAX_BYTES) {
      return { bytes, width: width || null, height: height || null };
    }
    const { data, info } = await s(bytes, { failOn: "error" })
      .rotate()
      .resize({ width: STORED_MAX_SIDE, height: STORED_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: STORED_QUALITY, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { bytes: new Uint8Array(data), width: info.width, height: info.height };
  } catch {
    return { bytes, width: null, height: null };
  }
}
