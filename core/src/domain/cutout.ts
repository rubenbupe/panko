/**
 * Cutout cards (docs/ARCHITECTURE.md §4.6): which cutout a recipe card shows, how the `cutouts` list of a recipe is
 * updated and pruned, the border rule that rejects device cutouts of dishes cut off by the frame, the tint of a
 * cutout, and the flood fill that makes an AI image (dish on flat light grey) transparent.
 *
 * Same rules in Swift (`PankoKit/Cutout.swift`) and Kotlin (`com.panko.core.Cutout`); vectors in
 * `shared/vectors/cutouts.json`.
 */

export const CARD_PHOTOS = ["full", "cutout"] as const;
export type CardPhotos = (typeof CARD_PHOTOS)[number];
export const CUTOUT_METHODS = ["device", "device+ai", "ai"] as const;
export type CutoutMethod = (typeof CUTOUT_METHODS)[number];

export type CutoutStatus = "ready" | "rejected" | "pending" | "raw" | "failed" | "discarded";
export interface CutoutEntry {
  source: string;
  method: "device" | "ai";
  status: CutoutStatus;
  hash: string | null;
  raw: string | null;
  tint: string | null;
  at: number;
}

/** What a card shows for the recipe's cover. */
export type CoverCutout =
  | { state: "none" } // no cover, or no usable cutout: the normal photo card
  | { state: "off" } // the user discarded the cutout of this cover: photo card, never regenerated automatically
  | { state: "pending" } // AI requested or waiting to be finished: photo card with a sparkle badge
  | { state: "ready"; entry: CutoutEntry };

/** Previous covers whose cutouts are kept (besides the current cover), so undoing a cover change restores them. */
export const CUTOUT_KEEP_PREVIOUS = 2;
export const CUTOUT_MAX_ENTRIES = 12;
/** Longest side of a stored cutout PNG. */
export const CUTOUT_MAX_SIDE = 768;

type RecipeLike = { images?: readonly { hash?: string | null }[] | null; cutouts?: readonly CutoutEntry[] | null };

export function coverHash(r: RecipeLike): string | null {
  return r.images?.[0]?.hash ?? null;
}

export function cutoutsFor(r: RecipeLike, source: string | null = coverHash(r)): CutoutEntry[] {
  if (!source) return [];
  return (r.cutouts ?? []).filter((c) => c.source === source);
}

/** The newest ready entry for the cover wins, whatever its method. */
export function coverCutout(r: RecipeLike): CoverCutout {
  const list = cutoutsFor(r);
  if (!list.length) return { state: "none" };
  if (list.some((c) => c.status === "discarded")) return { state: "off" };
  const ready = list.filter((c) => c.status === "ready" && c.hash).sort((a, b) => b.at - a.at)[0];
  if (ready) return { state: "ready", entry: ready };
  if (list.some((c) => c.status === "pending" || c.status === "raw")) return { state: "pending" };
  return { state: "none" };
}

/** The cover still needs an on-device cutout (device and device+ai modes). */
export function needsDeviceCutout(r: RecipeLike, method: CutoutMethod): boolean {
  if (method === "ai") return false;
  const list = cutoutsFor(r);
  if (!coverHash(r)) return false;
  return !list.some((c) => c.method === "device" || c.status === "discarded" || c.status === "ready");
}

/**
 * The cover should go to the AI. Never a cover with a ready cutout (any method) or a discarded one; a cover the AI
 * failed on only in a batch. `batch` = counting covers for a batch: the one offered when switching to an AI
 * method, or (device+ai on a client that can cut out, `deviceAvailable: true`) the one offered once the on-device pass
 * is done, which holds only the covers the device rejected or failed (never one it hasn't tried). Otherwise the
 * automatic one-by-one request, which in device+ai waits for the device verdict unless this client has no on-device
 * segmentation. With `methodAt` (when the account chose its method) the automatic request only
 * covers a cover set after it (`coverAt`, the wall time of the `images` field's clock).
 */
