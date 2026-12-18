/**
 * Deduplication of imported photos. Websites with structured data often give the same photo several times: in the
 * JSON-LD (`image: [1x1, 4x3, 16x9]`, WordPress crops `-1200x800`) and in `og:image`. URLs are grouped by a
 * "same photo" key and from each group the highest resolution one is kept (dimensions read from the file header).
 */

/** Query parameters that only change the size/format of the same photo (CDNs, Jetpack, imgix, Shopify…). */
const SIZE_PARAMS = new Set([
  "w", "h", "width", "height", "resize", "fit", "crop", "quality", "q", "format", "fm", "auto", "dpr", "ssl", "strip",
  "zoom", "size", "sz", "s", "im", "lossless", "v", "ver", "version", "itok", "x", "y", "scale", "mode", "rect",
]);

/** Names too generic to match by file name alone. */
const GENERIC = new Set(["image", "img", "photo", "foto", "picture", "thumbnail", "thumb", "default", "featured", "cover", "main", "hero", "og", "share"]);

/**
 * "Same photo" key of a URL: file name without extension and without size suffixes (`-1200x800`, `-scaled`,
 * `@2x`, WordPress `-e1695112345678`, `_1200x`, `-768w`), lowercase. With generic names the path is added.
 * `i0.wp.com/<host>/<path>` proxies are reduced to the original path. Size parameters do not count.
 */
export function imageDedupKey(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw;
  }
  let path = decodeURIComponent(u.pathname);
  // Jetpack/Photon: https://i0.wp.com/ejemplo.com/wp-content/... → /wp-content/...
  if (/^i\d\.wp\.com$/.test(u.hostname)) path = path.replace(/^\/[^/]+/, "");
  // Cloudinary / imgix-like with transformations in the path: /upload/w_800,h_600,c_fill/v123/photo.jpg
  const T = "(?:w|h|c|q|f|g|ar|dpr|e|t|fl|b|x|y|z)_[^/,]+";
  path = path.replace(new RegExp(`/${T}(?:,${T})*(?=/)`, "gi"), "").replace(/\/v\d{6,}(?=\/)/g, "");
  const parts = path.split("/").filter(Boolean);
  const file = parts.pop() ?? "";
  let stem = file.replace(/\.(jpe?g|png|webp|gif|avif|heic|heif)$/i, "").toLowerCase();
  for (let i = 0; i < 3; i++) {
    const before = stem;
    stem = stem
      .replace(/[-_]\d{2,5}x\d{2,5}$/, "") // -1200x800
      .replace(/[-_]\d{2,5}x$/, "") // _1200x (Shopify)
      .replace(/[-_]\d{2,5}w$/, "") // -768w
      .replace(/[-_]scaled$/, "")
      .replace(/@\d(\.\d)?x$/, "") // @2x
      .replace(/[-_]e\d{10,13}$/, "") // WordPress "edited"
      .replace(/[-_](thumb|thumbnail|small|medium|large|full|square|landscape|portrait|wide|hero|featured|featured-image|feature)$/, "")
      // crops for social networks (og:image): "-social", "-og", "-fb", "-pin"…
      .replace(/[-_](social|og|og-image|share|sharing|facebook|fb|twitter|tw|pinterest|pin)$/, "");
    if (stem === before) break;
  }
  if (!stem || stem.length < 4 || GENERIC.has(stem) || /^\d+$/.test(stem)) {
    const params = [...u.searchParams.entries()].filter(([k]) => !SIZE_PARAMS.has(k.toLowerCase())).sort();
    return `${u.hostname.replace(/^www\./, "")}${parts.length ? "/" + parts.join("/") : ""}/${stem}?${new URLSearchParams(params)}`;
  }
  return stem;
}

/** Groups URLs (in order of appearance of the first member) by `imageDedupKey`. */
export function groupImageUrls(urls: string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const url of urls) {
    const k = imageDedupKey(url);
    const g = groups.get(k);
    if (g) {
      if (!g.includes(url)) g.push(url);
    } else groups.set(k, [url]);
  }
  return [...groups.values()];
}

/** Width and height of a JPEG, PNG, WebP or GIF reading only the header; null if not recognized. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const u16be = (o: number) => (b[o]! << 8) | b[o + 1]!;
  const u16le = (o: number) => b[o]! | (b[o + 1]! << 8);
  const u32be = (o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
  // PNG: IHDR
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { width: u32be(16), height: u32be(20) };
  // GIF
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { width: u16le(6), height: u16le(8) };
  // WebP
  if (b.length >= 30 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") {
    const chunk = String.fromCharCode(...b.subarray(12, 16));
    if (chunk === "VP8 ") return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (chunk === "VP8L") {
      const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X") return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
    return null;
  }
  // JPEG: first SOFn marker
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p + 9 < b.length) {
      if (b[p] !== 0xff) {
        p++;
        continue;
      }
      const marker = b[p + 1]!;
      if (marker === 0xff) {
        p++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        p += 2;
        continue;
      }
      const len = u16be(p + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: u16be(p + 5), width: u16be(p + 7) };
      if (marker === 0xd9 || marker === 0xda) return null;
      p += 2 + len;
    }
    return null;
  }
  return null;
}
