/**
 * Server-backed import (AR §6.8, §8): from a link (structured data and, if the account allows it, AI fallback) and
 * with AI from text, photos or PDF. Files are uploaded directly to a presigned PUT URL (`POST /v1/uploads`), never
 * inside the JSON. Each import sends the UI language (`locale`) and the user's measurement system (`units`).
 * The job is followed over SSE (`import`) and, in case the channel is down, by polling every few seconds.
 */
import { toast } from "@panko/ui/react";
import { defaultUnitsForLocale, recipeToRecord, uuidv4, type ImportJob, type PankoRecipe, type RecipeFields } from "../core";
import { ApiError, api } from "./api";
import { getActiveSpace } from "./store";
import { getSession, markAiDenied, refreshCapabilities } from "./session";
import { onImportEvent } from "./sync";
import type { UnitSystem } from "../state/settings";
import { formatTime, localeTag, t } from "../i18n";

export type ImportInput =
	| { kind: "url"; url: string }
	| { kind: "text"; text: string }
	| { kind: "image"; uploadIds: string[] }
	| { kind: "file"; uploadId: string };

export type UploadKind = "image" | "pdf";

/** server limits (server/src/import/uploads.ts), to warn before uploading */
export const UPLOAD_LIMITS: Record<UploadKind, { types: string[]; maxBytes: number }> = {
	image: { types: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"], maxBytes: 15 * 1024 * 1024 },
	pdf: { types: ["application/pdf"], maxBytes: 25 * 1024 * 1024 },
};

/** the requested measurement system: the user's setting; "as in the recipe" → the account's (or the locale's) */
export function importUnits(setting: UnitSystem): "metric" | "imperial" {
	if (setting === "metric" || setting === "imperial") return setting;
	return getSession()?.units ?? defaultUnitsForLocale(navigator.language);
}

/** the UI language (docs/I18N.md): AI-imported recipes come out in that language */
export const importLocale = () => localeTag();

/**
 * In local mode the server acts as the bucket and signs with its PUBLIC_URL; the web app talks to it on its own
 * origin, so the upload goes through here (in development, the Vite proxy). S3 URLs are used as is.
 */
function putTarget(putUrl: string): string {
	try {
		const u = new URL(putUrl, location.href);
		if (u.origin !== location.origin && u.pathname.startsWith("/v1/uploads/") && u.searchParams.has("sig")) return u.pathname + u.search;
		return u.href;
	} catch {
		return putUrl;
	}
}

/** uploads a file (POST /v1/uploads → presigned PUT → complete) and returns its uploadId */
export async function uploadFile(file: File, kind: UploadKind, signal?: AbortSignal): Promise<string> {
	const type = (file.type || (kind === "pdf" ? "application/pdf" : "image/jpeg")).toLowerCase();
	const rule = UPLOAD_LIMITS[kind];
	if (!rule.types.includes(type)) throw new ApiError(415, "unsupported_media", kind === "pdf" ? t("importer.upload.choosePdf") : t("importer.upload.choosePhotos"));
	if (file.size > rule.maxBytes) throw new ApiError(413, "payload_too_large", t("importer.upload.tooLarge", { name: file.name, max: Math.round(rule.maxBytes / 1024 / 1024) }));
	const up = await api<{ uploadId: string; putUrl: string; method: "PUT"; headers: Record<string, string> }>("/v1/uploads", {
		method: "POST",
		body: { kind, contentType: type, size: file.size, filename: file.name.slice(0, 300) },
		signal,
	});
	let res: Response;
	try {
		res = await fetch(putTarget(up.putUrl), { method: up.method || "PUT", headers: up.headers, body: file, signal });
	} catch (e) {
		if (signal?.aborted) throw e;
		throw new ApiError(0, "network", t("importer.upload.failed"));
	}
	if (!res.ok) throw new ApiError(res.status, "upload_failed", t("importer.upload.failed"));
	await api(`/v1/uploads/${up.uploadId}/complete`, { method: "POST", signal });
	return up.uploadId;
}

/** creates the job (202). Throws ApiError 403 ai_not_allowed / 429 quota_exceeded before starting */
export async function startImport(input: ImportInput, opts: { ai: boolean; units: "metric" | "imperial"; hint?: string | null }, signal?: AbortSignal): Promise<ImportJob> {
	const spaceId = getActiveSpace();
	if (!spaceId) throw new ApiError(0, "no_space", t("importer.noSpace"));
	return api<ImportJob>("/v1/imports", {
		method: "POST",
		idempotencyKey: uuidv4(),
		body: { spaceId, input, locale: importLocale(), units: opts.units, options: { ai: opts.ai, save: false, ...(opts.hint ? { hint: opts.hint } : {}) } },
		signal,
	});
}

export const cancelImport = (id: string) => api<void>(`/v1/imports/${id}`, { method: "DELETE" }).catch(() => undefined);

const FINAL = new Set(["done", "failed", "canceled"]);

/** follows the job until it finishes: SSE + polling every 2 s (for the first 30 s), then every 5 s */
export function watchImport(job: ImportJob, onUpdate: (j: ImportJob) => void, signal: AbortSignal): Promise<ImportJob> {
	return new Promise((resolve, reject) => {
		if (FINAL.has(job.status)) return resolve(job);
		const started = Date.now();
		let timer: ReturnType<typeof setTimeout> | null = null;
		let inflight = false;
		let finished = false;
		const stop = () => {
			finished = true;
			if (timer) clearTimeout(timer);
			off();
		};
		const refresh = async () => {
			if (finished || inflight) return;
			inflight = true;
			try {
				const j = await api<ImportJob>(`/v1/imports/${job.id}`);
				if (finished) return;
				onUpdate(j);
				if (FINAL.has(j.status)) {
					stop();
					resolve(j);
				}
			} catch (e) {
				if (e instanceof ApiError && e.status !== 0) {
					stop();
					reject(e);
				}
			} finally {
				inflight = false;
				schedule();
			}
		};
		const schedule = () => {
			if (finished) return;
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => void refresh(), Date.now() - started < 30_000 ? 2000 : 5000);
		};
		const off = onImportEvent((e) => {
			if (e.jobId !== job.id || finished) return;
			if (FINAL.has(e.status)) void refresh();
			else onUpdate({ ...job, status: e.status as ImportJob["status"], stage: e.stage as ImportJob["stage"], progress: e.progress });
		});
		signal.addEventListener("abort", () => {
			stop();
			reject(new DOMException("Canceled", "AbortError"));
		});
		schedule();
	});
}

