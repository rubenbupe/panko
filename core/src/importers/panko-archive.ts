/**
 * `.panko` files (docs/PANKO-FORMAT.md). Two shapes, told apart by content, not by extension:
 *
 * - library backup: a ZIP archive with `manifest.json`, `panko.json` (the `panko.export` v1 document, see
 *   ./panko-export.ts) and the photos as `photos/<sha256>.<ext>`;
 * - single recipe: a plain JSON document (`{"format":"panko.recipe",…}`), not zipped.
 */
import { imageType } from "./rules";
import { isZip, readZipEntry, writeZip, zipEntries, type ZipInput } from "./zip";

export const PANKO_EXTENSION = "panko";
export const PANKO_ARCHIVE_FORMAT = "panko-archive";
export const PANKO_ARCHIVE_VERSION = 1;
export const PANKO_ARCHIVE_DOCUMENT = "panko.json";
export const PANKO_ARCHIVE_MANIFEST = "manifest.json";
export const PANKO_ARCHIVE_PHOTOS = "photos/";

export interface PankoArchiveManifest {
  format: typeof PANKO_ARCHIVE_FORMAT;
  version: number;
  createdAt: number;
  app: "panko";
  platform: string;
}

/** File extension for a photo, from its bytes (`bin` if unknown). */
export function photoExtension(bytes: Uint8Array): string {
  const t = imageType(bytes);
  return t === "image/jpeg" ? "jpg" : t ? t.slice("image/".length) : "bin";
}

/** `panko-YYYY-MM-DD.panko` (local date). */
export function pankoArchiveName(date = new Date(), prefix = "panko"): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${prefix}-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.${PANKO_EXTENSION}`;
}

/** Builds a `.panko` library archive. `document` is the export document as-is (its photos go in `photos`). */
export async function writePankoArchive(document: unknown, photos: Map<string, Uint8Array>, platform: string, date = new Date()): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const manifest: PankoArchiveManifest = { format: PANKO_ARCHIVE_FORMAT, version: PANKO_ARCHIVE_VERSION, createdAt: date.getTime(), app: "panko", platform };
  const files: ZipInput[] = [
    { name: PANKO_ARCHIVE_MANIFEST, data: encoder.encode(JSON.stringify(manifest)), compress: true },
    { name: PANKO_ARCHIVE_DOCUMENT, data: encoder.encode(JSON.stringify(document)), compress: true },
  ];
  for (const [hash, bytes] of photos) files.push({ name: `${PANKO_ARCHIVE_PHOTOS}${hash}.${photoExtension(bytes)}`, data: bytes });
  return writeZip(files, date);
}

export interface PankoFile {
  /** Parsed JSON document (`panko.json` of an archive, or the whole file). */
  document: unknown;
  /** Photos of an archive by hash (lowercase); empty for plain documents. */
  photos: Map<string, Uint8Array>;
  archive: boolean;
}

/** Hash of a `photos/<hash>.<ext>` entry, or null. */
export function archivePhotoHash(name: string): string | null {
  if (!name.startsWith(PANKO_ARCHIVE_PHOTOS)) return null;
  const base = name.slice(PANKO_ARCHIVE_PHOTOS.length).split(".")[0]!.toLowerCase();
  return /^[0-9a-f]{64}$/.test(base) ? base : null;
}

/**
 * Reads a `.panko` file (archive or single-recipe document). Throws `invalid_document` if there's no readable JSON document
 * and `not_panko_archive` for a ZIP without `panko.json`.
 */
export async function readPankoFile(bytes: Uint8Array): Promise<PankoFile> {
  const parse = (b: Uint8Array) => {
    try {
      return JSON.parse(new TextDecoder("utf-8").decode(b).replace(/^﻿/, "")) as unknown;
    } catch {
      throw new Error("invalid_document");
    }
  };
  if (!isZip(bytes)) return { document: parse(bytes), photos: new Map(), archive: false };
  const entries = zipEntries(bytes);
  const doc = entries.find((e) => e.name === PANKO_ARCHIVE_DOCUMENT);
  if (!doc) throw new Error("not_panko_archive");
  const photos = new Map<string, Uint8Array>();
  for (const e of entries) {
    const hash = archivePhotoHash(e.name);
    if (hash) photos.set(hash, await readZipEntry(bytes, e));
  }
  return { document: parse(await readZipEntry(bytes, doc)), photos, archive: true };
}
