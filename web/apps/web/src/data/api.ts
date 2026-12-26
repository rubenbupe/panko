/**
 * API client (AR §6). The web app lives on the same origin as the server and authenticates with the
 * `panko_session` cookie (HttpOnly): there is never a token here. Every write sends `X-Panko-Client: web` (CSRF, AR §3.3).
 */

import { getLang, localeTag, t, type MessageKey } from "../i18n";

/** the release this build comes from (VITE_PANKO_VERSION, set by the server image build from the release tag); "dev" otherwise */
export const APP_VERSION = `${import.meta.env.VITE_PANKO_VERSION || "dev"} (web)`;

export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		readonly details: Record<string, unknown> | null = null,
		readonly retryAfter: number | null = null,
	) {
		super(message);
	}
}

/** messages by code (the server already localizes them per `Accept-Language`; this covers network failures and generic errors) */
const FALLBACK: Record<string, MessageKey> = {
	network: "common.api.network",
	unauthorized: "common.api.unauthorized",
	invalid_credentials: "common.api.invalidCredentials",
	device_revoked: "common.api.deviceRevoked",
	rate_limited: "common.api.rateLimited",
	internal: "common.api.internal",
};
const fallback = (code: string) => (FALLBACK[code] ? t(FALLBACK[code]) : undefined);

type Listener = (e: ApiError) => void;
const authListeners = new Set<Listener>();
/** 401 with a session (device revoked, account disabled…): handled by the session layer (AR §5.10) */
export function onAuthLost(fn: Listener) {
	authListeners.add(fn);
	return () => authListeners.delete(fn);
}

export type ApiInit = Omit<RequestInit, "body"> & { body?: unknown; raw?: boolean; quiet401?: boolean; idempotencyKey?: string };

export async function apiFetch(path: string, init: ApiInit = {}): Promise<Response> {
	const headers = new Headers(init.headers);
	headers.set("X-Panko-Client", "web");
	headers.set("X-Panko-Version", APP_VERSION);
	// the server writes errors and emails in the UI language (docs/I18N.md)
	headers.set("Accept-Language", `${localeTag()}, ${getLang()};q=0.9`);
	if (init.idempotencyKey) headers.set("Idempotency-Key", init.idempotencyKey);
	let body: BodyInit | undefined;
	if (init.body !== undefined) {
		if (init.raw) body = init.body as BodyInit;
		else {
			headers.set("Content-Type", "application/json");
			body = JSON.stringify(init.body);
		}
	}
	let res: Response;
	try {
		res = await fetch(path, { ...init, headers, body, credentials: "same-origin" });
	} catch {
		throw new ApiError(0, "network", t("common.api.network"));
	}
	if (res.ok) return res;
	const err = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null;
	const code = err?.error?.code ?? (res.status === 401 ? "unauthorized" : res.status === 404 ? "not_found" : "internal");
	const retry = Number(res.headers.get("Retry-After"));
	const e = new ApiError(res.status, code, err?.error?.message ?? fallback(code) ?? t("common.api.status", { status: String(res.status) }), err?.error?.details ?? null, Number.isFinite(retry) && retry > 0 ? retry : null);
	if (res.status === 401 && !init.quiet401 && ["unauthorized", "device_revoked", "account_disabled"].includes(code)) authListeners.forEach((fn) => fn(e));
	throw e;
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
	const res = await apiFetch(path, init);
	if (res.status === 204) return undefined as T;
	const text = await res.text();
	return (text ? JSON.parse(text) : undefined) as T;
}

export const errorMessage = (e: unknown, fallback = t("common.error")) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : fallback);

/* ------------------------------------------------------------------ API types (AR §6.3–6.11) */

export type Role = "owner" | "editor" | "viewer";
export type User = {
	id: string;
	email: string;
	name: string;
	locale: string;
	units: "metric" | "imperial";
	/** card style and cutout method (docs/ARCHITECTURE.md §4.6); older servers don't send them */
	cardPhotos?: "full" | "cutout";
	cutoutMethod?: "device" | "device+ai" | "ai";
	/** when the method last changed (ms): older covers go to the AI only by batch */
	cutoutMethodAt?: number;
	/** the card design (§4.7): null when the account has none yet; absent from older servers */
	cardDesign?: Record<string, unknown> | null;
	emailVerified: boolean;
	isAdmin: boolean;
	personalSpaceId: string;
	defaultSpaceId: string;
	createdAt: number;
};
export type Space = { id: string; name: string; kind: "personal" | "shared"; role: Role; epoch: string; seq: number; memberCount: number; createdAt: number };
export type Member = { userId: string; name: string; email?: string | null; role: Role; joinedAt: number; lastSeenAt: number | null };
export type Invite = { id: string; spaceId: string; role: Role; expiresAt: number; maxUses: number; uses: number; createdBy: { id: string; name: string }; createdAt: number; token?: string; url?: string };
export type InvitePreview = {
	kind: "space" | "signup";
	spaceName: string | null;
	invitedBy: string | null;
	role: Role | null;
	expiresAt: number;
	valid: boolean;
	reason: null | "expired" | "used_up" | "revoked";
	signupAllowed: boolean;
};
export type Device = { id: string; name: string; platform: "ios" | "android" | "web"; appVersion: string | null; createdAt: number; lastSeenAt: number | null; current: boolean; push: unknown };
export type Connection = { id: string; clientName: string; clientUri: string | null; scopes: string[]; spaceIds: string[]; createdAt: number; lastUsedAt: number | null };
export type Quota = { limit: number | null; used: number; remaining: number | null; resetAt: number };
export type AiKind = "text" | "urlFallback" | "image" | "file" | "video";
export type Capabilities = {
	version: number;
	fetchedAt: number;
	ttlSec: number;
	import: { structuredUrl: boolean };
	ai: { enabled: boolean; reason: string | null; kinds: Record<AiKind, boolean>; quota?: { ai?: Quota; video?: Quota } };
	mcp?: { enabled: boolean; url: string | null };
	/** AI cutouts (docs/ARCHITECTURE.md §4.6); older servers don't send it */
	cutout?: { ai: boolean; reason: "not_configured" | "ai_disabled" | null; priceUsd: number | null; batchPriceUsd: number | null; quota: Quota };
	push?: unknown;
};
export type SessionPayload = { device: Device; user: User; spaces: Space[]; capabilities: Capabilities };
export type Meta = { apiVersion: number; serverVersion: string; openSignup: boolean; emailVerification: "off" | "optional" | "required" };
export type AdminUser = User & {
	aiAccess: "default" | "allow" | "deny";
	aiEffective: boolean;
	aiDailyLimit: number | null;
	videoDailyLimit: number | null;
	disabled: boolean;
	lastSeenAt: number | null;
	usageToday: { ai: number; video: number };
};
export type SignupInvite = { id: string; email: string | null; url?: string; token?: string; expiresAt: number; usedAt?: number | null; createdAt?: number };
export type AdminStats = { users: number; spaces: number; records: number; blobsBytes: number; importsToday: number; aiCostTodayUsd: number };

export function deviceInfo() {
	const ua = navigator.userAgent;
	const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : t("common.device.browser");
	const os = /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
	return { name: os ? t("common.device.name", { browser, os }) : browser, platform: "web" as const, appVersion: APP_VERSION };
}
