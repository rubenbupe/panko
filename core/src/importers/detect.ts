/** Format detection for an export file (docs/IMPORTERS.md §4.2; vectors import-detect.json). */
import { isObj, type Json } from "./common";
import type { ArchiveFormat } from "./types";
import { isZip, readZipEntrySync, zipEntries, type ZipEntry } from "./zip";

export type DetectedFormat =
  | { format: ArchiveFormat; container: "zip" | "file" }
  | { format: "unknown"; container: "zip" | "file" | null };

const lower = (s: string) => s.toLowerCase();
const baseName = (n: string) => n.slice(n.lastIndexOf("/") + 1);

/** Zip entries that never count: directories, `__MACOSX/`, `._*`, `.DS_Store`, `Thumbs.db` (§4.1). */
export function isIgnoredEntry(name: string): boolean {
  if (name.endsWith("/")) return true;
  if (name.split("/").includes("__MACOSX")) return true;
  const b = baseName(name);
  return b.startsWith("._") || b === ".DS_Store" || b === "Thumbs.db";
}

/** Useful zip entries, in central directory order. Throws if the zip cannot be read. */
export function archiveEntries(bytes: Uint8Array): ZipEntry[] {
  return zipEntries(bytes).filter((e) => !isIgnoredEntry(e.name));
}

export const isGzip = (b: Uint8Array) => b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;

/** Text without a UTF-8 BOM or leading whitespace. */
export function decodeText(bytes: Uint8Array): string {
  const b = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  return new TextDecoder("utf-8").decode(b).trimStart();
}

/** C rules on an already parsed JSON. */
export function classifyJson(value: unknown): ArchiveFormat | "unknown" {
  const v: unknown = Array.isArray(value) ? value.find(isObj) : value;
  if (!isObj(v)) return "unknown";
  const has = (k: string) => k in (v as Json);
  if (has("@context") || has("@type") || has("@graph")) return "schemaorg";
  if (has("recipe_ingredient") || has("recipe_instructions") || (Array.isArray(v.recipeIngredient) && isObj(v.recipeIngredient[0]))) return "mealie";
  if (has("uid") && (has("directions") || has("ingredients"))) return "paprika";
  if (has("title") && (has("ingredients") || has("instructions")) && !has("name")) return "mela";
  if (has("uuid") && (has("ingredients") || has("steps"))) return "crouton";
  if (has("name") && (has("recipeIngredient") || has("recipeInstructions"))) return "schemaorg";
  return "unknown";
}

/** `recipes.html`/`database.json` at the root or inside a single folder. */
export function findShallow(entries: ZipEntry[], file: string): ZipEntry | undefined {
  return entries.find((e) => {
    const parts = lower(e.name).split("/");
    return parts[parts.length - 1] === file && parts.length <= 2;
  });
}

/** B rules (zip): the first one that matches, looking at every entry. */
function detectZip(bytes: Uint8Array): DetectedFormat {
  let entries: ZipEntry[];
  try {
    entries = archiveEntries(bytes);
  } catch {
    return { format: "unknown", container: null };
  }
  const names = entries.map((e) => lower(e.name));
  const zip = (format: ArchiveFormat): DetectedFormat => ({ format, container: "zip" });
  if (names.some((n) => n.endsWith(".crumb"))) return zip("crouton");
  if (names.some((n) => n.endsWith(".paprikarecipe"))) return zip("paprika");
  if (names.some((n) => n.endsWith(".melarecipe"))) return zip("mela");
  if (findShallow(entries, "recipes.html")) return zip("recipekeeper");
  if (findShallow(entries, "database.json")) return zip("mealie");
  for (const e of entries.filter((x) => lower(x.name).endsWith(".json")).slice(0, 5)) {
    try {
      const f = classifyJson(JSON.parse(decodeText(readZipEntrySync(bytes, e))));
      if (f === "mealie" || f === "schemaorg") return zip(f);
    } catch {
      /* next */
    }
  }
  return { format: "unknown", container: "zip" };
}

const JSON_BY_EXT: Record<string, ArchiveFormat> = { crumb: "crouton", melarecipe: "mela", paprikarecipe: "paprika" };

/**
 * Format and container of a file from its content (never from the extension, except to break JSON ties).
 * `bytes` is the whole file.
 */
export function detectFormat(fileName: string, bytes: Uint8Array): DetectedFormat {
  if (isZip(bytes)) return detectZip(bytes);
  if (isGzip(bytes)) return { format: "paprika", container: "file" };
  const text = decodeText(bytes);
  const c = text[0];
  if (c === "{" || c === "[") {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return { format: "unknown", container: "file" };
    }
    const ext = lower(fileName).split(".").pop() ?? "";
    const byExt = fileName.includes(".") ? JSON_BY_EXT[ext] : undefined;
    return { format: byExt ?? classifyJson(value), container: "file" };
  }
  if (c === "<") {
    if (/itemprop\s*=\s*["']?recipeId\b/i.test(text)) return { format: "recipekeeper", container: "file" };
    if (/application\/ld\+json/i.test(text) || /itemtype\s*=\s*["']?https?:\/\/schema\.org\/Recipe/i.test(text)) return { format: "schemaorg", container: "file" };
  }
  return { format: "unknown", container: "file" };
}
