/** WebP blob thumbnails (`?w=480|1200`) and normalization of the photos the server stores (AR §5.6). */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { normalizeStoredImage } from "../src/image-processing";
import { makeServer, sha256, type Session, type TestServer } from "./helpers";

let srv: TestServer;
afterEach(() => srv?.close());

const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } });
const png = async (w: number, h: number) => new Uint8Array(await solid(w, h).png().toBuffer());
const jpeg = async (w: number, h: number, opts: { orientation?: number; quality?: number } = {}) => {
  let s = solid(w, h).jpeg({ quality: opts.quality ?? 80 });
  if (opts.orientation) s = s.withMetadata({ orientation: opts.orientation });
  return new Uint8Array(await s.toBuffer());
};
const dims = async (b: Uint8Array) => {
  const m = await sharp(b).metadata();
  return { format: m.format, width: m.width, height: m.height };
};

async function setup(): Promise<{ ana: Session; space: string }> {
  srv = makeServer({ PANKO_OPEN_SIGNUP: "true" });
  const ana = await srv.register("ana@panko.test", { locale: "es-ES" });
  return { ana, space: ana.user.personalSpaceId };
}
/** blob stored directly (originals may be > 1600 px: predating the rule) */
async function putBlob(_token: string, space: string, bytes: Uint8Array, _type = "image/png") {
  const h = sha256(bytes);
  await srv.services.blobs.put(h, bytes, null);
  srv.services.blobs.link(space, h);
  return h;
}
const getRaw = (path: string, token: string, method = "GET", headers: Record<string, string> = {}) =>
  srv.fetch(new Request(`http://panko.test${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...headers } }));

describe("WebP thumbnails", () => {
  test("longest side ≤ w, no upscaling, EXIF, ETag/304, HEAD and disk cache", async () => {
    const { ana, space } = await setup();
    const big = await putBlob(ana.token, space, await png(3000, 2000));
    const res = await getRaw(`/v1/spaces/${space}/blobs/${big}?w=480`, ana.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("etag")).toBe(`"${big}-w480"`);
    expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    const body = new Uint8Array(await res.arrayBuffer());
    expect(Number(res.headers.get("content-length"))).toBe(body.length);
    expect(await dims(body)).toEqual({ format: "webp", width: 480, height: 320 });
    expect(existsSync(srv.services.blobs.thumbPath(big, 480))).toBe(true);
    expect(await dims(new Uint8Array(await (await getRaw(`/v1/spaces/${space}/blobs/${big}?w=1200`, ana.token)).arrayBuffer()))).toMatchObject({ width: 1200, height: 800 });

    const nm = await getRaw(`/v1/spaces/${space}/blobs/${big}?w=480`, ana.token, "GET", { "If-None-Match": `"${big}-w480"` });
    expect(nm.status).toBe(304);
    expect(nm.headers.get("etag")).toBe(`"${big}-w480"`);
    // The original's ETag is not valid for the thumbnail (and vice versa).
    expect((await getRaw(`/v1/spaces/${space}/blobs/${big}?w=480`, ana.token, "GET", { "If-None-Match": `"${big}"` })).status).toBe(200);
    const head = await getRaw(`/v1/spaces/${space}/blobs/${big}?w=480`, ana.token, "HEAD");
    expect([head.status, head.headers.get("content-type"), head.headers.get("content-length")]).toEqual([200, "image/webp", String(body.length)]);
    // Without `w`, the original.
    const orig = await getRaw(`/v1/spaces/${space}/blobs/${big}`, ana.token);
    expect([orig.headers.get("content-type"), orig.headers.get("etag")]).toEqual(["image/png", `"${big}"`]);

    // Smaller than w: not upscaled, but served as WebP.
    const small = await putBlob(ana.token, space, await png(100, 50));
    expect(await dims(new Uint8Array(await (await getRaw(`/v1/spaces/${space}/blobs/${small}?w=1200`, ana.token)).arrayBuffer()))).toEqual({ format: "webp", width: 100, height: 50 });
    // EXIF orientation 6 (90°): stored 600×300 → displayed 300×600.
    const rotated = await putBlob(ana.token, space, await jpeg(600, 300, { orientation: 6 }), "image/jpeg");
    expect(await dims(new Uint8Array(await (await getRaw(`/v1/spaces/${space}/blobs/${rotated}?w=480`, ana.token)).arrayBuffer()))).toMatchObject({ width: 240, height: 480 });
  });

  test("unsupported w → 400; undecodable → 415; no access → 404/403; the sweep deletes thumbnails", async () => {
    const { ana, space } = await setup();
    const h = await putBlob(ana.token, space, await png(800, 600));
    for (const w of ["320", "1024", "abc", "480.0", ""]) {
      const r = await getRaw(`/v1/spaces/${space}/blobs/${h}?w=${w}`, ana.token);
      expect([w, r.status, (await r.json()).error.code]).toEqual([w, 400, "invalid_request"]);
    }
    // Valid JPEG signature but broken content.
    const broken = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(200).fill(7)]);
    const bh = await putBlob(ana.token, space, broken, "image/jpeg");
    const r415 = await getRaw(`/v1/spaces/${space}/blobs/${bh}?w=480`, ana.token);
    expect(r415.status).toBe(415);
    expect((await r415.json()).error.code).toBe("not_an_image");
    expect(existsSync(srv.services.blobs.thumbPath(bh, 480))).toBe(false);

    const luis = await srv.register("luis@panko.test", { locale: "es-ES" });
    expect((await getRaw(`/v1/spaces/${space}/blobs/${h}?w=480`, luis.token)).status).not.toBe(200);

    expect((await getRaw(`/v1/spaces/${space}/blobs/${h}?w=480`, ana.token)).status).toBe(200);
    expect(existsSync(srv.services.blobs.thumbPath(h, 480))).toBe(true);
    srv.services.db.query("UPDATE space_blobs SET created_at = 0").run();
    srv.services.db.query("UPDATE blobs SET created_at = 0").run();
    expect(srv.services.gcBlobs(Date.now())).toEqual({ unlinked: 2, deleted: 2 });
    expect(existsSync(srv.services.blobs.thumbPath(h, 480))).toBe(false);
  });
});

describe("photos uploaded by clients", () => {
  test("PUT rejects with 422 photo_too_large if the longest side > PHOTO_MAX_SIDE or size > PHOTO_MAX_BYTES", async () => {
    srv = makeServer({ PHOTO_MAX_BYTES: "20000" });
    const ana = await srv.register("ana@panko.test", { locale: "es-ES" });
    const space = ana.user.personalSpaceId;
    const put = (b: Uint8Array) => srv.req("PUT", `/v1/spaces/${space}/blobs/${sha256(b)}`, { token: ana.token, raw: b, headers: { "Content-Type": "image/png" } });
    const wide = await put(await png(1601, 10));
    expect([wide.status, wide.body.error.code]).toEqual([422, "photo_too_large"]);
    expect(wide.body.error.message).toContain("1600 px");
    expect((await put(await png(1600, 10))).status).toBe(204);
    const noisy = new Uint8Array(await sharp({ create: { width: 200, height: 200, channels: 3, background: "#000", noise: { type: "gaussian", mean: 128, sigma: 60 } } }).png().toBuffer());
    expect(noisy.length).toBeGreaterThan(20000);
    expect((await put(noisy)).status).toBe(422);
  });
});

describe("photos stored by the server", () => {
  test("JPEG ≤ 1600 px, quality 82, EXIF applied; a JPEG that already fits and weighs ≤ 500 KB stays as is", async () => {
    const bigPng = await normalizeStoredImage(await png(4000, 3000));
    expect(await dims(bigPng.bytes)).toEqual({ format: "jpeg", width: 1600, height: 1200 });
    expect([bigPng.width, bigPng.height]).toEqual([1600, 1200]);

    const okJpeg = await jpeg(1200, 800);
    expect(okJpeg.length).toBeLessThanOrEqual(500 * 1024);
    const kept = await normalizeStoredImage(okJpeg);
    expect(kept.bytes).toBe(okJpeg);
    expect([kept.width, kept.height]).toEqual([1200, 800]);

    const bigJpeg = await normalizeStoredImage(await jpeg(2400, 1800));
    expect(await dims(bigJpeg.bytes)).toEqual({ format: "jpeg", width: 1600, height: 1200 });

    // Small but PNG → JPEG of the same size (no upscaling).
    expect(await dims((await normalizeStoredImage(await png(300, 200))).bytes)).toEqual({ format: "jpeg", width: 300, height: 200 });

    // EXIF 6: the rotation is applied and the tag removed.
    const rot = await normalizeStoredImage(await jpeg(2000, 1000, { orientation: 6 }));
    const m = await sharp(rot.bytes).metadata();
    expect([m.width, m.height, m.orientation ?? 1]).toEqual([800, 1600, 1]);

    // Undecodable: the bytes are returned as is (BlobStore decides).
    const junk = Uint8Array.from([1, 2, 3]);
    expect((await normalizeStoredImage(junk)).bytes).toBe(junk);
  });
});