export function needsAiCutout(r: RecipeLike, method: CutoutMethod, opts: { batch?: boolean; deviceAvailable?: boolean; coverAt?: number; methodAt?: number } = {}): boolean {
  if (method === "device" || !coverHash(r)) return false;
  // One by one only for covers set after the method was chosen; older ones were offered in the batch.
  if (!opts.batch && opts.methodAt !== undefined && (opts.coverAt ?? 0) <= opts.methodAt) return false;
  const list = cutoutsFor(r);
  // a cover that already has a cutout (from the device or the AI) is never sent again, nor one turned off
  if (list.some((c) => c.status === "ready" || c.status === "discarded")) return false;
  // one AI attempt per cover, except a failed one, which a batch (always confirmed by the user) tries again
  const ai = list.find((c) => c.method === "ai");
  if (ai) return opts.batch === true && ai.status === "failed";
  if (method === "ai") return true;
  const device = list.find((c) => c.method === "device");
  if (opts.batch) return opts.deviceAvailable === true ? !!device && (device.status === "rejected" || device.status === "failed") : true;
  if (device) return device.status === "rejected" || device.status === "failed";
  return opts.deviceAvailable === false;
}

/** A cover a batch could send: its recipe's id, when this device last opened it (local, 0 = never) and when the record
 *  last changed (ms). */
export type BatchCandidate = { recipeId: string; viewedAt: number; updatedAt: number };

/**
 * Splits a batch by the month's AI images left (`remaining`, null = no limit): the ones that go now, the rest keep their
 * photo and can be sent later. Order: most recently viewed on this device first, then most recently changed, then by
 * recipe id, so the recipes the user looks at get their cutout first and every client picks the same ones.
 */
export function splitBatch<T extends BatchCandidate>(items: readonly T[], remaining: number | null): { send: T[]; later: T[] } {
  const sorted = [...items].sort((a, b) => b.viewedAt - a.viewedAt || b.updatedAt - a.updatedAt || (a.recipeId < b.recipeId ? -1 : a.recipeId > b.recipeId ? 1 : 0));
  const n = remaining === null ? sorted.length : Math.max(0, Math.min(remaining, sorted.length));
  return { send: sorted.slice(0, n), later: sorted.slice(n) };
}

/** Entries waiting for a client to make the AI image transparent. */
export function rawCutouts(r: RecipeLike): CutoutEntry[] {
  return (r.cutouts ?? []).filter((c) => c.status === "raw" && c.raw);
}

/**
 * Writes `entry` (replacing the entry with the same source and method; a non-discarded entry also clears a
 * `discarded` mark of its source) and prunes: entries of the cover plus those of the `CUTOUT_KEEP_PREVIOUS` most
 * recently written other sources, at most `CUTOUT_MAX_ENTRIES`.
 */
export function putCutout(list: readonly CutoutEntry[], entry: CutoutEntry, cover: string | null): CutoutEntry[] {
  let out = list.filter((c) => !(c.source === entry.source && (c.method === entry.method || c.status === "discarded" || entry.status === "discarded")));
  out.push(entry);
  return pruneCutouts(out, cover);
}

/** Turns the cutout of `source` off: its entries are replaced by one `discarded` mark. */
export function discardCutout(list: readonly CutoutEntry[], source: string, cover: string | null, now: number): CutoutEntry[] {
  return putCutout(list, { source, method: "device", status: "discarded", hash: null, raw: null, tint: null, at: now }, cover);
}

/**
 * Merges two versions of a recipe's `cutouts` (the server's and a device's), so a device that was offline or behind
 * never drops entries another writer added meanwhile (an AI result, another device's cutout). Every entry of both is
 * replayed through `putCutout` from oldest to newest `at` (same `at`: canonical order), so per source and method the
 * newest entry wins and a newer `discarded` mark still turns the cutout off (and a newer real entry turns it on again).
 */
