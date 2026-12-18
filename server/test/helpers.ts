/** Test utilities: in-memory server on a temp folder, HTTP client and user sign-ups. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type RouteModule } from "../src/app";
import { mcpGate } from "../src/mcp/gate";
import { loadConfig } from "../src/config";
import { memoryMailer, type Mailer } from "../src/mail";
import type { ApnsTransport } from "../src/push";
import { createServices, type Services } from "../src/services";

export const SHARED = join(import.meta.dir, "..", "..", "shared");
export const vector = <T = any>(name: string): T => JSON.parse(readFileSync(join(SHARED, "vectors", name), "utf8"));

export interface TestServer {
  services: Services;
  fetch: (req: Request) => Promise<Response>;
  req: (method: string, path: string, opts?: ReqOpts) => Promise<{ status: number; body: any; headers: Headers }>;
  register: (email: string, opts?: { name?: string; inviteToken?: string; password?: string; locale?: string }) => Promise<Session>;
  login: (email: string, password?: string) => Promise<Session>;
  close: () => void;
  dir: string;
  mailer: Mailer;
  setNow: (t: number | null) => void;
}

export interface Session {
  token: string;
  user: any;
  spaces: any[];
  device: any;
  capabilities: any;
}

export interface ReqOpts {
  token?: string;
  body?: unknown;
  raw?: BodyInit | Uint8Array;
  headers?: Record<string, string>;
  cookie?: string;
}

export const PASSWORD = "contraseña-segura-123";

export function makeServer(env: Record<string, string> = {}, opts: { mailer?: Mailer; modules?: (s: Services) => RouteModule[]; apnsTransport?: ApnsTransport } = {}): TestServer {
  const dir = mkdtempSync(join(tmpdir(), "panko-test-"));
  const config = loadConfig({
    PUBLIC_URL: "http://localhost:8080",
    PANKO_DATA_DIR: dir,
    PANKO_DISABLE_TIMERS: "1",
    WEB_DIST_DIR: "",
    LOG_LEVEL: "error",
    ...env,
  });
  let fixedNow: number | null = null;
  const mailer = opts.mailer ?? { enabled: false, async send() {} };
  const services = createServices(config, { mailer, now: () => fixedNow ?? Date.now(), apnsTransport: opts.apnsTransport });
  const app = createApp(services, opts.modules?.(services) ?? []);
  // same entry point as src/index.ts: the public MCP gate first
  const fetch = async (r: Request) => {
    const g = mcpGate(r, config);
    return g instanceof Response ? g : app.fetch(g);
  };
  const req: TestServer["req"] = async (method, path, o = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    if (o.cookie) headers.Cookie = o.cookie;
    let body = o.raw as BodyInit | undefined;
    if (o.body !== undefined) {
      body = JSON.stringify(o.body);
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(new Request(`http://localhost:8080${path}`, { method, headers, body }));
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* text */
    }
    return { status: res.status, body: parsed, headers: res.headers };
  };
  const device = { name: "Test", platform: "ios" as const, appVersion: "1.0.0 (1)" };
  return {
    services,
    fetch,
    req,
    dir,
    mailer,
    setNow: (t) => (fixedNow = t),
    async register(email, o = {}) {
      const r = await req("POST", "/v1/auth/register", { body: { email, password: o.password ?? PASSWORD, name: o.name ?? email.split("@")[0], device, ...(o.inviteToken ? { inviteToken: o.inviteToken } : {}), ...(o.locale ? { locale: o.locale } : {}) } });
      if (r.status !== 201) throw new Error(`register ${email}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    },
    async login(email, password = PASSWORD) {
      const r = await req("POST", "/v1/auth/login", { body: { email, password, device } });
      if (r.status !== 200) throw new Error(`login ${email}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    },
    close() {
      services.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export { memoryMailer };

/** Minimal valid PNG image (1×1) with a variable byte to get distinct hashes. */
export function pngBytes(seed = 0): Uint8Array {
  const b = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  const out = new Uint8Array(b.length + 1);
  out.set(b);
  out[b.length] = seed;
  return out;
}

/** hash under which the server stores an imported photo (after normalizing it: JPEG ≤ 1600 px, AR §5.6) */
export async function storedHash(b: Uint8Array): Promise<string> {
  const { normalizeStoredImage } = await import("../src/image-processing");
  return sha256((await normalizeStoredImage(b)).bytes);
}

export function sha256(b: Uint8Array): string {
  const h = new Bun.CryptoHasher("sha256");
  h.update(b);
  return h.digest("hex");
}
