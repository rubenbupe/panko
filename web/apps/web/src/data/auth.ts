/**
 * Sign in, sign up, password recovery, email verification and accepting invites (AR §3.4, §6.3, §6.5),
 * plus the first sign-in with local data (AR §5.9): offers to upload it (to the personal space or, if the
 * user just came in through an invite, to that space).
 */
import * as React from "react";
import { localeTag, t } from "../i18n";
import { api, deviceInfo, type InvitePreview, type Meta, type SessionPayload, type Space } from "./api";
import { chooseSpace, getSession, refreshMe, startSession } from "./session";
import { localOnlyCounts, refreshSpaces, startSync } from "./sync";

/* ------------------------------------------------------------------ pending invite (across screens) */

const INVITE_KEY = "panko-invite";
export function setPendingInvite(token: string | null) {
	try {
		if (token) sessionStorage.setItem(INVITE_KEY, token);
		else sessionStorage.removeItem(INVITE_KEY);
	} catch {
		/* no sessionStorage */
	}
}
export function getPendingInvite(): string | null {
	try {
		return sessionStorage.getItem(INVITE_KEY);
	} catch {
		return null;
	}
}

/* ------------------------------------------------------------------ "upload this browser's data?" prompt */

export type AdoptionPrompt = { recipes: number; total: number; inviteSpace: Space | null };
let prompt: AdoptionPrompt | null = null;
const promptListeners = new Set<() => void>();
export function setAdoptionPrompt(p: AdoptionPrompt | null) {
	prompt = p;
	promptListeners.forEach((fn) => fn());
}
export function useAdoptionPrompt() {
	return React.useSyncExternalStore(
		(fn) => {
			promptListeners.add(fn);
			return () => promptListeners.delete(fn);
		},
		() => prompt,
		() => null,
	);
}

/* ------------------------------------------------------------------ flows */

export const getMeta = () => api<Meta>("/v1/meta");
export const previewInvite = (token: string) => api<InvitePreview>(`/v1/invites/${encodeURIComponent(token)}`);

async function afterSignIn(p: SessionPayload, inviteSpace: Space | null) {
	await startSession(p);
	// signing in through an invite opens that space
	if (inviteSpace) await chooseSpace(inviteSpace.id).catch(() => undefined);
	const local = localOnlyCounts();
	if (local.total > 0) setAdoptionPrompt({ ...local, inviteSpace });
	startSync();
}

/** accepts the pending invite (if any) and returns its space */
async function acceptPending(): Promise<Space | null> {
	const token = getPendingInvite();
	if (!token) return null;
	setPendingInvite(null);
	try {
		return await acceptInvite(token);
	} catch {
		return null;
	}
}

export async function login(email: string, password: string) {
	const p = await api<SessionPayload>("/v1/auth/login", { method: "POST", body: { email: email.trim(), password, device: deviceInfo(), session: "cookie" } });
	const space = await acceptPendingWith(p);
	await afterSignIn(space ? { ...p, spaces: space.spaces } : p, space?.space ?? null);
}

async function acceptPendingWith(p: SessionPayload): Promise<{ space: Space; spaces: Space[] } | null> {
	// the cookie is already set: the invite can be accepted before storing the session
	const space = await acceptPending();
	if (!space) return null;
	const { items } = await api<{ items: Space[] }>("/v1/spaces");
	return { space, spaces: items.length ? items : p.spaces };
}

export async function register(input: { name: string; email: string; password: string; inviteToken?: string | null }) {
	const inviteToken = input.inviteToken?.trim() || getPendingInvite();
	const p = await api<SessionPayload>("/v1/auth/register", {
		method: "POST",
		body: {
			name: input.name.trim(),
			email: input.email.trim(),
			password: input.password,
			locale: localeTag(),
			...(inviteToken ? { inviteToken } : {}),
			device: deviceInfo(),
			session: "cookie",
		},
	});
	setPendingInvite(null);
	// with a space invite the server has already accepted it: it is the default space
	const inviteSpace = inviteToken ? (p.spaces.find((s) => s.id === p.user.defaultSpaceId && s.kind === "shared") ?? null) : null;
	await afterSignIn(p, inviteSpace);
}

export const forgotPassword = (email: string) => api<void>("/v1/auth/password/forgot", { method: "POST", body: { email: email.trim() } });
export const resetPassword = (token: string, password: string) => api<void>("/v1/auth/password/reset", { method: "POST", body: { token, password } });
export const verifyEmail = (token: string) => api<void>("/v1/auth/verify-email", { method: "POST", body: { token } });
export const resendVerification = () => api<void>("/v1/auth/verify-email/resend", { method: "POST" });

export async function acceptInvite(token: string): Promise<Space> {
	const space = await api<Space>(`/v1/invites/${encodeURIComponent(token)}/accept`, { method: "POST" });
	if (getSession()) {
		await refreshSpaces().catch(() => undefined);
		await refreshMe().catch(() => undefined);
	}
	return space;
}

/** form errors: messages by code (the server already localizes them per Accept-Language) */
export function authErrorMessage(e: unknown): string {
	if (e && typeof e === "object" && "code" in e) {
		const code = (e as { code: string }).code;
		const msg = (e as { message?: string }).message;
		if (code === "network") return t("account.err.network");
		if (code === "invalid_credentials") return t("common.api.invalidCredentials");
		if (code === "signup_closed") return t("account.err.signupClosed");
		if (code === "email_taken") return t("account.err.emailTaken");
		if (code === "weak_password") return msg || t("account.err.weakPassword");
		if (code === "rate_limited") return msg || t("common.api.rateLimited");
		if (code.startsWith("invite_")) return msg || t("account.err.inviteInvalid");
		if (msg) return msg;
	}
	return e instanceof Error ? e.message : t("common.error");
}