export function mergeCutouts(a: readonly CutoutEntry[] | null | undefined, b: readonly CutoutEntry[] | null | undefined, cover: string | null): CutoutEntry[] {
  const key = (c: CutoutEntry) => JSON.stringify([c.source, c.method, c.status, c.hash, c.raw, c.tint, c.at]);
  const seen = new Set<string>();
  const all: CutoutEntry[] = [];
  for (const c of [...(a ?? []), ...(b ?? [])]) {
    const k = key(c);
    if (seen.has(k)) continue;
    seen.add(k);
    all.push(c);
  }
  all.sort((x, y) => x.at - y.at || (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
  let out: CutoutEntry[] = [];
  for (const c of all) out = putCutout(out, c, cover);
  return out;
}

export function pruneCutouts(list: readonly CutoutEntry[], cover: string | null): CutoutEntry[] {
  const latest = new Map<string, number>();
  for (const c of list) if (c.source !== cover) latest.set(c.source, Math.max(latest.get(c.source) ?? 0, c.at));
  const keep = new Set([...latest.entries()].sort((a, b) => b[1] - a[1]).slice(0, CUTOUT_KEEP_PREVIOUS).map(([s]) => s));
  if (cover) keep.add(cover);
  return list
    .filter((c) => keep.has(c.source))
    .sort((a, b) => (a.source === cover ? 0 : 1) - (b.source === cover ? 0 : 1) || b.at - a.at)
    .slice(0, CUTOUT_MAX_ENTRIES);
}

/** Blob hashes a `cutouts` list references (cutout PNGs and unfinished AI images). */
export function cutoutBlobs(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const c of list as { hash?: unknown; raw?: unknown }[]) {
    if (typeof c?.hash === "string") out.push(c.hash);
    if (typeof c?.raw === "string") out.push(c.raw);
  }
  return out;
}

// ── Pixels ──

/** A device cutout is rejected below this share of opaque pixels (no subject). */
export const CUTOUT_MIN_COVERAGE = 0.02;
/** …or when the mask runs along one image side for at least this share of it (the dish is cut off by the frame). */
export const CUTOUT_MAX_BORDER_RUN = 0.15;

/**
 * Border rule for device cutouts, and for AI images once transparent (an AI image whose dish still touches the
 * frame is a failed cutout: the card keeps the photo). `alpha` is the full-frame mask (one byte per pixel, row major, 0–255, ≥ 128 =
 * subject). Returns `null` when accepted, else `"no_subject"` or `"cut_off"`. A side pixel counts when any pixel within
 * `band` (1 % of the short side, at least 1) of that side is subject.
 */
export function judgeMask(alpha: ArrayLike<number>, w: number, h: number): null | "no_subject" | "cut_off" {
  let opaque = 0;
  for (let i = 0; i < w * h; i++) if (alpha[i]! >= 128) opaque++;
  if (opaque / (w * h) < CUTOUT_MIN_COVERAGE) return "no_subject";
  const band = Math.max(1, Math.round(Math.min(w, h) * 0.01));
  const run = (n: number, hit: (i: number) => boolean) => {
    let best = 0;
    let cur = 0;
    for (let i = 0; i < n; i++) {
      cur = hit(i) ? cur + 1 : 0;
      if (cur > best) best = cur;
    }
    return best / n;
  };
  const col = (x: number, y0: number, dir: number) => {
    for (let d = 0; d < band; d++) if (alpha[(y0 + d * dir) * w + x]! >= 128) return true;
    return false;
  };
  const row = (y: number, x0: number, dir: number) => {
    for (let d = 0; d < band; d++) if (alpha[y * w + x0 + d * dir]! >= 128) return true;
    return false;
  };
  const worst = Math.max(
    run(w, (x) => col(x, 0, 1)),
    run(w, (x) => col(x, h - 1, -1)),
    run(h, (y) => row(y, 0, 1)),
    run(h, (y) => row(y, w - 1, -1)),
  );
  return worst >= CUTOUT_MAX_BORDER_RUN ? "cut_off" : null;
}

/** Average colour of the pixels with alpha ≥ 200 of an RGBA buffer, `#rrggbb` (null when there are none). */
export function cutoutTint(rgba: ArrayLike<number>, w: number, h: number): string | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < w * h; i++) {
    if (rgba[i * 4 + 3]! < 200) continue;
    r += rgba[i * 4]!;
    g += rgba[i * 4 + 1]!;
    b += rgba[i * 4 + 2]!;
    n++;
  }
  if (!n) return null;
  const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * Card background ("aura"): the cutout itself, covering a square `AURA_OVERSCAN` larger than the card on each side
 * (side = longest card side × (1 + 2 × overscan), centred), Gaussian-blurred with a standard deviation of `AURA_BLUR`
 * × that side, then saturated and darkened by `auraMatrix()`, over `auraBase(tint)`, clipped to the card. Same in
 * light and dark mode. Clients compute it once per cutout and cache it.
 */
