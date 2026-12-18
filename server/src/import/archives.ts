/**
 * Server-side import of exports from other apps (docs/IMPORTERS.md §3: Crouton, Paprika, Mela, Recipe Keeper,
 * schema.org and Mealie). Reuses the importers from `@panko/core/importers` and the same rules as the clients: never
 * overwrites or deletes; skips recipes that already exist (same id, same source URL or same normalized title);
 * restores one with the same id that was in the trash; tags matched by name; full-size photos as blobs.
 *
 * Server extra: `createdAt` per recipe from an optional map `{ id or title → date }` (dates from another source) and,
 * with `overwriteCreatedAt`, also for recipes that already existed.
 */
import { archiveEntries, archiveImages, archiveRecipeId, archiveToPankoRecipe, detectFormat, importArchive, normalizedName } from "@panko/core/importers";
import { recipeToRecord } from "@panko/core/recipe";
import { uuidv4, uuidv7 } from "@panko/core/sync";
import type { UserRow } from "../accounts";
import type { Services } from "../services";
import { jobErrorMessage, msg, t, userLang } from "../i18n";
import { HttpError, parseJson, sha256Hex } from "../util";
import { normalizeStoredImage } from "../image-processing";
import { imageSize } from "./images";
import type { Uploads } from "./uploads";

export interface ArchiveImportRequest {
  uploadId: string;
  /** Creation dates: key = the recipe's id at the source (UUID) or its title; value = epoch ms, epoch s or ISO date. */
  createdAt?: Record<string, number | string>;
  /** Also applies the map's dates to recipes already in the space (which are skipped). */
  overwriteCreatedAt?: boolean;
  /** Space folders in which to put every imported recipe. */
  collectionIds?: string[];
}

export const ARCHIVE_IMPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["uploadId"],
  properties: {
    uploadId: { type: "string", pattern: "^[0-9a-f-]{36}$" },
    createdAt: { type: "object", maxProperties: 20000, additionalProperties: { type: ["number", "string"] } },
    overwriteCreatedAt: { type: "boolean" },
    collectionIds: { type: "array", maxItems: 50, items: { type: "string", pattern: "^[0-9a-f-]{36}$" } },
  },
};

type Status = "queued" | "running" | "done" | "failed";

interface Row {
  id: string;
  user_id: string;
  space_id: string;
  upload_id: string | null;
  format: string | null;
  status: Status;
  done: number;
  total: number;
  options: string;
  summary: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

export interface ArchiveSummary {
  imported: { id: string; title: string }[];
  skipped: { id: string | null; title: string; reason: "same_id" | "same_url" | "same_title" }[];
  failed: { name: string; error: string }[];
  /** Existing recipes that got the date from the map (`overwriteCreatedAt`). */
  datesUpdated: number;
  tagsCreated: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Map date → epoch ms (numbers < 1e11 are taken as seconds). null if invalid. */
export function parseDate(v: number | string | undefined): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v < 1e11 ? v * 1000 : v) : null;
  const s = v.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return parseDate(Number(s));
  const t = Date.parse(s);
  return Number.isFinite(t) && t > 0 ? t : null;
}

export class ArchiveImports {
  private running = new Set<Promise<void>>();

  constructor(
    private readonly s: Services,
    private readonly uploads: Uploads,
  ) {}

  /** `POST /v1/spaces/{id}/archive-imports`: checks and enqueues. */
  create(user: UserRow, spaceId: string, req: ArchiveImportRequest) {
    this.s.accounts.requireRole(spaceId, user.id, "editor");
    const up = this.uploads.requireReady(user.id, req.uploadId, ["archive"]);
    const active = this.s.db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM archive_imports WHERE user_id = ?1 AND status IN ('queued','running')").get(user.id)!.n;
    if (active >= 2) throw new HttpError(429, "rate_limited", msg("archive_busy"));
    const t = this.s.now();
    const id = uuidv7(t);
    const options = { createdAt: req.createdAt ?? {}, overwriteCreatedAt: req.overwriteCreatedAt === true, collectionIds: req.collectionIds ?? [], filename: up.filename };
    this.s.db
      .query("INSERT INTO archive_imports (id, user_id, space_id, upload_id, status, options, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'queued', ?5, ?6, ?6)")
      .run(id, user.id, spaceId, up.id, JSON.stringify(options), t);
    const p = this.run(id)
      .catch((e) => this.fail(id, e))
      .finally(() => this.running.delete(p));
    this.running.add(p);
    return this.toJson(this.row(id)!);
  }

  get(user: UserRow, id: string) {
    const r = this.row(id);
    if (!r || r.user_id !== user.id) throw new HttpError(404, "not_found");
    return this.toJson(r);
  }

