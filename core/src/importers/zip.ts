/** Minimal ZIP reader (stored + deflate), no dependencies. `DecompressionStream` if available; otherwise, TS inflate. */
import { inflateRawSync } from "./inflate";

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  offset: number;
}

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

/** Zip signature: `PK 03 04`, `PK 05 06` (empty zip) or `PK 07 08`. */
export function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 3 && b[3] === 4) || (b[2] === 5 && b[3] === 6) || (b[2] === 7 && b[3] === 8));
}

/** Central directory entries. Throws if not a valid zip. */
export function zipEntries(bytes: Uint8Array): ZipEntry[] {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip: central directory not found");
  const count = u16(bytes, eocd + 10);
  let p = u32(bytes, eocd + 16);
  const decoder = new TextDecoder("utf-8");
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (u32(bytes, p) !== 0x02014b50) throw new Error("zip: corrupt central directory");
    const method = u16(bytes, p + 10);
    const compressedSize = u32(bytes, p + 20);
    const size = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    const offset = u32(bytes, p + 42);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, method, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const hasStreams = typeof (globalThis as { DecompressionStream?: unknown }).DecompressionStream === "function";

async function inflateRaw(data: Uint8Array, size: number): Promise<Uint8Array> {
  if (!hasStreams) return inflateRawSync(data, size);
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Maximum uncompressed size of an entry (docs/IMPORTERS.md §4.1). */
export const MAX_ENTRY_BYTES = 100 * 1024 * 1024;

function entryData(bytes: Uint8Array, e: ZipEntry): Uint8Array {
  const p = e.offset;
  if (u32(bytes, p) !== 0x04034b50) throw new Error("unreadable");
  if (e.method !== 0 && e.method !== 8) throw new Error("unsupported_compression");
  if (e.size > MAX_ENTRY_BYTES) throw new Error("too_large");
  const start = p + 30 + u16(bytes, p + 26) + u16(bytes, p + 28);
  return bytes.subarray(start, start + e.compressedSize);
}

/** Uncompressed bytes of an entry. Throws `unsupported_compression`, `too_large` or `unreadable`. */
export async function readZipEntry(bytes: Uint8Array, e: ZipEntry): Promise<Uint8Array> {
  const data = entryData(bytes, e);
  if (e.method === 0) return data.slice();
  try {
    return await inflateRaw(data, e.size);
  } catch {
    throw new Error("unreadable");
  }
}

/** Same as `readZipEntry`, synchronous (TS inflate): for reading small entries while detecting the format. */
export function readZipEntrySync(bytes: Uint8Array, e: ZipEntry): Uint8Array {
  const data = entryData(bytes, e);
  if (e.method === 0) return data.slice();
  try {
    return inflateRawSync(data, e.size);
  } catch {
    throw new Error("unreadable");
  }
}

export async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  if (!hasStreams) {
    // gzip header (RFC 1952): 10 bytes + optional fields.
    if (data[0] !== 0x1f || data[1] !== 0x8b || data[2] !== 8) throw new Error("invalid gzip");
    const flg = data[3]!;
    let p = 10;
    if (flg & 4) p += 2 + (data[p]! | (data[p + 1]! << 8));
    if (flg & 8) while (data[p++] !== 0);
    if (flg & 16) while (data[p++] !== 0);
    if (flg & 2) p += 2;
    return inflateRawSync(data.subarray(p, data.length - 8));
  }
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/* ------------------------------------------------------------------ writer */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (IEEE 802.3), as ZIP uses it. */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipInput {
  name: string;
  data: Uint8Array;
  /** Deflate this entry (when `CompressionStream` exists; otherwise it's stored). Photos are better stored. */
  compress?: boolean;
}

const hasCompression = typeof (globalThis as { CompressionStream?: unknown }).CompressionStream === "function";

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Minimal ZIP writer (stored + deflate, no zip64, UTF-8 names). Readable by `zipEntries`/`readZipEntry` and any unzip. */
export async function writeZip(files: ZipInput[], date = new Date()): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = encoder.encode(f.name);
    const crc = crc32(f.data);
    let body = f.data;
    let method = 0;
    if (f.compress && hasCompression) {
      const deflated = await deflateRaw(f.data);
      if (deflated.length < f.data.length) {
        body = deflated;
        method = 8;
      }
    }
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    chunks.push(local, body);
    central.push(cd);
    offset += local.length + body.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let p = 0;
  for (const c of [...chunks, ...central, end]) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}
