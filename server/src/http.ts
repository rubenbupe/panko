/** HTTP utilities on top of Hono: context types, auth (token/cookie + CSRF), body validation and errors (AR §6.1–6.2). */
import type { Context, MiddlewareHandler } from "hono";
import { createAjv } from "@panko/core/schema";
import type { DeviceRow, UserRow } from "./accounts";
import type { Services } from "./services";
import { DEFAULT_LANG, resolveLang, msg, type Lang } from "./i18n";
import { HttpError } from "./util";

export interface AuthInfo {
  user: UserRow;
  device: DeviceRow | null;
  via: "token" | "cookie" | "oauth";
  /** For OAuth tokens (MCP). */
  oauth?: { grantId: string; scopes: string[]; spaceIds: string[]; clientId: string };
}

export type AppEnv = { Variables: { auth: AuthInfo; services: Services } };
export type Ctx = Context<AppEnv>;

export const COOKIE = "panko_session";
const COOKIE_MAX_AGE = 180 * 86_400;

export function clientIp(c: Ctx): string | null {
  const s = c.get("services");
  if (s.config.trustProxy) {
    const xff = c.req.header("x-forwarded-for");
    if (xff) return xff.split(",")[0]!.trim();
  }
  const env = c.env as { requestIP?: (r: Request) => { address: string } | null } | undefined;
  try {
    return env?.requestIP?.(c.req.raw)?.address ?? null;
  } catch {
    return null;
  }
}

/** request language for human-facing texts: Accept-Language → the session's `users.locale` → es (docs/I18N.md §3) */
export function requestLang(c: Ctx): Lang {
  let locale: string | null = null;
  try {
    locale = (c.get("auth") as AuthInfo | undefined)?.user.locale ?? null;
  } catch {
    /* no auth on this route */
  }
  return resolveLang(c.req.header("accept-language"), locale);
}

export function errorResponse(e: HttpError, lang: Lang = DEFAULT_LANG): Response {
  const body = { error: { code: e.code, message: e.localized(lang), ...(e.details ? { details: e.details } : {}) } };
  return new Response(JSON.stringify(body), {
    status: e.status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...(e.headers ?? {}) },
  });
}

const ajv = createAjv({ allErrors: true, coerceTypes: false, strict: false });
type ValidateFunction = ReturnType<typeof ajv.compile>;
type ErrorObject = NonNullable<ValidateFunction["errors"]>[number];
const cache = new WeakMap<object, ValidateFunction>();

function compile(schema: object): ValidateFunction {
  let v = cache.get(schema);
  if (!v) {
    v = ajv.compile(schema);
    cache.set(schema, v);
  }
  return v;
}

export function formatErrors(errors: ErrorObject[] | null | undefined) {
  return (errors ?? []).slice(0, 10).map((e) => ({ path: e.instancePath || "/", message: e.message ?? e.keyword, ...(e.params && "missingProperty" in e.params ? { field: (e.params as { missingProperty: string }).missingProperty } : {}) }));
}

/** Reads and validates a JSON body against a schema (or an already compiled validator). */
export async function body<T>(c: Ctx, schema: object | ((v: unknown) => boolean) & { errors?: unknown }, maxBytes = 1_000_000): Promise<T> {
  const len = Number(c.req.header("content-length") ?? "0");
  if (len > maxBytes) throw new HttpError(413, "payload_too_large");
  let data: unknown;
  try {
    const text = await c.req.text();
    if (text.length > maxBytes) throw new HttpError(413, "payload_too_large");
    data = text.length ? JSON.parse(text) : {};
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "invalid_request", msg("invalid_json"));
  }
  const v = typeof schema === "function" ? (schema as ValidateFunction) : compile(schema);
  if (!v(data)) {
    const errors = formatErrors(v.errors as ErrorObject[]);
    const first = errors[0];
    throw new HttpError(400, "invalid_request", first ? `${first.path} ${first.message}` : undefined, { errors });
  }
  return data as T;
}

/** Validates an already parsed value. */
export function validate<T>(schema: object, data: unknown): T {
  const v = compile(schema);
  if (!v(data)) {
    const errors = formatErrors(v.errors);
    throw new HttpError(400, "invalid_request", errors[0] ? `${errors[0].path} ${errors[0].message}` : undefined, { errors });
  }
  return data as T;
}

function bearer(c: Ctx): string | null {
  const h = c.req.header("authorization");
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1]!.trim() : null;
}

function readCookie(c: Ctx, name: string): string | null {
  const h = c.req.header("cookie");
  if (!h) return null;
  for (const part of h.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function sessionCookie(s: Services, token: string, maxAge = COOKIE_MAX_AGE): string {
  const secure = s.config.publicUrl.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE}=${token}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

/** Resolves device authentication (token or cookie). Throws 401 with the appropriate code. */
export function resolveDeviceAuth(c: Ctx): AuthInfo {
  const s = c.get("services");
  const tok = bearer(c);
  let via: "token" | "cookie" = "token";
  let token = tok && tok.startsWith("pk_d_") ? tok : null;
  if (!token && !tok) {
    token = readCookie(c, COOKIE);
    via = "cookie";
  }
  if (!token) throw new HttpError(401, "unauthorized");
  const device = s.accounts.deviceByToken(token);
  if (!device) throw new HttpError(401, "unauthorized");
  if (device.revoked_at) throw new HttpError(401, "device_revoked");
  const user = s.accounts.userById(device.user_id);
  if (!user) throw new HttpError(401, "unauthorized");
  if (user.disabled_at) throw new HttpError(401, "account_disabled");
  if (via === "cookie" && !["GET", "HEAD", "OPTIONS"].includes(c.req.method) && c.req.header("x-panko-client") !== "web") {
    throw new HttpError(403, "forbidden", msg("missing_client_header"));
  }
  s.accounts.touchDevice(device, clientIp(c));
  if (via === "cookie" && (!device.cookie_renewed_at || Date.now() - device.cookie_renewed_at > 86_400_000)) {
    s.db.query("UPDATE devices SET cookie_renewed_at = ?1 WHERE id = ?2").run(Date.now(), device.id);
    c.header("Set-Cookie", sessionCookie(s, token), { append: true });
  }
  return { user, device, via };
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set("auth", resolveDeviceAuth(c));
  await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const a = resolveDeviceAuth(c);
  if (!c.get("services").accounts.isAdmin(a.user)) throw new HttpError(403, "forbidden", msg("admin_only"));
  c.set("auth", a);
  await next();
};

export function requireVerified(c: Ctx): void {
  const s = c.get("services");
  const u = c.get("auth").user;
  if (s.config.requireEmailVerification && u.email_verified_at === null) throw new HttpError(403, "email_not_verified");
}

export const UUID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
export function uuidParam(v: string | undefined, code = "not_found"): string {
  const s = (v ?? "").toLowerCase();
  if (!new RegExp(UUID_PATTERN).test(s)) throw new HttpError(404, code);
  return s;
}
