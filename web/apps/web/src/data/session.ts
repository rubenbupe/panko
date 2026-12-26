/**
 * Session, spaces and capabilities (AR §5.9, §5.10, §6.6). The web app works fully without an account: signed out
 * there is no sync, no Discover, no URL import and no AI option at all (they are HIDDEN, not disabled).
 * Signed in, the browser manages the cookie; here `kv` stores what the UI needs offline: the user, their
 * spaces, the active space and the capabilities cache `{ userId, capabilities, fetchedAt }`.
 */
import * as React from "react";
import { kvGet, kvSet } from "./db";
import { ocrAvailable } from "./ocr";
import { setActiveSpace } from "./store";
import { api, type AiKind, type Capabilities, type SessionPayload, type Space, type User } from "./api";

export type { AiKind, Capabilities };
export type Session = {
	userId: string;
	email: string;
	name: string;
	isAdmin: boolean;
	emailVerified: boolean;
	units: "metric" | "imperial";
	cardPhotos?: "full" | "cutout";
	cutoutMethod?: "device" | "device+ai" | "ai";
	cutoutMethodAt?: number;
	cardDesign?: Record<string, unknown> | null;
	locale: string;
	personalSpaceId: string;
	defaultSpaceId: string;
	deviceId: string | null;
	serverUrl: string;
	/** 401 device_revoked: data stays visible, sync stops until signing in again (AR §5.10) */
	revoked?: boolean;
};
type CachedCaps = { userId: string; capabilities: Capabilities; fetchedAt: number };

/** AR §6.6: older than this, AI options are hidden until refreshed */
export const CAPABILITIES_MAX_STALE = 7 * 24 * 3600 * 1000;

let session: Session | null = null;
let caps: CachedCaps | null = null;
let spaces: Space[] = [];
let activeSpaceId: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};

const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("panko-session") : null;
channel?.addEventListener("message", () => void loadSession());
const tellTabs = () => channel?.postMessage({ kind: "session" });

function pickActive(): string | null {
	if (!session) return null;
	if (activeSpaceId && spaces.some((s) => s.id === activeSpaceId)) return activeSpaceId;
	if (spaces.some((s) => s.id === session!.defaultSpaceId)) return session.defaultSpaceId;
	return session.personalSpaceId;
}

export async function loadSession() {
	session = (await kvGet<Session>("session")) ?? null;
	caps = (await kvGet<CachedCaps>("capabilities")) ?? null;
	spaces = (await kvGet<Space[]>("spaces")) ?? [];
	activeSpaceId = (await kvGet<string>("activeSpace")) ?? null;
	activeSpaceId = pickActive();
	setActiveSpace(activeSpaceId);
	emit();
}

async function persist() {
	await kvSet("session", session);
	await kvSet("capabilities", caps);
	await kvSet("spaces", spaces);
	await kvSet("activeSpace", activeSpaceId);
}

function sessionFromUser(u: User, deviceId: string | null): Session {
	return {
		userId: u.id,
		email: u.email,
		name: u.name,
		isAdmin: u.isAdmin,
		emailVerified: u.emailVerified,
		units: u.units,
		cardPhotos: u.cardPhotos,
		cutoutMethod: u.cutoutMethod,
		cutoutMethodAt: u.cutoutMethodAt,
		cardDesign: u.cardDesign,
		locale: u.locale,
		personalSpaceId: u.personalSpaceId,
		defaultSpaceId: u.defaultSpaceId,
		deviceId,
		serverUrl: window.location.origin,
	};
}

/** after login/sign-up (server `Session`) */
export async function startSession(p: SessionPayload) {
	const changedUser = session && session.userId !== p.user.id;
	session = sessionFromUser(p.user, p.device.id);
	spaces = p.spaces;
	caps = { userId: p.user.id, capabilities: p.capabilities, fetchedAt: Date.now() };
	if (changedUser) activeSpaceId = null;
	activeSpaceId = pickActive();
	setActiveSpace(activeSpaceId);
	await persist();
	emit();
	tellTabs();
}

/** sign out, or continue without an account after a revocation: everything account-related is forgotten here */
export async function clearSession() {
	session = null;
	caps = null;
	spaces = [];
	activeSpaceId = null;
	setActiveSpace(null);
	await persist();
	emit();
	tellTabs();
}

export async function markRevoked() {
	if (!session || session.revoked) return;
	session = { ...session, revoked: true };
	await persist();
	emit();
	tellTabs();
}

export async function updateUser(u: User) {
	if (!session || session.userId !== u.id) return;
	session = { ...sessionFromUser(u, session.deviceId), revoked: session.revoked };
	await persist();
	emit();
	tellTabs();
}