/** the finished job's draft, ready for the editor (photos are already in the space) */
export function jobDraft(job: ImportJob): Partial<RecipeFields> | null {
	const recipe = job.result?.recipe as PankoRecipe | undefined;
	if (!recipe) return null;
	const values = recipeToRecord(recipe) as Partial<RecipeFields> & { createdAt?: number };
	delete values.createdAt;
	return values;
}

/** AR §6.6: 403 → hides the AI options; 429 → notice with the reset time. Returns the message shown */
export function handleAiError(code: string, details?: Record<string, unknown> | null): string | null {
	if (code === "ai_not_allowed") {
		void markAiDenied();
		const msg = t("importer.error.ai_not_allowed");
		toast(msg);
		return msg;
	}
	if (code === "quota_exceeded") {
		const resetAt = typeof details?.resetAt === "number" ? details.resetAt : null;
		const msg = resetAt ? t("importer.quotaResets", { time: formatTime(resetAt) }) : t("importer.error.quota_exceeded");
		toast(msg);
		void refreshCapabilities().catch(() => undefined);
		return msg;
	}
	return null;
}

const JOB_ERROR_CODES = [
	"not_a_recipe",
	"fetch_failed",
	"blocked_url",
	"too_large",
	"timeout",
	"unsupported_media",
	"video_unavailable",
	"extraction_failed",
	"ai_not_allowed",
	"quota_exceeded",
	"canceled",
	"internal",
] as const;

/** error message for a failed job (stable key → UI language); undefined if the code is unknown */
export function jobError(code: string): string | undefined {
	const c = JOB_ERROR_CODES.find((x) => x === code);
	return c ? t(`importer.error.${c}`) : undefined;
}
