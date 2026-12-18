/** Hono app: wires services, routes, errors, security headers and the static web. */
import { Hono } from "hono";
import { existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { errorResponse, requestLang, type AppEnv } from "./http";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { metaRoutes } from "./routes/meta";
import { spaceRoutes } from "./routes/spaces";
import type { Services } from "./services";
import { HttpError } from "./util";

export type RouteModule = (app: Hono<AppEnv>, services: Services) => void;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream",
};

const WEB_CSP = [
  "default-src 'self'",
  // 'wasm-unsafe-eval': only compiling WebAssembly (MediaPipe for camera hands-free in cook mode, tesseract.js for
  // on-device photo OCR; both self-hosted, their workers load from 'self'); no eval
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

/** Creates the app. `extra` allows mounting additional modules (import, MCP/OAuth, feeds). */
export function createApp(services: Services, extra: RouteModule[] = []): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    c.set("services", services);
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    if (!c.res.headers.has("Referrer-Policy")) c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    if (services.config.publicUrl.startsWith("https://")) c.header("Strict-Transport-Security", "max-age=31536000");
  });

  // No CORS: the web is served from the same origin. Preflight from other origins → 204 without CORS headers.
  app.options("/v1/*", (c) => {
    const origin = c.req.header("origin");
    if (origin && origin === services.config.publicUrl) {
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Access-Control-Allow-Credentials", "true");
      c.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,HEAD");
      c.header("Access-Control-Allow-Headers", "Content-Type,Authorization,X-Panko-Client,X-Panko-Version,Idempotency-Key");
    }
    return c.body(null, 204);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      if (err.status >= 500) services.log.error(`${c.req.method} ${c.req.path}: ${err.code}`, err.message);
      return errorResponse(err, requestLang(c));
    }
    services.log.error(`${c.req.method} ${c.req.path}`, err);
    return errorResponse(new HttpError(500, "internal"), requestLang(c));
  });

  app.route("/", metaRoutes());
  app.route("/v1", authRoutes());
  app.route("/v1", spaceRoutes());
  app.route("/v1", adminRoutes());
  for (const m of extra) m(app, services);

  app.all("/v1/*", () => {
    throw new HttpError(404, "not_found");
  });

  // Static web (SPA): files from WEB_DIST_DIR and `index.html` for every other GET route.
  const dist = services.config.webDistDir;
  app.get("*", (c) => {
    if (!dist || !existsSync(join(dist, "index.html"))) {
      return c.text("Panko server. The web app is not included in this image.", 404);
    }
    const rel = normalize(decodeURIComponent(c.req.path)).replace(/^(\.\.(\/|\\|$))+/, "");
    let file = join(dist, rel);
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, "index.html");
    const isIndex = file.endsWith("index.html");
    const headers: Record<string, string> = {
      "Content-Type": MIME[extname(file)] ?? "application/octet-stream",
      "Cache-Control": isIndex ? "no-cache" : rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600",
    };
    if (isIndex) {
      headers["Content-Security-Policy"] = WEB_CSP;
      headers["X-Frame-Options"] = "DENY";
    }
    return new Response(Bun.file(file), { headers });
  });

  return app;
}
