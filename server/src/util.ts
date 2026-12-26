/** Common server utilities: HTTP errors, tokens, hashes, time. */
import { codeMessage, DEFAULT_LANG, msg, renderMsg, type Lang, type Msg } from "./i18n";

export class HttpError extends Error {
  /** language-pending text (i18n.ts): rendered when responding, per Accept-Language or the profile */
  readonly msg: Msg | null;
  /** fixed text (technical, e.g. ajv validation errors): sent as is in any language */
  readonly fixed: string | null;
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string | Msg,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(typeof message === "object" ? renderMsg(DEFAULT_LANG, message) : (message ?? codeMessage(DEFAULT_LANG, code) ?? code));
    this.msg = typeof message === "object" ? message : null;
    this.fixed = typeof message === "string" ? message : null;
  }

  /** the response `message` in `lang` */
  localized(lang: Lang): string {
    if (this.msg) return renderMsg(lang, this.msg);
    return this.fixed ?? codeMessage(lang, this.code) ?? this.code;
  }
}

/** generic messages per code, in Spanish (compatibility; the texts live in i18n.ts) */
export const MESSAGES = new Proxy({} as Record<string, string>, { get: (_, code) => (typeof code === "string" ? codeMessage(DEFAULT_LANG, code) : undefined) });

export const now = () => Date.now();

const B64URL = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

export function randomToken(prefix: string): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return prefix + B64URL(b);
}

export function sha256Hex(data: string | Uint8Array): string {
  const h = new Bun.CryptoHasher("sha256");
  h.update(data);
  return h.digest("hex");
}

export function hmacSha256(key: string, data: string): string {
  const h = new Bun.CryptoHasher("sha256", key);
  h.update(data);
  return h.digest("base64url");
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Start of the next UTC day. */
export function nextUtcDay(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export function nextUtcMonth(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/** Key of the UTC month (`YYYY-MM`), stored in `usage_counters.day` for monthly counters. */
export function utcMonth(t: number): string {
  return new Date(t).toISOString().slice(0, 7);
}

export function utcDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

export const json = (v: unknown) => JSON.stringify(v);
export const parseJson = <T>(s: string | null | undefined, d: T): T => {
  if (!s) return d;
  try {
    return JSON.parse(s) as T;
  } catch {
    return d;
  }
};

/** Opaque pagination cursor. */
export const encodeCursor = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
export function decodeCursor<T>(s: string | null | undefined): T | null {
  if (!s) return null;
  try {
    return JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as T;
  } catch {
    throw new HttpError(400, "invalid_request", msg("invalid_cursor"));
  }
}

export type Logger = { debug: (...a: unknown[]) => void; info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void };

export function makeLogger(level: "debug" | "info" | "warn" | "error"): Logger {
  const order = { debug: 0, info: 1, warn: 2, error: 3 };
  const at = order[level];
  const log = (l: keyof typeof order) => (...a: unknown[]) => {
    if (order[l] >= at) console[l === "debug" ? "log" : l](`[${new Date().toISOString()}] ${l.toUpperCase()}`, ...a);
  };
  return { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") };
}