export const AURA_OVERSCAN = 0.3;
export const AURA_BLUR = 0.08;
export const AURA_SATURATION = 1.5;
export const AURA_BRIGHTNESS = 0.85;
/** Share of the tint in the aura's base colour (the rest is black): shown under the aura and while it loads. */
export const AURA_BASE_SHARE = 0.6;

/** The aura's base colour (`#rrggbb`): the cutout's tint, darkened. */
export function auraBase(tint: string): string {
  return mixHex(tint, "#000000", AURA_BASE_SHARE);
}

/**
 * Colour matrix of the aura, 4 × 5 row-major (rows R, G, B, A; columns r, g, b, a, offset on a 0–1 scale): CSS
 * `saturate(AURA_SATURATION) brightness(AURA_BRIGHTNESS)`.
 */
export function auraMatrix(): number[] {
  const s = AURA_SATURATION;
  const k = AURA_BRIGHTNESS;
  const rows = [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ];
  return [...rows.flatMap((r) => [...r.map((v) => v * k), 0, 0]), 0, 0, 0, 1, 0];
}

/** Mixes `share` of colour `a` into `b` (both `#rrggbb`), in sRGB. */
export function mixHex(a: string, b: string, share: number): string {
  const p = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(a, i) * share + p(b, i) * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

/** Flood fill tolerance (largest channel difference to the background colour) and feather width. */
export const FLOOD_TOLERANCE = 18;
export const FLOOD_FEATHER = 24;

/**
 * Makes the flat background of an AI image transparent, in place: the background colour is the per-channel median
 * of the border pixels; every pixel connected to the border within `FLOOD_TOLERANCE` of it becomes transparent; the
 * pixels next to the background fade in over `FLOOD_FEATHER` more units of difference, then the edge alpha is
 * softened with a 3×3 average. Grey areas enclosed by the dish stay opaque. Returns the share of opaque pixels.
 */
export function floodFillBackground(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): number {
  const n = w * h;
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  const median = (c: number) => {
    const v = border.map((i) => rgba[i * 4 + c]!).sort((a, b) => a - b);
    return v[v.length >> 1]!;
  };
  const bg = [median(0), median(1), median(2)];
  const diff = (i: number) => Math.max(Math.abs(rgba[i * 4]! - bg[0]!), Math.abs(rgba[i * 4 + 1]! - bg[1]!), Math.abs(rgba[i * 4 + 2]! - bg[2]!));
  const isBg = new Uint8Array(n);
  const stack: number[] = [];
  for (const i of border) if (!isBg[i] && diff(i) <= FLOOD_TOLERANCE) (isBg[i] = 1), stack.push(i);
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i / w) | 0;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of next) if (j >= 0 && !isBg[j] && diff(j) <= FLOOD_TOLERANCE) (isBg[j] = 1), stack.push(j);
  }
  const alpha = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (isBg[i]) continue;
    const x = i % w;
    const y = (i / w) | 0;
    const edge = (x > 0 && isBg[i - 1]) || (x < w - 1 && isBg[i + 1]) || (y > 0 && isBg[i - w]) || (y < h - 1 && isBg[i + w]);
    alpha[i] = edge ? Math.max(0, Math.min(255, Math.round(((diff(i) - FLOOD_TOLERANCE) / FLOOD_FEATHER) * 255))) : 255;
  }
  let opaque = 0;
  for (let i = 0; i < n; i++) {
    const x = i % w;
    const y = (i / w) | 0;
    let a = alpha[i]!;
    // soften only around the edge: a pixel whose 3×3 neighbourhood mixes background and dish
    if (x > 0 && y > 0 && x < w - 1 && y < h - 1) {
      let s = 0;
      let mixed = false;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const v = alpha[i + dy * w + dx]!;
          s += v;
          if (v !== a) mixed = true;
        }
      if (mixed) a = Math.round(s / 9);
    }
    rgba[i * 4 + 3] = a;
    if (a >= 128) opaque++;
  }
  return opaque / n;
}

