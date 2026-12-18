/** Space blobs on disk (`/data/blobs/ab/cd/<sha256>`) and `space_blobs` links (AR §5.6). */
import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { makeThumbnail, THUMB_WIDTHS } from "./image-processing";
import { msg } from "./i18n";
import { HttpError, now, sha256Hex } from "./util";

export const BLOB_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"] as const;

/** Type by byte signature (magic numbers). */
export function sniffImage(b: Uint8Array): (typeof BLOB_TYPES)[number] | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(4, 8)) === "ftyp" && /hei[cx]|mif1|msf1|heim|heis/.test(String.fromCharCode(...b.subarray(8, 12)))) return "image/heic";
  return null;
}

export class BlobStore {
  readonly dir: string;
  /** derived thumbnails (`/data/thumbs/ab/<sha256>-w<n>.webp`), regenerable: outside `blobs/` */
  readonly thumbDir: string;
  private readonly thumbsInFlight = new Map<string, Promise<string>>();
  constructor(
    readonly db: Database,
    dataDir: string,
    readonly maxBytes: number,
  ) {
    this.dir = join(dataDir, "blobs");
    this.thumbDir = join(dataDir, "thumbs");
    mkdirSync(this.dir, { recursive: true });
  }

  path(hash: string): string {
    return join(this.dir, hash.slice(0, 2), hash.slice(2, 4), hash);
  }

  thumbPath(hash: string, w: number): string {
    return join(this.thumbDir, hash.slice(0, 2), `${hash}-w${w}.webp`);
  }

  /** Path of the WebP thumbnail of width `w`; generated and stored on disk the first time (one at a time). */
  async thumbnail(hash: string, w: number): Promise<string> {
    const p = this.thumbPath(hash, w);
    if (existsSync(p)) return p;
    const key = `${hash}-${w}`;
    let job = this.thumbsInFlight.get(key);
    if (!job) {
      job = (async () => {
        const out = await makeThumbnail(new Uint8Array(await this.file(hash).arrayBuffer()), w);
        mkdirSync(join(this.thumbDir, hash.slice(0, 2)), { recursive: true });
        const tmp = `${p}.${crypto.randomUUID()}.tmp`;
        await Bun.write(tmp, out);
        renameSync(tmp, p);
        return p;
      })().finally(() => this.thumbsInFlight.delete(key));
      this.thumbsInFlight.set(key, job);
    }
    return job;
  }

  private removeThumbs(hash: string): void {
    for (const w of THUMB_WIDTHS) rmSync(this.thumbPath(hash, w), { force: true });
  }

  exists(hash: string): boolean {
    return existsSync(this.path(hash));
  }

  /** Stores bytes checking hash, size and signature. Returns the type. */
  async put(hash: string, bytes: Uint8Array, declaredType: string | null): Promise<string> {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new HttpError(400, "invalid_request", msg("invalid_hash"));
    if (bytes.length > this.maxBytes) throw new HttpError(413, "payload_too_large");
    const type = sniffImage(bytes);
    if (!type) throw new HttpError(415, "unsupported_media", msg("not_supported_image"));
    if (declaredType && !BLOB_TYPES.includes(declaredType.split(";")[0]!.trim() as never)) throw new HttpError(415, "unsupported_media");
    if (sha256Hex(bytes) !== hash) throw new HttpError(400, "invalid_request", msg("hash_mismatch"));
    const p = this.path(hash);
    if (!existsSync(p)) {
      mkdirSync(join(this.dir, hash.slice(0, 2), hash.slice(2, 4)), { recursive: true });
      const tmp = `${p}.${crypto.randomUUID()}.tmp`;
      await Bun.write(tmp, bytes);
      renameSync(tmp, p);
    }
    this.db.query("INSERT INTO blobs (hash, size, mime, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(hash) DO NOTHING").run(hash, bytes.length, type, now());
    return type;
  }

  /**
   * Links (or re-links) a blob to the space. `created_at` becomes the "last link": re-uploading or importing
   * a photo renews the orphan sweep's grace period.
   */
  link(spaceId: string, hash: string, t = now()): void {
    this.db
      .query("INSERT INTO space_blobs (space_id, hash, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(space_id, hash) DO UPDATE SET created_at = MAX(created_at, excluded.created_at)")
      .run(spaceId, hash, t);
  }

  isLinked(spaceId: string, hash: string): boolean {
    return !!this.db.query("SELECT 1 FROM space_blobs WHERE space_id = ?1 AND hash = ?2").get(spaceId, hash);
  }

  info(hash: string): { size: number; mime: string } | null {
    return this.db.query<{ size: number; mime: string }, [string]>("SELECT size, mime FROM blobs WHERE hash = ?1").get(hash);
  }

  file(hash: string) {
    return Bun.file(this.path(hash));
  }

  totalBytes(): number {
    return this.db.query<{ n: number | null }, []>("SELECT SUM(size) AS n FROM blobs").get()?.n ?? 0;
  }

  /**
   * Orphan sweep (AR §5.6): removes unreferenced links whose last link is older than `olderThan`
   * (grace) and then deletes the files no longer linked to any space, with their thumbnails.
   */
  gc(referenced: (spaceId: string) => Set<string>, olderThan = now() - 24 * 3_600_000): { unlinked: number; deleted: number } {
    let unlinked = 0;
    let deleted = 0;
    const spaces = this.db.query<{ space_id: string }, []>("SELECT DISTINCT space_id FROM space_blobs").all();
    for (const { space_id } of spaces) {
      const refs = referenced(space_id);
      const links = this.db.query<{ hash: string; created_at: number }, [string]>("SELECT hash, created_at FROM space_blobs WHERE space_id = ?1").all(space_id);
      for (const l of links) {
        if (!refs.has(l.hash) && l.created_at < olderThan) {
          this.db.query("DELETE FROM space_blobs WHERE space_id = ?1 AND hash = ?2").run(space_id, l.hash);
          unlinked++;
        }
      }
    }
    const orphans = this.db.query<{ hash: string }, [number]>("SELECT hash FROM blobs WHERE hash NOT IN (SELECT hash FROM space_blobs) AND created_at < ?1").all(olderThan);
    for (const { hash } of orphans) {
      rmSync(this.path(hash), { force: true });
      this.removeThumbs(hash);
      this.db.query("DELETE FROM blobs WHERE hash = ?1").run(hash);
      deleted++;
    }
    return { unlinked, deleted };
  }

  /** Count of files on disk (diagnostics). */
  countFiles(): number {
    let n = 0;
    const walk = (d: string) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else n++;
      }
    };
    walk(this.dir);
    return n;
  }
}