export async function refreshMe(): Promise<void> {
	if (!session || session.revoked) return;
	const me = await api<{ user: User; capabilities: Capabilities }>("/v1/me");
	session = { ...sessionFromUser(me.user, session.deviceId) };
	caps = { userId: me.user.id, capabilities: me.capabilities, fetchedAt: Date.now() };
	await persist();
	emit();
	tellTabs();
}

export async function refreshCapabilities(): Promise<void> {
	if (!session || session.revoked) return;
	const c = await api<Capabilities>("/v1/me/capabilities");
	caps = { userId: session.userId, capabilities: c, fetchedAt: Date.now() };
	await kvSet("capabilities", caps);
	emit();
	tellTabs();
}

/** on startup/tab focus: refresh if the cache is older than `ttlSec` */
export function capabilitiesStale(): boolean {
	if (!caps) return true;
	return Date.now() - caps.fetchedAt > (caps.capabilities.ttlSec || 3600) * 1000;
}

/** AR §6.6 rule 4: 403 ai_not_allowed → hide the options right away (and refresh in the background) */
export async function markAiDenied() {
	if (!caps) return;
	caps = { ...caps, capabilities: { ...caps.capabilities, ai: { ...caps.capabilities.ai, enabled: false } } };
	await kvSet("capabilities", caps);
	emit();
	tellTabs();
	void refreshCapabilities().catch(() => undefined);
}

export async function setSpaces(next: Space[]) {
	spaces = next;
	activeSpaceId = pickActive();
	setActiveSpace(activeSpaceId);
	await persist();
	emit();
	tellTabs();
}

export async function chooseSpace(id: string) {
	activeSpaceId = id;
	activeSpaceId = pickActive();
	setActiveSpace(activeSpaceId);
	await kvSet("activeSpace", activeSpaceId);
	emit();
	tellTabs();
}

export const getSession = () => session;
export const getSpaces = () => spaces;
export const getCaps = () => caps;
export const useSession = () => React.useSyncExternalStore(subscribe, () => session, () => null);
export const useSpaces = () => React.useSyncExternalStore(subscribe, () => spaces, () => spaces);
export const useActiveSpaceId = () => React.useSyncExternalStore(subscribe, () => activeSpaceId, () => null);
export function useActiveSpace(): Space | null {
	const list = useSpaces();
	const id = useActiveSpaceId();
	return list.find((s) => s.id === id) ?? null;
}
export const useCapabilities = () => React.useSyncExternalStore(subscribe, () => caps, () => null);

/** a session that can talk to the server */
export const isOnlineSession = (s: Session | null = session): s is Session => !!s && !s.revoked;

/** AR §6.6 rule 1: session + cache for the current user + fresh + ai.enabled + ai.kinds[K] */
export function aiVisible(kind: AiKind, s: Session | null = session, c: CachedCaps | null = caps, now = Date.now()): boolean {
	if (!isOnlineSession(s) || !c || c.userId !== s.userId) return false;
	if (now - c.fetchedAt > CAPABILITIES_MAX_STALE) return false;
	return c.capabilities.ai.enabled && c.capabilities.ai.kinds[kind] === true;
}

/** the web app only imports URLs through the server (CORS): signed in and `import.structuredUrl` */
export function urlImportVisible(s: Session | null = session, c: CachedCaps | null = caps): boolean {
	return isOnlineSession(s) && !!c && c.userId === s.userId && c.capabilities.import.structuredUrl;
}

/** writing to the active space (import, create) requires role ≥ editor */
export const canWrite = (sp: Space | null) => !sp || sp.role !== "viewer";

export function useImportOptions() {
	const s = useSession();
	const c = useCapabilities();
	const space = useActiveSpace();
	return React.useMemo(
		() => ({
			url: urlImportVisible(s, c) && canWrite(space),
			aiText: aiVisible("text", s, c) && canWrite(space),
			aiImage: aiVisible("image", s, c) && canWrite(space),
			// photos without AI (no account, or AI off): on-device OCR + the text parser (data/ocr.ts)
			photoOcr: ocrAvailable() && canWrite(space),
			aiFile: aiVisible("file", s, c) && canWrite(space),
			aiVideo: aiVisible("video", s, c) && canWrite(space),
			aiUrlFallback: aiVisible("urlFallback", s, c),
			quota: c?.capabilities.ai.quota ?? null,
		}),
		[s, c, space],
	);
}

/** for non-React modules (i18n/lang-sync.ts) */
export const subscribeSession = subscribe;