/** Alpha below which `cleanEdges` treats a pixel as edge (its colour is replaced). */
export const EDGE_SOLID = 250;
/** How many pixels deep `cleanEdges` pulls the dish colour into the edge. */
export const EDGE_BLEED = 3;

/**
 * Cleans the edge of a cutout, in place (straight RGBA): first the outermost ring is thinned (each pixel's alpha
 * becomes at most the lowest alpha of its 4 neighbours plus 96; outside the image counts as 0), which trims a
 * one-pixel fringe and steps along jagged edges; then the colour of the semi-transparent pixels (alpha below
 * `EDGE_SOLID`) is replaced by the dish's: in `EDGE_BLEED` rounds, each such pixel with solid 8-neighbours (solid or
 * filled in an earlier round) takes their rounded average colour. That removes halos of the old background (a
 * light ring from the AI's grey, a dark ring from a table) without moving the silhouette.
 */
export function cleanEdges(rgba: Uint8ClampedArray | Uint8Array | number[], w: number, h: number): void {
  const n = w * h;
  const a0 = new Uint8Array(n);
  for (let i = 0; i < n; i++) a0[i] = rgba[i * 4 + 3]!;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : a0[y * w + x]!);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const lo = Math.min(at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1));
      rgba[i * 4 + 3] = Math.min(a0[i]!, lo + 96);
    }
  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i++) solid[i] = rgba[i * 4 + 3]! >= EDGE_SOLID ? 1 : 0;
  for (let round = 0; round < EDGE_BLEED; round++) {
    const filled: [number, number, number, number][] = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (solid[i] || rgba[i * 4 + 3] === 0) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let k = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h && solid[ny * w + nx]) {
              const j = (ny * w + nx) * 4;
              r += rgba[j]!;
              g += rgba[j + 1]!;
              b += rgba[j + 2]!;
              k++;
            }
          }
        if (k) filled.push([i, Math.round(r / k), Math.round(g / k), Math.round(b / k)]);
      }
    for (const [i, r, g, b] of filled) {
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      solid[i] = 1;
    }
  }
}

/** The alpha channel of straight RGBA (for `judgeMask` on a finished AI image). */
export function alphaOf(rgba: ArrayLike<number>, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = rgba[i * 4 + 3]!;
  return out;
}

/** Bounding box of the pixels with alpha ≥ 16, plus `margin` (share of the box's longest side), clamped. */
export function alphaBounds(rgba: ArrayLike<number>, w: number, h: number, margin = 0.04): { x: number; y: number; w: number; h: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (rgba[(y * w + x) * 4 + 3]! >= 16) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const m = Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * margin);
  const x = Math.max(0, x0 - m);
  const y = Math.max(0, y0 - m);
  return { x, y, w: Math.min(w, x1 + 1 + m) - x, h: Math.min(h, y1 + 1 + m) - y };
}