  list(user: UserRow, limit = 20) {
    return { items: this.s.db.query<Row, [string, number]>("SELECT * FROM archive_imports WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ?2").all(user.id, limit).map((r) => this.toJson(r)) };
  }

  async idle(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running]);
  }

  toJson(r: Row) {
    return {
      id: r.id,
      spaceId: r.space_id,
      format: r.format,
      status: r.status,
      progress: { done: r.done, total: r.total },
      summary: parseJson<ArchiveSummary | null>(r.summary ?? "", null),
      error: parseJson<{ code: string; message: string } | null>(r.error ?? "", null),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      finishedAt: r.finished_at,
    };
  }

  private row(id: string): Row | null {
    return this.s.db.query<Row, [string]>("SELECT * FROM archive_imports WHERE id = ?1").get(id);
  }

  private event(r: Row): void {
    this.s.events.send(r.user_id, "archiveImport", { id: r.id, status: r.status, done: r.done, total: r.total });
  }

  private fail(id: string, e: unknown): void {
    const code = e instanceof HttpError ? e.code : "internal";
    // no request: in the language of the importer's profile
    const owner = this.row(id);
    const lang = userLang(owner ? this.s.accounts.userById(owner.user_id)?.locale : null);
    const message = e instanceof HttpError ? e.localized(lang) : jobErrorMessage(lang, "internal");
    if (!(e instanceof HttpError)) this.s.log.error(`archive import ${id}`, e);
    const now = this.s.now();
    this.s.db.query("UPDATE archive_imports SET status = 'failed', error = ?1, updated_at = ?2, finished_at = ?2 WHERE id = ?3").run(JSON.stringify({ code, message }), now, id);
    const r = this.row(id);
    if (r) this.event(r);
    void this.dropUpload(r);
  }

  private async dropUpload(r: Row | null): Promise<void> {
    const up = r?.upload_id ? this.uploads.get(r.upload_id) : null;
    if (up) await this.uploads.remove(up);
  }

  private async run(id: string): Promise<void> {
    await Promise.resolve();
    const r = this.row(id)!;
    const opts = parseJson<{ createdAt: Record<string, number | string>; overwriteCreatedAt: boolean; collectionIds: string[]; filename: string | null }>(r.options, {
      createdAt: {},
      overwriteCreatedAt: false,
      collectionIds: [],
      filename: null,
    });
    const user = this.s.accounts.userById(r.user_id);
    const up = r.upload_id ? this.uploads.get(r.upload_id) : null;
    if (!user || !up) throw new HttpError(400, "invalid_request", msg("upload_gone"));
    const bytes = await this.uploads.bytes(up);
    // without a name, the format comes from the content alone (§4.2: the extension only breaks JSON ties)
    const fileName = opts.filename ?? "upload";
    const det = detectFormat(fileName, bytes);
    if (det.format === "unknown") throw new HttpError(422, "unknown_format");
    // Initial estimate (candidate entries); `importArchive` refines it when opening entries with several recipes.
    const total = det.container === "zip" ? archiveEntries(bytes).length : 1;
    if (!total) throw new HttpError(422, "unknown_format");
    const t0 = this.s.now();
    this.s.db.query("UPDATE archive_imports SET status = 'running', format = ?1, total = ?2, updated_at = ?3 WHERE id = ?4").run(det.format, total, t0, id);
    this.event(this.row(id)!);

    const spaceId = r.space_id;
    // no request: per-recipe failures go in the language of the importer's profile
    const lang = userLang(user.locale);
    const write = (type: "recipe" | "tag" | "collection", rid: string, values: Record<string, unknown>) => {
      const res = this.s.records.write(spaceId, type, rid, values, { updatedBy: user.id, personalSpaceId: user.personal_space_id });
      if (!res.ok) throw new Error(t(lang, "archive_save_failed", { reason: res.rejection?.reason ?? t(lang, "archive_rejected") }));
    };

    // What is already in the space (to avoid duplicates).
    const recipes = this.s.records.list(spaceId, "recipe");
    const urlOf = (v: Record<string, unknown>) => ((v.source as { url?: string | null } | null)?.url ?? "").trim();
    const byUrl = new Map<string, string>();
    const byTitle = new Map<string, string>();
    for (const rec of recipes) {
      const u = urlOf(rec.values);
      if (u) byUrl.set(u, rec.id);
      byTitle.set(normalizedName(String(rec.values.title ?? "")), rec.id);
    }
    const tagsByKey = new Map(this.s.records.list(spaceId, "tag").map((tg) => [normalizedName(String(tg.values.name ?? "")), tg.id]));
    const collectionsByKey = new Map(this.s.records.list(spaceId, "collection").map((c) => [normalizedName(String(c.values.name ?? "")), c.id]));
    const dates = new Map<string, number>();
    for (const [k, v] of Object.entries(opts.createdAt)) {
      const d = parseDate(v);
      if (d !== null) dates.set(UUID.test(k.trim()) ? k.trim().toLowerCase() : normalizedName(k), d);
    }

    const summary: ArchiveSummary = { imported: [], skipped: [], failed: [], datesUpdated: 0, tagsCreated: 0 };
    let done = 0;
    let knownTotal = total;
    for await (const item of importArchive(fileName, bytes, det)) {
      const entryName = item.entry.split("/").pop() ?? item.entry;
      done++;
      if (item.total !== knownTotal) {
        knownTotal = item.total;
        this.s.db.query("UPDATE archive_imports SET total = ?1 WHERE id = ?2").run(knownTotal, id);
      }
      try {
        if (!item.recipe) {
          summary.failed.push({ name: entryName, error: item.error ?? "unreadable" });
          continue;
        }
        const a = item.recipe;
        const title = a.title || entryName.replace(/\.[a-z]+(#\d+)?$/i, "");
        const key = normalizedName(title);
        const rid = archiveRecipeId(a);
        const date = dates.get(rid) ?? dates.get(key) ?? null;
        const existing = this.s.records.values(spaceId, "recipe", rid);
        const tombstone = !!existing && existing.deleted === true;
        const sameId = existing && !tombstone ? rid : null;
        const url = a.sourceURL?.trim() ?? "";
        const match = sameId ?? (url ? byUrl.get(url) : undefined) ?? byTitle.get(key) ?? null;
        if (match) {
          summary.skipped.push({ id: match, title, reason: sameId ? "same_id" : url && byUrl.get(url) === match ? "same_url" : "same_title" });
          if (opts.overwriteCreatedAt && date !== null) {
            const cur = this.s.records.values(spaceId, "recipe", match);
            if (cur && cur.createdAt !== date) {
              write("recipe", match, { createdAt: date });
              summary.datesUpdated++;
            }
          }
          continue;
        }
        const tagIds: string[] = [];
        for (const tg of a.tags) {
          const k = normalizedName(tg.name);
          let tid = tagsByKey.get(k);
          if (!tid) {
            tid = uuidv4();
            write("tag", tid, { name: tg.name.slice(0, 60), color: tg.color, createdAt: this.s.now(), deleted: false });
            tagsByKey.set(k, tid);
            summary.tagsCreated++;
          }
          if (!tagIds.includes(tid)) tagIds.push(tid);
        }
        const collectionIds = [...opts.collectionIds];
        for (const f of a.folders) {
          const k = normalizedName(f);
          let cid = collectionsByKey.get(k);
          if (!cid) {
            cid = uuidv4();
            write("collection", cid, { name: f.slice(0, 100), createdAt: this.s.now(), deleted: false });
            collectionsByKey.set(k, cid);
          }
          if (!collectionIds.includes(cid)) collectionIds.push(cid);
        }
        const images: { hash: string; width?: number; height?: number }[] = [];
        for (const img of archiveImages(a).slice(0, 20)) {
          const norm = await normalizeStoredImage(img.bytes); // JPEG ≤ 1600 px, quality 82 (AR §5.6)
          const hash = sha256Hex(norm.bytes);
          if (images.some((i) => i.hash === hash)) continue;
          try {
            await this.s.blobs.put(hash, norm.bytes, null);
          } catch {
            continue; // GIF or another format not accepted as a blob
          }
          this.s.blobs.link(spaceId, hash);
          const size = norm.width && norm.height ? { width: norm.width, height: norm.height } : imageSize(norm.bytes);
          images.push(size && size.width > 0 && size.height > 0 ? { hash, width: size.width, height: size.height } : { hash });
        }
        const draft = { ...archiveToPankoRecipe(a), title: title.slice(0, 300), images };
        const values = recipeToRecord(draft, { tagIds, collectionIds, createdAt: date ?? a.createdAt ?? this.s.now() });
        write("recipe", rid, values);
        if (url) byUrl.set(url, rid);
        byTitle.set(key, rid);
        summary.imported.push({ id: rid, title });
      } catch (e) {
        summary.failed.push({ name: item.recipe?.title || entryName, error: e instanceof HttpError ? e.localized(lang) : (e as Error).message });
      } finally {
        const now = this.s.now();
        this.s.db.query("UPDATE archive_imports SET done = ?1, updated_at = ?2 WHERE id = ?3").run(done, now, id);
        if (done % 10 === 0) this.event(this.row(id)!);
        await Bun.sleep(0);
      }
    }
    const finishedAt = this.s.now();
    this.s.db.query("UPDATE archive_imports SET status = 'done', done = ?1, summary = ?2, updated_at = ?3, finished_at = ?3 WHERE id = ?4").run(done, JSON.stringify(summary), finishedAt, id);
    const fin = this.row(id)!;
    this.event(fin);
    await this.dropUpload(fin);
  }
}
