/** Safe downloads of user URLs (SSRF guard, AR §8.4). */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export class FetchError extends Error {
  constructor(
    readonly code: "blocked_url" | "fetch_failed" | "too_large" | "timeout" | "unsupported_media",
    message: string,
  ) {
    super(message);
  }
}

const V4_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4], ["255.255.255.255", 32],
];

const v4num = (ip: string) => ip.split(".").reduce((a, p) => (a << 8) + Number(p), 0) >>> 0;

function v4Blocked(ip: string): boolean {
  const n = v4num(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (v4num(base) & mask);
  });
}

function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0]!;
  let tail: number[] = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    const n = v4num(v4[1]!);
    tail = [n >>> 16, n & 0xffff];
    s = s.slice(0, -v4[1]!.length);
    if (s.endsWith(":") && !s.endsWith("::")) s = s.slice(0, -1);
  }
  const [head, rest] = s.split("::");
  const h = head ? head.split(":").filter(Boolean).map((x) => parseInt(x, 16)) : [];
  const r = rest !== undefined ? (rest ? rest.split(":").filter(Boolean).map((x) => parseInt(x, 16)) : []) : [];
  const total = 8 - tail.length;
  if (rest === undefined && h.length !== total) return h.length + tail.length === 8 ? [...h, ...tail] : null;
  const zeros = total - h.length - r.length;
  if (zeros < 0) return null;
  return [...h, ...Array(zeros).fill(0), ...r, ...tail];
}

/** true if the IP is private, local, reserved or multicast. */
export function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return v4Blocked(ip);
  if (kind !== 6) return true;
  const g = expandV6(ip);
  if (!g) return true;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::a.b.c.d (IPv4-compatible, obsoleto)
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4Blocked(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`); // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return true; // 64:ff9b::/96
  if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g[0]! & 0xff00) === 0xff00) return true; // ff00::/8
  return false;
}

export type Resolver = (host: string) => Promise<string[]>;
const defaultResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Validates scheme, port, credentials and every resolved IP of the host. */
export async function checkUrl(raw: string, opts: { allowPrivate?: boolean; resolve?: Resolver } = {}): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new FetchError("blocked_url", "invalid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchError("blocked_url", "http/https only");
  if (u.username || u.password) throw new FetchError("blocked_url", "URL with credentials");
  if (u.port && !["80", "443"].includes(u.port) && !opts.allowPrivate) throw new FetchError("blocked_url", "port not allowed");
  if (opts.allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ips = isIP(host) ? [host] : await (opts.resolve ?? defaultResolver)(host).catch(() => {
    throw new FetchError("fetch_failed", "could not resolve host");
  });
  if (!ips.length || ips.some(isBlockedIp)) throw new FetchError("blocked_url", "address not allowed");
  return u;
}

export interface SafeFetchOptions {
  maxBytes: number;
  timeoutMs: number;
  /** Accepted Content-Type prefixes (empty = any). */
  accept?: string[];
  userAgent?: string;
  allowPrivate?: boolean;
  resolve?: Resolver;
  fetchImpl?: typeof fetch;
  /** Extra headers (e.g. `If-None-Match`/`If-Modified-Since` from feed polling). */
  headers?: Record<string, string>;
  /** Returns 304 as a result (no body) instead of an error. */
  allowNotModified?: boolean;
}

export interface SafeFetchResult {
  url: string;
  status: number;
  contentType: string;
  bytes: Uint8Array;
  headers: Headers;
}

export const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/**
 * GET with manual redirects (max. 5, each hop validated), total timeout and size cutoff.
 * Known limitation: `fetch` opens the connection resolving the name again (residual DNS rebinding risk);
 * mitigated by also validating every redirect.
 */
export async function safeFetch(raw: string, opts: SafeFetchOptions): Promise<SafeFetchResult> {
  const f = opts.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    let current = raw;
    for (let hop = 0; hop <= 5; hop++) {
      const u = await checkUrl(current, opts);
      let res: Response;
      try {
        res = await f(u.href, { redirect: "manual", signal: ctrl.signal, headers: { "User-Agent": opts.userAgent ?? MOBILE_UA, Accept: "*/*", ...(opts.headers ?? {}) } });
      } catch (e) {
        if (ctrl.signal.aborted) throw new FetchError("timeout", "download timed out");
        throw new FetchError("fetch_failed", (e as Error).message);
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = new URL(res.headers.get("location")!, u).href;
        await res.body?.cancel();
        continue;
      }
      if (res.status === 304 && opts.allowNotModified) {
        await res.body?.cancel();
        return { url: u.href, status: 304, contentType: "", bytes: new Uint8Array(0), headers: res.headers };
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new FetchError("fetch_failed", `HTTP ${res.status}`);
      }
      const contentType = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (opts.accept?.length && !opts.accept.some((a) => contentType.startsWith(a))) {
        await res.body?.cancel();
        throw new FetchError("unsupported_media", `unsupported type: ${contentType || "unknown"}`);
      }
      const len = Number(res.headers.get("content-length") ?? "0");
      if (len > opts.maxBytes) {
        await res.body?.cancel();
        throw new FetchError("too_large", "content too large");
      }
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = res.body!.getReader();
      for (;;) {
        let r: { done: boolean; value?: Uint8Array };
        try {
          r = await reader.read();
        } catch (e) {
          if (ctrl.signal.aborted) throw new FetchError("timeout", "download timed out");
          throw new FetchError("fetch_failed", (e as Error).message);
        }
        if (r.done) break;
        const v = r.value!;
        total += v.length;
        if (total > opts.maxBytes) {
          await reader.cancel();
          throw new FetchError("too_large", "content too large");
        }
        chunks.push(v);
      }
      const bytes = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) bytes.set(c, off), (off += c.length);
      return { url: u.href, status: res.status, contentType, bytes, headers: res.headers };
    }
    throw new FetchError("fetch_failed", "Demasiadas redirecciones");
  } finally {
    clearTimeout(timer);
  }
}
