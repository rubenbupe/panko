/** Common importer rules (docs/IMPORTERS.md §1). */
import { normalizeTitle, oneLine } from "../domain/text";

export type TagColor = "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "indigo" | "purple" | "pink" | "gray";

/** Normalized title/tag for matching duplicates. */
export const normalizedName = normalizeTitle;
export { oneLine };

/** Closest Panko tag color by HSV hue (§1.1). */
export function tagColor(hex: string | null | undefined): TagColor {
  let h = (hex ?? "").trim();
  if (h.startsWith("#")) h = h.slice(1);
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return "blue";
  const v = parseInt(h, 16);
  const r = ((v >> 16) & 0xff) / 255;
  const g = ((v >> 8) & 0xff) / 255;
  const b = (v & 0xff) / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx === 0 || (mx - mn) / mx < 0.2) return "gray";
  const d = mx - mn;
  let hue = mx === r ? 60 * ((g - b) / d) : mx === g ? 60 * ((b - r) / d) + 120 : 60 * ((r - g) / d) + 240;
  hue = hue % 360;
  if (hue < 0) hue += 360;
  const hues: [TagColor, number][] = [["red", 4], ["orange", 35], ["yellow", 48], ["green", 135], ["teal", 190], ["blue", 211], ["indigo", 241], ["purple", 283], ["pink", 349]];
  let best: TagColor = hues[0]![0];
  let bestD = Infinity;
  for (const [name, ref] of hues) {
    const dist = Math.min(Math.abs(hue - ref), 360 - Math.abs(hue - ref));
    if (dist < bestD) {
      best = name;
      bestD = dist;
    }
  }
  return best;
}

/** Quantity as text the parser understands: ½ ¼ ⅓ ⅔ ¾ (attached to the integer part) or a decimal with a comma. */
export function quantityText(x: number): string {
  const whole = Math.trunc(x);
  const fraction = x - whole;
  const glyphs: [number, string][] = [[0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"]];
  for (const [value, glyph] of glyphs) if (Math.abs(fraction - value) < 0.01) return (whole !== 0 ? String(whole) : "") + glyph;
  if (Math.abs(fraction) < 1e-9) return String(whole);
  let text = x.toFixed(2);
  while (text.endsWith("0")) text = text.slice(0, -1);
  if (text.endsWith(".")) text = text.slice(0, -1);
  return text.replace(".", ",");
}

/** Host of a URL without `www.`. */
export function hostOf(url: string): string | null {
  try {
    const h = new URL(url).hostname;
    if (!h) return null;
    return h.startsWith("www.") ? h.slice(4) : h;
  } catch {
    return null;
  }
}

/** Image type from its byte signature. */
export function imageType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/gif" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp" && /hei[cx]|mif1|msf1|heim|heis/.test(String.fromCharCode(...bytes.subarray(8, 12)))) return "image/heic";
  if (bytes.length >= 6 && String.fromCharCode(...bytes.subarray(0, 3)) === "GIF") return "image/gif";
  return null;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
