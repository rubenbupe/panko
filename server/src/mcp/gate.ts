/**
 * Public MCP gate (config.mcpPublicUrl). A server whose PUBLIC_URL is private can expose MCP to cloud clients through
 * a second, public base URL, e.g. `https://mcp.example.com/<token>`, served by a tunnel or proxy. Requests on that
 * host:
 *   - must carry the base path (the token), in any of the places MCP clients put it:
 *       <path>/mcp, <path>/oauth/…, <path>/.well-known/oauth-…,
 *       /.well-known/oauth-protected-resource<path>[/mcp] and /.well-known/oauth-authorization-server<path>[/mcp]
 *     (RFC 9728 / RFC 8414 insert the resource's or issuer's path after the well-known segment);
 *   - may only reach MCP (and its icon), the OAuth endpoints and their metadata, plus `<path>/v1/uploads/<id>/data`: the presigned
 *     upload URL MCP's `create_upload` hands out (local storage mode), authorized by its own signature. Anything else
 *     (the web app, the sync API, photos) is a plain 404, as is a wrong or missing token. `/favicon.ico` is the one
 *     path served without the token: Panko's icon.
 * The path is stripped before routing, so the rest of the server sees the usual `/mcp`, `/oauth/…` and
 * `/.well-known/…` routes. Requests on any other host (PUBLIC_URL, localhost) pass through untouched.
 */
import type { Config } from "../config";

const ROUTES = new Set([
  "/mcp",
  "/mcp/icon.png",
  "/oauth/register",
  "/oauth/authorize",
  "/oauth/login",
  "/oauth/token",
  "/oauth/revoke",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-authorization-server/mcp",
]);
/** The local-mode upload PUT (`/v1/uploads/{uuid}/data`), signed per upload. */
const UPLOAD_DATA = /^\/v1\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/data$/;
const WELL_KNOWN = ["/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server"];

/** Base path of the public MCP URL (`/<token>`, or "" when it has none). */
export function mcpBasePath(config: Pick<Config, "mcpPublicUrl">): string {
  return config.mcpPublicUrl ? new URL(config.mcpPublicUrl).pathname.replace(/\/+$/, "") : "";
}

/** Maps a path on the public MCP host to the server's own route, or null when it must not be served. */
export function gatePath(path: string, base: string): string | null {
  let p: string | null = null;
  if (base === "") p = path;
  else if (path.startsWith(`${base}/`)) p = path.slice(base.length);
  else {
    for (const w of WELL_KNOWN) {
      if (path === `${w}${base}` || path.startsWith(`${w}${base}/`)) p = w + path.slice(w.length + base.length);
    }
  }
  return p !== null && (ROUTES.has(p) || UPLOAD_DATA.test(p)) ? p : null;
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Rewrites or rejects requests that arrive on the public MCP host; returns other requests unchanged. */
export function mcpGate(req: Request, config: Pick<Config, "mcpPublicUrl">): Request | Response {
  if (!config.mcpPublicUrl) return req;
  const url = new URL(req.url);
  const host = (req.headers.get("host") ?? url.host).toLowerCase();
  if (host !== new URL(config.mcpPublicUrl).host.toLowerCase()) return req;
  // The favicon is public (no token): clients that show the host's favicon (and favicon services) get Panko's icon
  // instead of falling back to the parent domain's.
  const p = url.pathname === "/favicon.ico" ? "/mcp/icon.png" : gatePath(url.pathname, mcpBasePath(config));
  if (!p) return notFound();
  url.pathname = p;
  return new Request(url, req);
}
