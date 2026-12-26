/** Cutout card rules against shared/vectors/cutouts.json (docs/ARCHITECTURE.md §4.6). */
import { describe, expect, test } from "bun:test";
import {
  AURA_BASE_SHARE,
  AURA_BLUR,
  AURA_BRIGHTNESS,
  AURA_OVERSCAN,
  AURA_SATURATION,
  CUTOUT_KEEP_PREVIOUS,
  CUTOUT_MAX_BORDER_RUN,
  CUTOUT_MAX_ENTRIES,
  CUTOUT_MAX_SIDE,
  CUTOUT_MIN_COVERAGE,
  EDGE_BLEED,
  EDGE_SOLID,
  FLOOD_FEATHER,
  FLOOD_TOLERANCE,
  alphaBounds,
  auraBase,
  auraMatrix,
  cleanEdges,
  coverCutout,
  cutoutTint,
  floodFillBackground,
  judgeMask,
  mixHex,
  needsAiCutout,
  needsDeviceCutout,
  putCutout,
  splitBatch,
} from "../src/domain/cutout";
import { referencedBlobs } from "../src/sync/engine";
import { vector } from "./helpers";

const v = vector("cutouts.json");

test("constants", () => {
  expect(v.constants).toEqual({
    keepPrevious: CUTOUT_KEEP_PREVIOUS,
    maxEntries: CUTOUT_MAX_ENTRIES,
    maxSide: CUTOUT_MAX_SIDE,
    minCoverage: CUTOUT_MIN_COVERAGE,
    maxBorderRun: CUTOUT_MAX_BORDER_RUN,
    floodTolerance: FLOOD_TOLERANCE,
    floodFeather: FLOOD_FEATHER,
    edgeSolid: EDGE_SOLID,
    edgeBleed: EDGE_BLEED,
    auraOverscan: AURA_OVERSCAN,
    auraBlur: AURA_BLUR,
    auraSaturation: AURA_SATURATION,
    auraBrightness: AURA_BRIGHTNESS,
    auraBaseShare: AURA_BASE_SHARE,
  });
});

describe("selection", () => {
  for (const c of v.select)
    test(c.name, () => {
      const s = coverCutout(c.recipe);
      expect(s.state === "ready" ? { state: "ready", hash: s.entry.hash } : { state: s.state }).toEqual(c.expect);
    });
});

describe("what a cover needs", () => {
  const recipes = Object.fromEntries(v.select.map((c: any) => [c.name, c.recipe]));
  for (const c of v.needs)
    test(`${c.name} / ${c.method}`, () => {
      const r = recipes[c.name];
      expect(needsDeviceCutout(r, c.method)).toBe(c.device);
      expect(needsAiCutout(r, c.method, { batch: true })).toBe(c.aiBatch);
      // device+ai on a client that cuts out: the batch after the on-device pass, only covers the device rejected
      expect(needsAiCutout(r, c.method, { batch: true, deviceAvailable: true })).toBe(c.aiBatchDevice);
      expect(needsAiCutout(r, c.method, { deviceAvailable: true })).toBe(c.aiAuto);
      expect(needsAiCutout(r, c.method, { deviceAvailable: false })).toBe(c.aiAutoNoDevice);
      // covers older than the method choice: only by batch (`coverAt`/`methodAt` are wall times in ms)
      expect(needsAiCutout(r, c.method, { deviceAvailable: false, coverAt: 1000, methodAt: 2000 })).toBe(c.aiAutoOldCover);
      expect(needsAiCutout(r, c.method, { deviceAvailable: false, coverAt: 3000, methodAt: 2000 })).toBe(c.aiAutoNewCover);
    });
});

describe("batch split by the month's images left", () => {
  for (const c of v.batch)
    test(c.name, () => {
      const r = splitBatch(c.items, c.remaining);
      expect({ send: r.send.map((x) => x.recipeId), later: r.later.map((x) => x.recipeId) }).toEqual({ send: c.send, later: c.later });
    });
});

describe("put and prune", () => {
  for (const c of v.put) test(c.name, () => expect(putCutout(c.list, c.entry, c.cover)).toEqual(c.expect));
});

describe("border rule", () => {
  for (const c of v.judge)
    test(c.name, () => {
      const rows: string[] = c.rows;
      const w = rows[0]!.length;
      const a = new Uint8Array(w * rows.length);
      rows.forEach((r, y) => [...r].forEach((ch, x) => (a[y * w + x] = ch === "#" ? 255 : 0)));
      expect(judgeMask(a, w, rows.length)).toBe(c.expect);
    });
});

test("flood fill, tint and bounds", () => {
  const { w, h } = v.flood;
  const img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - 24, y - 20);
      let c = [230, 230, 230];
      if (d < 14) c = [200, 60, 40];
      if (d < 4) c = [230, 230, 230];
      if (d >= 13.5 && d < 14.5) c = [215, 145, 135];
      img.set([...c, 255], (y * w + x) * 4);
    }
  const share = floodFillBackground(img, w, h);
  expect(Math.round(share * 1000) / 1000).toBe(v.flood.opaqueShare);
  for (const p of v.flood.points) expect([p.x, p.y, img[(p.y * w + p.x) * 4 + 3]]).toEqual([p.x, p.y, p.alpha]);
  expect(cutoutTint(img, w, h)).toBe(v.flood.tint);
  expect(alphaBounds(img, w, h)).toEqual(v.flood.bounds);
});

test("mix", () => {
  for (const c of v.mix) expect(mixHex(c.tint, c.card, c.share)).toBe(c.expect);
});

test("aura", () => {
  for (const c of v.aura.base) expect(auraBase(c.tint)).toBe(c.expect);
  const m = auraMatrix();
  expect(m.length).toBe(20);
  m.forEach((x, i) => expect(x).toBeCloseTo(v.aura.matrix[i], 6));
});

test("clean edges", () => {
  const { w, h } = v.edges;
  const px = (rows: string[]) => Uint8Array.from(rows.join("").match(/../g)!.map((b: string) => parseInt(b, 16)));
  const img = px(v.edges.input);
  expect(img.length).toBe(w * h * 4);
  cleanEdges(img, w, h);
  expect(Array.from(img)).toEqual(Array.from(px(v.edges.expect)));
});

test("cutout blobs are referenced by the record", () => {
  const rec = { type: "recipe", fields: { images: { v: [{ hash: "a".repeat(64) }], t: "" }, cutouts: { v: v.put[0].expect, t: "" } } } as never;
  expect(referencedBlobs(rec).sort()).toEqual(["a".repeat(64), "2".repeat(64)].sort());
});
