/**
 * Import file uploads (AR §6.8): presigned PUT URL to an S3-compatible bucket (Bun `S3Client`) or, without S3,
 * to the server itself (`/v1/uploads/{id}/data?exp&sig`, HMAC). `complete` checks existence, size and type.
 */
import { S3Client } from "bun";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { uuidv7 } from "@panko/core/sync";
import type { Services } from "../services";
import { msg } from "../i18n";
import { HttpError, hmacSha256, timingSafeEqual } from "../util";

export type UploadKind = "image" | "pdf" | "audio" | "html" | "frames" | "archive";

export const UPLOAD_RULES: Record<UploadKind, { types: string[]; maxBytes: number }> = {
  image: { types: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"], maxBytes: 15 * 1024 * 1024 },
  pdf: { types: ["application/pdf"], maxBytes: 25 * 1024 * 1024 },
  audio: { types: ["audio/mp4", "audio/x-m4a", "audio/aac", "audio/mpeg", "audio/ogg", "audio/webm", "audio/wav"], maxBytes: 25 * 1024 * 1024 },
  html: { types: ["text/html", "text/plain", "text/markdown"], maxBytes: 10 * 1024 * 1024 },
  frames: { types: ["image/jpeg", "image/png", "image/webp"], maxBytes: 2 * 1024 * 1024 },
  // Exports from other apps (a .zip or a single-recipe file). Maximum: ARCHIVE_MAX_BYTES; does not count toward the daily quota.
  archive: { types: ["application/zip", "application/x-zip-compressed", "application/octet-stream", "application/json"], maxBytes: 512 * 1024 * 1024 },
};

export interface UploadRow {
  id: string;
  user_id: string;
  kind: UploadKind;
  mime: string;
  size: number;
  status: "pending" | "ready";
  storage_key: string;
  filename: string | null;
  created_at: number;
  completed_at: number | null;
  expires_at: number;
}

const PUT_TTL_SEC = 15 * 60;
const PENDING_TTL_MS = 24 * 3_600_000;
const READY_TTL_MS = 7 * 86_400_000;

export class Uploads {
  private readonly s3: S3Client | null;
  private readonly s3Public: S3Client | null;
  readonly localDir: string;

  constructor(private readonly s: Services) {
    const c = s.config.s3;
    this.s3 = c ? new S3Client({ endpoint: c.endpoint, bucket: c.bucket, region: c.region, accessKeyId: c.accessKey, secretAccessKey: c.secretKey }) : null;
    this.s3Public = c ? new S3Client({ endpoint: c.publicEndpoint, bucket: c.bucket, region: c.region, accessKeyId: c.accessKey, secretAccessKey: c.secretKey }) : null;
    this.localDir = join(s.config.dataDir, "uploads");
    mkdirSync(this.localDir, { recursive: true });
  }

  get mode(): "s3" | "local" {
    return this.s3 ? "s3" : "local";
  }

  /** `putBase`: base URL for the local-mode PUT (default PUBLIC_URL; MCP passes MCP_PUBLIC_URL so cloud clients can reach it). */
  create(userId: string, input: { kind: UploadKind; contentType: string; size: number; filename?: string | null }, putBase?: string) {
    const rule = UPLOAD_RULES[input.kind];
    const type = input.contentType.split(";")[0]!.trim().toLowerCase();
    if (!rule.types.includes(type)) throw new HttpError(415, "unsupported_media", msg("upload_type", { kind: input.kind, type }));
    if (input.size <= 0) throw new HttpError(400, "invalid_request", msg("invalid_size"));
    const max = input.kind === "archive" ? this.s.config.archiveMaxBytes : rule.maxBytes;
    if (input.size > max) throw new HttpError(413, "payload_too_large");
    const t = this.s.now();
    const used = this.s.usage.used(userId, "upload_bytes", t);
    if (input.kind !== "archive" && used + input.size > this.s.config.uploadDailyBytes) {
      throw new HttpError(429, "quota_exceeded", msg("upload_quota"), { kind: "upload_bytes", limit: this.s.config.uploadDailyBytes, resetAt: this.s.usage.quota(1, 0, t).resetAt });
    }
    const id = uuidv7(t);
    const key = `imports/${id}`;
    const expiresAt = t + PUT_TTL_SEC * 1000;
    this.s.db
      .query("INSERT INTO uploads (id, user_id, kind, mime, size, status, storage_key, filename, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7, ?8, ?9)")
      .run(id, userId, input.kind, type, input.size, key, input.filename ?? null, t, t + PENDING_TTL_MS);
    if (input.kind !== "archive") this.s.usage.add(userId, "upload_bytes", input.size, t);
    const headers = { "Content-Type": type };
    const putUrl = this.s3Public
      ? this.s3Public.presign(key, { method: "PUT", expiresIn: PUT_TTL_SEC, type })
      : this.localPutUrl(id, expiresAt, putBase);
    return { uploadId: id, putUrl, method: "PUT" as const, headers, expiresAt };
  }

  private localSig(id: string, exp: number): string {
    return hmacSha256(this.s.secret, `upload:${id}:${exp}`);
  }

  localPutUrl(id: string, exp: number, base = this.s.config.publicUrl): string {
    return `${base}/v1/uploads/${id}/data?exp=${exp}&sig=${this.localSig(id, exp)}`;
  }

  /** PUT in local mode (the server acts as the bucket). */
  async putLocal(id: string, exp: number, sig: string, contentType: string | null, body: Uint8Array): Promise<void> {
    if (!timingSafeEqual(sig, this.localSig(id, exp)) || exp < this.s.now()) throw new HttpError(403, "forbidden", msg("bad_signature"));
    const row = this.get(id);
    if (!row || row.status !== "pending") throw new HttpError(404, "not_found");
    if (body.length > row.size) throw new HttpError(413, "payload_too_large");
    if ((contentType ?? "").split(";")[0]!.trim().toLowerCase() !== row.mime) throw new HttpError(400, "invalid_request", msg("content_type_mismatch"));
    await Bun.write(join(this.localDir, id), body);
  }

  get(id: string): UploadRow | null {
    return this.s.db.query<UploadRow, [string]>("SELECT * FROM uploads WHERE id = ?1").get(id);
  }

  /** `complete`: checks that the object exists with the declared size and type. */
  async complete(userId: string, id: string) {
    const row = this.get(id);
    if (!row || row.user_id !== userId) throw new HttpError(404, "not_found");
    if (row.status === "pending") {
      const stat = await this.stat(row);
      if (!stat || stat.size !== row.size || (stat.type && stat.type.split(";")[0]!.trim().toLowerCase() !== row.mime)) {
        await this.remove(row);
        throw new HttpError(400, "invalid_request", msg("upload_mismatch"));
      }
      const t = this.s.now();
      this.s.db.query("UPDATE uploads SET status = 'ready', completed_at = ?1, expires_at = ?2 WHERE id = ?3").run(t, t + READY_TTL_MS, id);
    }
    const r = this.get(id)!;
    return { uploadId: r.id, kind: r.kind, contentType: r.mime, size: r.size, status: r.status };
  }

  private async stat(row: UploadRow): Promise<{ size: number; type: string | null } | null> {
    if (this.s3) {
      try {
        const st = await this.s3.file(row.storage_key).stat();
        return { size: st.size, type: st.type ?? null };
      } catch {
        return null;
      }
    }
    const p = join(this.localDir, row.id);
    if (!existsSync(p)) return null;
    return { size: statSync(p).size, type: null };
  }

  /** The user's `ready` upload of the expected kind, or 400. */
  requireReady(userId: string, id: string, kinds: UploadKind[]): UploadRow {
    const row = this.get(String(id));
    if (!row || row.user_id !== userId || row.status !== "ready" || !kinds.includes(row.kind)) {
      throw new HttpError(400, "invalid_request", msg("upload_not_ready", { id, kinds: kinds.join("/") }));
    }
    return row;
  }

  async bytes(row: UploadRow): Promise<Uint8Array> {
    if (this.s3) return new Uint8Array(await this.s3.file(row.storage_key).arrayBuffer());
    return new Uint8Array(await Bun.file(join(this.localDir, row.id)).arrayBuffer());
  }

  /** Presigned GET URL (10 min) for the AI provider to read from the bucket; null in local mode. Not logged. */
  presignGet(row: UploadRow): string | null {
    return this.s3Public ? this.s3Public.presign(row.storage_key, { method: "GET", expiresIn: 600 }) : null;
  }

  async remove(row: UploadRow): Promise<void> {
    try {
      if (this.s3) await this.s3.file(row.storage_key).delete();
      else rmSync(join(this.localDir, row.id), { force: true });
    } catch {
      /* no longer exists */
    }
    this.s.db.query("DELETE FROM uploads WHERE id = ?1").run(row.id);
  }

  /** Sweep: pending for more than 24 h and import files older than 7 days. */
  async sweep(): Promise<number> {
    const rows = this.s.db.query<UploadRow, [number]>("SELECT * FROM uploads WHERE expires_at < ?1").all(this.s.now());
    for (const r of rows) await this.remove(r);
    return rows.length;
  }
}
