/**
 * OAuth 2.1 authorization server for MCP (AR §12.2): RFC 8414/9728 metadata, DCR (RFC 7591), Client ID Metadata
 * Documents, mandatory PKCE S256, resource indicator (RFC 8707), rotating refresh tokens with reuse detection,
 * revocation (RFC 7009) and connections (`/v1/me/connections`). Only hashes are stored in the DB.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { UserRow } from "../accounts";
import { clientIp, requireAuth, uuidParam, type AppEnv, type AuthInfo } from "../http";
import { FetchError, safeFetch, type Resolver } from "../import/safe-fetch";
import type { Services } from "../services";
import { HttpError, hmacSha256, parseJson, randomToken, sha256Hex, timingSafeEqual } from "../util";
import { uuidv7 } from "@panko/core/sync";
import { mcpBasePath } from "./gate";
import { codeMessage, renderMsg, resolveLang, t, type Lang, type Msg } from "../i18n";

export const SCOPES = ["recipes:read", "recipes:write", "plan:read", "plan:write", "shopping:read", "shopping:write", "import"] as const;
export type Scope = (typeof SCOPES)[number];

/** human label of a scope on the consent page */
const scopeLabel = (lang: Lang, scope: Scope): string => t(lang, `scope_${scope}`);

const CODE_TTL_MS = 5 * 60_000;
const LOGIN_TTL_MS = 15 * 60_000;
const LOGIN_COOKIE = "panko_oauth";

interface ClientRow {
  client_id: string;
  client_name: string | null;
  client_uri: string | null;
  redirect_uris: string;
  secret_hash: string | null;
  metadata_url: string | null;
  created_at: number;
}

interface GrantRow {
  id: string;
  client_id: string;
  user_id: string;
  scope: string;
  space_ids: string;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}

class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
    /** localized text for the HTML error page (the JSON `error_description` stays in English) */
    readonly pageMsg?: Msg,
  ) {
    super(description);
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function validRedirectUri(u: string): boolean {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export class OAuth {
  readonly resource: string;

  constructor(
    private readonly s: Services,
    private readonly opts: { fetchImpl?: typeof fetch; resolve?: Resolver } = {},
  ) {
    this.base = s.config.mcpPublicUrl ?? s.config.publicUrl;
    this.basePath = mcpBasePath(s.config);
    this.resource = `${this.base}/mcp`;
  }

  /** Base URL clients reach MCP and OAuth on: MCP_PUBLIC_URL when set, else PUBLIC_URL. */
  readonly base: string;
  /** Path to prefix to the server's own OAuth paths in pages and redirects ("" unless MCP_PUBLIC_URL has one). */
  readonly basePath: string;

  /** An Origin header from one of our own origins (PUBLIC_URL or MCP_PUBLIC_URL). */
  isOwnOrigin(origin: string): boolean {
    return origin === new URL(this.s.config.publicUrl).origin || (this.s.config.mcpPublicUrl !== null && origin === new URL(this.s.config.mcpPublicUrl).origin);
  }

  // ── Metadata ──

  /** Where clients fetch protectedResourceMetadata(). With a base path, the RFC 9728 form, which inserts the resource's path after the well-known segment. */
  protectedResourceMetadataUrl(): string {
    if (!this.basePath) return `${this.base}/.well-known/oauth-protected-resource`;
    return `${new URL(this.base).origin}/.well-known/oauth-protected-resource${this.basePath}/mcp`;
  }

  protectedResourceMetadata() {
    return { resource: this.resource, authorization_servers: [this.base], scopes_supported: [...SCOPES], bearer_methods_supported: ["header"], resource_name: "Panko" };
  }

  authorizationServerMetadata() {
    const u = this.base;
    return {
      issuer: u,
      authorization_endpoint: `${u}/oauth/authorize`,
      token_endpoint: `${u}/oauth/token`,
      registration_endpoint: `${u}/oauth/register`,
      revocation_endpoint: `${u}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      client_id_metadata_document_supported: true,
      scopes_supported: [...SCOPES],
    };
  }

  wwwAuthenticate(extra = ""): string {
    return `Bearer resource_metadata="${this.protectedResourceMetadataUrl()}", scope="${SCOPES.join(" ")}"${extra}`;
  }

  // ── Clients ──

  register(meta: Record<string, unknown>) {
    const uris = meta.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && validRedirectUri(u))) {
      throw new OAuthError("invalid_redirect_uri", "redirect_uris must be https URLs (or http://localhost / 127.0.0.1).");
    }
    const method = (meta.token_endpoint_auth_method as string | undefined) ?? "none";
    if (!["none", "client_secret_post"].includes(method)) throw new OAuthError("invalid_client_metadata", "Unsupported token_endpoint_auth_method.");
    const grants = (meta.grant_types as string[] | undefined) ?? ["authorization_code", "refresh_token"];
    if (!Array.isArray(grants) || grants.some((g) => !["authorization_code", "refresh_token"].includes(g))) throw new OAuthError("invalid_client_metadata", "Unsupported grant_types.");
    const name = typeof meta.client_name === "string" ? meta.client_name.slice(0, 100) : null;
    const clientUri = typeof meta.client_uri === "string" && /^https:\/\//.test(meta.client_uri) ? meta.client_uri.slice(0, 500) : null;
    const clientId = randomToken("pk_c_");
    const secret = method === "client_secret_post" ? randomToken("pk_cs_") : null;
    const t = this.s.now();
    this.s.db
      .query("INSERT INTO oauth_clients (client_id, client_name, client_uri, redirect_uris, secret_hash, metadata_url, created_at) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6)")
      .run(clientId, name, clientUri, JSON.stringify(uris), secret ? sha256Hex(secret) : null, t);
    return {
      client_id: clientId,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(t / 1000),
      client_name: name,
      client_uri: clientUri,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: method,
    };
  }

  /** Client by id: registered (DCR) or Client ID Metadata Document (client_id = https URL, downloaded and cached for 1 day). */
  async client(clientId: string): Promise<ClientRow | null> {
    const row = this.s.db.query<ClientRow, [string]>("SELECT * FROM oauth_clients WHERE client_id = ?1").get(clientId);
    const fresh = row && (!row.metadata_url || this.s.now() - row.created_at < 86_400_000);
    if (fresh) return row;
    if (!/^https:\/\/[^/]+\/.+/.test(clientId)) return row;
    try {
      const res = await safeFetch(clientId, {
        maxBytes: 64 * 1024,
        timeoutMs: 5_000,
        accept: ["application/json"],
        allowPrivate: this.s.config.allowPrivateFetch,
        fetchImpl: this.opts.fetchImpl,
        resolve: this.opts.resolve,
      });
      const doc = JSON.parse(new TextDecoder().decode(res.bytes)) as Record<string, unknown>;
      if (doc.client_id !== clientId) return null;
      const uris = doc.redirect_uris;
      if (!Array.isArray(uris) || !uris.every((u) => typeof u === "string" && validRedirectUri(u))) return null;
      const t = this.s.now();
      this.s.db
        .query(
          `INSERT INTO oauth_clients (client_id, client_name, client_uri, redirect_uris, secret_hash, metadata_url, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?1, ?5)
           ON CONFLICT(client_id) DO UPDATE SET client_name = excluded.client_name, client_uri = excluded.client_uri, redirect_uris = excluded.redirect_uris, created_at = excluded.created_at`,
        )
        .run(clientId, typeof doc.client_name === "string" ? doc.client_name.slice(0, 100) : null, typeof doc.client_uri === "string" ? doc.client_uri.slice(0, 500) : null, JSON.stringify(uris), t);
      return this.s.db.query<ClientRow, [string]>("SELECT * FROM oauth_clients WHERE client_id = ?1").get(clientId);
    } catch (e) {
      if (!(e instanceof FetchError) && !(e instanceof SyntaxError)) this.s.log.warn("CIMD", e);
      return row;
    }
  }

  // ── Authorization ──

  /** Validates the /oauth/authorize parameters. Client/redirect errors → error page (no redirect). */
  async authorizeParams(q: Record<string, string | undefined>) {
    const clientId = q.client_id ?? "";
    const client = clientId ? await this.client(clientId) : null;
    if (!client) throw new OAuthError("invalid_client", "Unknown client.", 400, { key: "oauth_unknown_client" });
    const redirectUri = q.redirect_uri ?? "";
    if (!parseJson<string[]>(client.redirect_uris, []).includes(redirectUri)) throw new OAuthError("invalid_request", "redirect_uri is not registered for this client.", 400, { key: "oauth_redirect_not_registered" });
    const redirectError = (error: string, description: string) => Object.assign(new OAuthError(error, description), { redirectUri, state: q.state });
    if (q.response_type !== "code") throw redirectError("unsupported_response_type", "response_type must be code");
    if (!q.code_challenge || q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge)) throw redirectError("invalid_request", "PKCE with S256 is required");
    if ((q.resource ?? "").replace(/\/+$/, "") !== this.resource) throw redirectError("invalid_target", `resource must be ${this.resource}`);
    const requested = (q.scope ?? "").split(/\s+/).filter(Boolean);
    if (requested.some((x) => !(SCOPES as readonly string[]).includes(x))) throw redirectError("invalid_scope", "Unknown scope");
    const scopes = (requested.length ? requested : [...SCOPES]) as Scope[];
    return { client, clientId, redirectUri, state: q.state ?? null, codeChallenge: q.code_challenge, scopes, resource: this.resource };
  }

  csrfFor(userId: string, p: { clientId: string; redirectUri: string; codeChallenge: string }): string {
    return hmacSha256(this.s.secret, `oauth-csrf:${userId}:${p.clientId}:${p.redirectUri}:${p.codeChallenge}`);
  }

  loginCookie(userId: string): string {
    const payload = Buffer.from(JSON.stringify({ u: userId, e: this.s.now() + LOGIN_TTL_MS })).toString("base64url");
    const value = `${payload}.${hmacSha256(this.s.secret, `oauth-login:${payload}`)}`;
    const secure = this.base.startsWith("https://") ? "; Secure" : "";
    return `${LOGIN_COOKIE}=${value}; Path=${this.basePath}/oauth; HttpOnly; SameSite=Lax; Max-Age=${LOGIN_TTL_MS / 1000}${secure}`;
  }

  /** Browser user: OAuth login cookie or Panko web session (`panko_session`). */
  browserUser(cookieHeader: string | undefined): UserRow | null {
    const cookies = Object.fromEntries((cookieHeader ?? "").split(";").map((p) => p.trim().split("=")).filter((p) => p.length >= 2).map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]));
    const oauth = cookies[LOGIN_COOKIE];
    if (oauth) {
      const [payload, sig] = oauth.split(".");
      if (payload && sig && timingSafeEqual(sig, hmacSha256(this.s.secret, `oauth-login:${payload}`))) {
        const v = parseJson<{ u: string; e: number } | null>(Buffer.from(payload, "base64url").toString(), null);
        if (v && v.e > this.s.now()) {
          const u = this.s.accounts.userById(v.u);
          if (u && !u.disabled_at) return u;
        }
      }
    }
    const session = cookies.panko_session;
    if (session) {
      const d = this.s.accounts.deviceByToken(session);
      if (d && !d.revoked_at) {
        const u = this.s.accounts.userById(d.user_id);
        if (u && !u.disabled_at) return u;
      }
    }
    return null;
  }

  issueCode(user: UserRow, p: Awaited<ReturnType<OAuth["authorizeParams"]>>, spaceIds: string[]): string {
    const code = randomToken("pk_ac_");
    this.s.db
      .query(
        `INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, space_ids, resource, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      )
      .run(sha256Hex(code), p.clientId, user.id, p.redirectUri, p.codeChallenge, p.scopes.join(" "), JSON.stringify(spaceIds), p.resource, this.s.now() + CODE_TTL_MS);
    return code;
  }

  // ── Tokens ──

  private authenticateClient(client: ClientRow, form: Record<string, string>): void {
    if (client.secret_hash) {
      const secret = form.client_secret ?? "";
      if (!secret || !timingSafeEqual(sha256Hex(secret), client.secret_hash)) throw new OAuthError("invalid_client", "Client authentication failed", 401);
    }
  }

  private issueTokens(grant: GrantRow) {
    const access = randomToken("pk_at_");
    const refresh = randomToken("pk_rt_");
    const t = this.s.now();
    const q = this.s.db.query("INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at) VALUES (?1, ?2, ?3, ?4)");
    q.run(sha256Hex(access), grant.id, "access", t + this.s.config.oauthAccessTtlSec * 1000);
    q.run(sha256Hex(refresh), grant.id, "refresh", t + this.s.config.oauthRefreshTtlDays * 86_400_000);
    return { access_token: access, token_type: "Bearer", expires_in: this.s.config.oauthAccessTtlSec, refresh_token: refresh, scope: grant.scope };
  }

  revokeGrant(id: string): void {
    const t = this.s.now();
    this.s.db.transaction(() => {
      this.s.db.query("UPDATE oauth_grants SET revoked_at = COALESCE(revoked_at, ?1) WHERE id = ?2").run(t, id);
      this.s.db.query("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?1) WHERE grant_id = ?2").run(t, id);
    })();
  }

  async token(form: Record<string, string>) {
    const client = form.client_id ? await this.client(form.client_id) : null;
    if (!client) throw new OAuthError("invalid_client", "Unknown client", 401);
    this.authenticateClient(client, form);
    if (form.resource && form.resource.replace(/\/+$/, "") !== this.resource) throw new OAuthError("invalid_target", `resource must be ${this.resource}`);
    const t = this.s.now();

    if (form.grant_type === "authorization_code") {
      const row = this.s.db
        .query<{ code_hash: string; client_id: string; user_id: string; redirect_uri: string; code_challenge: string; scope: string; space_ids: string; resource: string; expires_at: number; used_at: number | null }, [string]>(
          "SELECT * FROM oauth_codes WHERE code_hash = ?1",
        )
        .get(sha256Hex(form.code ?? ""));
      if (!row || row.client_id !== client.client_id) throw new OAuthError("invalid_grant", "Invalid authorization code");
      if (row.used_at || row.expires_at < t) throw new OAuthError("invalid_grant", "Authorization code expired or already used");
      // Single use, even if what follows fails.
      this.s.db.query("UPDATE oauth_codes SET used_at = ?1 WHERE code_hash = ?2").run(t, row.code_hash);
      if (row.redirect_uri !== form.redirect_uri) throw new OAuthError("invalid_grant", "redirect_uri mismatch");
      const verifier = form.code_verifier ?? "";
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new OAuthError("invalid_grant", "Invalid code_verifier");
      const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");
      if (!timingSafeEqual(challenge, row.code_challenge)) throw new OAuthError("invalid_grant", "PKCE verification failed");
      const user = this.s.accounts.userById(row.user_id);
      if (!user || user.disabled_at) throw new OAuthError("invalid_grant", "User not available");
      // One grant per (user, client): updated with the new scopes/spaces.
      const existing = this.s.db.query<GrantRow, [string, string]>("SELECT * FROM oauth_grants WHERE user_id = ?1 AND client_id = ?2 AND revoked_at IS NULL").get(user.id, client.client_id);
      let grant: GrantRow;
      if (existing) {
        this.s.db.query("UPDATE oauth_grants SET scope = ?1, space_ids = ?2, last_used_at = ?3 WHERE id = ?4").run(row.scope, row.space_ids, t, existing.id);
        grant = { ...existing, scope: row.scope, space_ids: row.space_ids };
      } else {
        const id = uuidv7(t);
        this.s.db.query("INSERT INTO oauth_grants (id, client_id, user_id, scope, space_ids, created_at, last_used_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)").run(id, client.client_id, user.id, row.scope, row.space_ids, t);
        grant = this.s.db.query<GrantRow, [string]>("SELECT * FROM oauth_grants WHERE id = ?1").get(id)!;
      }
      return this.issueTokens(grant);
    }

    if (form.grant_type === "refresh_token") {
      const tok = this.s.db
        .query<{ token_hash: string; grant_id: string; kind: string; expires_at: number; used_at: number | null; revoked_at: number | null }, [string]>("SELECT * FROM oauth_tokens WHERE token_hash = ?1")
        .get(sha256Hex(form.refresh_token ?? ""));
      if (!tok || tok.kind !== "refresh") throw new OAuthError("invalid_grant", "Invalid refresh token");
      const grant = this.s.db.query<GrantRow, [string]>("SELECT * FROM oauth_grants WHERE id = ?1").get(tok.grant_id);
      if (!grant || grant.client_id !== client.client_id) throw new OAuthError("invalid_grant", "Invalid refresh token");
      if (tok.used_at) {
        // Reuse of an already rotated refresh token: possible theft → the whole grant is revoked.
        this.revokeGrant(grant.id);
        this.s.log.warn(`OAuth: refresh token reused; grant ${grant.id} revoked`);
        throw new OAuthError("invalid_grant", "Refresh token already used; the connection has been revoked");
      }
      if (tok.revoked_at || grant.revoked_at || tok.expires_at < t) throw new OAuthError("invalid_grant", "Refresh token expired or revoked");
      const user = this.s.accounts.userById(grant.user_id);
      if (!user || user.disabled_at) throw new OAuthError("invalid_grant", "User not available");
      let scope = grant.scope;
      if (form.scope) {
        const req = form.scope.split(/\s+/).filter(Boolean);
        const have = grant.scope.split(" ");
        if (req.some((x) => !have.includes(x))) throw new OAuthError("invalid_scope", "Scope exceeds the original grant");
        scope = req.join(" ");
      }
      this.s.db.query("UPDATE oauth_tokens SET used_at = ?1 WHERE token_hash = ?2").run(t, tok.token_hash);
      this.s.db.query("UPDATE oauth_grants SET last_used_at = ?1 WHERE id = ?2").run(t, grant.id);
      return this.issueTokens({ ...grant, scope });
    }

    throw new OAuthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
  }

  async revoke(form: Record<string, string>): Promise<void> {
    const tok = this.s.db.query<{ grant_id: string; kind: string }, [string]>("SELECT grant_id, kind FROM oauth_tokens WHERE token_hash = ?1").get(sha256Hex(form.token ?? ""));
    if (!tok) return;
    const grant = this.s.db.query<GrantRow, [string]>("SELECT * FROM oauth_grants WHERE id = ?1").get(tok.grant_id);
    if (form.client_id && grant && grant.client_id !== form.client_id) return;
    if (tok.kind === "refresh") this.revokeGrant(tok.grant_id);
    else this.s.db.query("UPDATE oauth_tokens SET revoked_at = ?1 WHERE token_hash = ?2").run(this.s.now(), sha256Hex(form.token ?? ""));
  }

  /** MCP access token → AuthInfo (with the grant's spaces that still belong to the user). */
  verifyAccess(token: string): AuthInfo | null {
    if (!token.startsWith("pk_at_")) return null;
    const t = this.s.now();
    const tok = this.s.db.query<{ grant_id: string; kind: string; expires_at: number; revoked_at: number | null }, [string]>("SELECT grant_id, kind, expires_at, revoked_at FROM oauth_tokens WHERE token_hash = ?1").get(sha256Hex(token));
    if (!tok || tok.kind !== "access" || tok.revoked_at || tok.expires_at < t) return null;
    const grant = this.s.db.query<GrantRow, [string]>("SELECT * FROM oauth_grants WHERE id = ?1").get(tok.grant_id);
    if (!grant || grant.revoked_at) return null;
    const user = this.s.accounts.userById(grant.user_id);
    if (!user || user.disabled_at) return null;
    if (!grant.last_used_at || t - grant.last_used_at > 60_000) this.s.db.query("UPDATE oauth_grants SET last_used_at = ?1 WHERE id = ?2").run(t, grant.id);
    const spaceIds = parseJson<string[]>(grant.space_ids, []).filter((id) => this.s.accounts.role(id, user.id) !== null);
    return { user, device: null, via: "oauth", oauth: { grantId: grant.id, scopes: grant.scope.split(" "), spaceIds, clientId: grant.client_id } };
  }

  connections(userId: string) {
    const rows = this.s.db
      .query<GrantRow & { client_name: string | null; client_uri: string | null }, [string]>(
        `SELECT g.*, c.client_name, c.client_uri FROM oauth_grants g LEFT JOIN oauth_clients c ON c.client_id = g.client_id
         WHERE g.user_id = ?1 AND g.revoked_at IS NULL ORDER BY g.created_at DESC`,
      )
      .all(userId);
    return rows.map((g) => ({
      id: g.id,
      clientName: g.client_name ?? g.client_id,
      clientUri: g.client_uri,
      scopes: g.scope.split(" "),
      spaceIds: parseJson<string[]>(g.space_ids, []).filter((id) => this.s.accounts.role(id, userId) !== null),
      createdAt: g.created_at,
      lastUsedAt: g.last_used_at,
    }));
  }

  // ── HTML pages ──

  /** page language: the browser's Accept-Language → the signed-in user's profile → default */
  lang(acceptLanguage: string | null | undefined, user?: UserRow | null): Lang {
    return resolveLang(acceptLanguage, user?.locale);
  }

  page(lang: Lang, title: string, body: string, formTarget?: string): Response {
    const formAction = ["'self'", ...(formTarget ? [new URL(formTarget).origin] : [])].join(" ");
    const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Panko</title><style>
:root{color-scheme:light dark;--bg:#faf7f2;--fg:#1f1a14;--muted:#6b6257;--card:#fff;--line:#e6dfd4;--accent:#c77d1a}
@media (prefers-color-scheme:dark){:root{--bg:#171411;--fg:#f3ede4;--muted:#a69c8f;--card:#221e19;--line:#3a332b;--accent:#e39a3b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,sans-serif;display:flex;justify-content:center;padding:32px 16px}
main{width:100%;max-width:440px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:24px}
h1{font-size:20px;margin:0 0 8px}p{margin:8px 0;color:var(--muted)}label{display:flex;gap:10px;align-items:flex-start;margin:8px 0}
input[type=email],input[type=password]{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit;font:inherit;margin:4px 0 12px}
ul{padding-left:20px;margin:8px 0}fieldset{border:1px solid var(--line);border-radius:12px;margin:16px 0;padding:8px 14px}legend{padding:0 6px;color:var(--muted);font-size:14px}
.row{display:flex;gap:10px;margin-top:20px}button{flex:1;padding:11px;border-radius:10px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit;cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}.err{color:#c0392b}small{color:var(--muted)}
</style></head><body><main>${body}</main></body></html>`;
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  loginPage(lang: Lang, query: string, error?: string): Response {
    return this.page(
      lang,
      t(lang, "oauth_login_title"),
      `<h1>${esc(t(lang, "oauth_login_heading"))}</h1><p>${esc(t(lang, "oauth_login_intro"))}</p>${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post" action="${this.basePath}/oauth/login"><input type="hidden" name="continue" value="${esc(query)}">
<label style="display:block">${esc(t(lang, "oauth_email"))}<input type="email" name="email" autocomplete="username" required></label>
<label style="display:block">${esc(t(lang, "oauth_password"))}<input type="password" name="password" autocomplete="current-password" required></label>
<div class="row"><button class="primary" type="submit">${esc(t(lang, "oauth_continue"))}</button></div></form>`,
    );
  }

  /** a simple message page (errors, email verification) */
  messagePage(lang: Lang, title: string, heading: string, body?: string, bodyClass?: string): Response {
    return this.page(lang, title, `<h1>${esc(heading)}</h1>${body ? `<p${bodyClass ? ` class="${bodyClass}"` : ""}>${esc(body)}</p>` : ""}`);
  }

  consentPage(lang: Lang, user: UserRow, p: Awaited<ReturnType<OAuth["authorizeParams"]>>, query: string): Response {
    const spaces = this.s.accounts.spacesOf(user.id);
    const name = p.client.client_name ?? p.clientId;
    const host = new URL(p.redirectUri).host;
    const hidden = (k: string, v: string | null) => (v === null ? "" : `<input type="hidden" name="${k}" value="${esc(v)}">`);
    const role = (r: string) => t(lang, r === "viewer" ? "oauth_role_viewer" : r === "owner" ? "oauth_role_owner" : "oauth_role_editor");
    return this.page(
      lang,
      t(lang, "oauth_consent_title"),
      `<h1>${esc(t(lang, "oauth_consent_heading", { client: name }))}</h1><p>${t(lang, "oauth_signed_in_as_html", { email: esc(user.email), host: esc(host) })}</p>
<p>${esc(t(lang, "oauth_it_can"))}</p><ul>${p.scopes.map((x) => `<li>${esc(scopeLabel(lang, x))}</li>`).join("")}</ul>
<form method="post" action="${this.basePath}/oauth/authorize">${hidden("q", query)}${hidden("csrf", this.csrfFor(user.id, p))}
<fieldset><legend>${esc(t(lang, "oauth_spaces_legend"))}</legend>${spaces
        .map((sp) => `<label><input type="checkbox" name="space_ids" value="${sp.id}" checked> <span>${esc(sp.name)} <small>(${esc(role(sp.role))})</small></span></label>`)
        .join("")}</fieldset>
<small>${esc(t(lang, "oauth_consent_note"))}</small>
<div class="row"><button type="submit" name="action" value="deny">${esc(t(lang, "oauth_deny"))}</button><button class="primary" type="submit" name="action" value="allow">${esc(t(lang, "oauth_allow"))}</button></div></form>`,
      p.redirectUri,
    );
  }
}

function redirectWith(uri: string, params: Record<string, string | null | undefined>): Response {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return new Response(null, { status: 303, headers: { Location: u.href, "Cache-Control": "no-store" } });
}

async function formBody(c: Context<AppEnv>): Promise<Record<string, string>> {
  const len = Number(c.req.header("content-length") ?? "0");
  if (len > 64 * 1024) throw new OAuthError("invalid_request", "Body too large");
  const type = c.req.header("content-type") ?? "";
  const text = await c.req.text();
  if (text.length > 64 * 1024) throw new OAuthError("invalid_request", "Body too large");
  if (type.includes("application/json")) return parseJson<Record<string, string>>(text, {});
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(text)) out[k] = k in out ? `${out[k]} ${v}` : v;
  return out;
}

function oauthJsonError(e: OAuthError): Response {
  return new Response(JSON.stringify({ error: e.error, error_description: e.description }), {
    status: e.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(e.status === 401 ? { "WWW-Authenticate": 'Basic realm="panko"' } : {}) },
  });
}

/** OAuth and `.well-known` routes. */
export function oauthRoutes(app: Hono<AppEnv>, s: Services, oauth: OAuth): void {
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });

  for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) app.get(p, () => json(oauth.protectedResourceMetadata()));
  app.get("/.well-known/oauth-authorization-server", () => json(oauth.authorizationServerMetadata()));
  app.get("/.well-known/oauth-authorization-server/mcp", () => json(oauth.authorizationServerMetadata()));

  app.post("/oauth/register", async (c) => {
    try {
      s.limiter.hit(`oauth-register:${clientIp(c) ?? "?"}`, 20, 3_600_000);
      const meta = await formBody(c);
      return json(oauth.register(meta as Record<string, unknown>), 201);
    } catch (e) {
      if (e instanceof OAuthError) return oauthJsonError(e);
      throw e;
    }
  });

  const handleParamsError = (e: unknown, lang: Lang) => {
    if (!(e instanceof OAuthError)) throw e;
    const r = e as OAuthError & { redirectUri?: string; state?: string };
    if (r.redirectUri) return redirectWith(r.redirectUri, { error: r.error, error_description: r.description, state: r.state, iss: oauth.base });
    return oauth.messagePage(lang, t(lang, "oauth_error_title"), t(lang, "oauth_cannot_connect"), e.pageMsg ? renderMsg(lang, e.pageMsg) : e.description, "err");
  };

  app.get("/oauth/authorize", async (c) => {
    const query = new URL(c.req.url).search.slice(1);
    const user = oauth.browserUser(c.req.header("cookie"));
    const lang = oauth.lang(c.req.header("accept-language"), user);
    let p;
    try {
      p = await oauth.authorizeParams(Object.fromEntries(new URLSearchParams(query)));
    } catch (e) {
      return handleParamsError(e, lang);
    }
    if (!user) return oauth.loginPage(lang, query);
    if (s.config.requireEmailVerification && user.email_verified_at === null) return oauth.messagePage(lang, t(lang, "oauth_verify_title"), t(lang, "oauth_verify_title"), t(lang, "oauth_verify_body"));
    return oauth.consentPage(lang, user, p, query);
  });

  app.post("/oauth/login", async (c) => {
    const form = await formBody(c);
    const query = form.continue ?? "";
    const ip = clientIp(c) ?? "?";
    const email = (form.email ?? "").trim().toLowerCase();
    const lang = oauth.lang(c.req.header("accept-language"));
    try {
      s.limiter.check(`login:${ip}:${email}`, 5, 15 * 60_000);
      s.limiter.hit(`login-ip:${ip}`, 30, 15 * 60_000);
    } catch {
      return oauth.loginPage(lang, query, t(lang, "oauth_rate_limited"));
    }
    const user = s.accounts.userByEmail(email);
    if (!user || user.disabled_at || !(await s.accounts.verifyPassword(user, form.password ?? ""))) {
      s.limiter.record(`login:${ip}:${email}`);
      return oauth.loginPage(lang, query, codeMessage(lang, "invalid_credentials"));
    }
    return new Response(null, { status: 303, headers: { Location: `${oauth.basePath}/oauth/authorize?${query}`, "Set-Cookie": oauth.loginCookie(user.id), "Cache-Control": "no-store" } });
  });

  app.post("/oauth/authorize", async (c) => {
    const origin = c.req.header("origin");
    const user = oauth.browserUser(c.req.header("cookie"));
    const lang = oauth.lang(c.req.header("accept-language"), user);
    if (origin && origin !== "null" && !oauth.isOwnOrigin(origin)) return oauth.messagePage(lang, t(lang, "oauth_error_title"), t(lang, "oauth_invalid_request"));
    const form = await formBody(c);
    const query = form.q ?? "";
    let p;
    try {
      p = await oauth.authorizeParams(Object.fromEntries(new URLSearchParams(query)));
    } catch (e) {
      return handleParamsError(e, lang);
    }
    if (!user) return oauth.loginPage(lang, query);
    if (!form.csrf || !timingSafeEqual(form.csrf, oauth.csrfFor(user.id, p))) return oauth.messagePage(lang, t(lang, "oauth_error_title"), t(lang, "oauth_invalid_request"), t(lang, "oauth_retry_from_app"));
    if (form.action !== "allow") return redirectWith(p.redirectUri, { error: "access_denied", error_description: "The user denied access", state: p.state, iss: oauth.base });
    const mine = new Set(s.accounts.spacesOf(user.id).map((x) => x.id));
    const spaceIds = (form.space_ids ?? "").split(" ").filter((id) => mine.has(id));
    if (!spaceIds.length) return oauth.consentPage(lang, user, p, query);
    const code = oauth.issueCode(user, p, spaceIds);
    return redirectWith(p.redirectUri, { code, state: p.state, iss: oauth.base });
  });

  app.post("/oauth/token", async (c) => {
    try {
      s.limiter.hit(`oauth-token:${clientIp(c) ?? "?"}`, 120, 60_000);
      return json(await oauth.token(await formBody(c)));
    } catch (e) {
      if (e instanceof OAuthError) return oauthJsonError(e);
      if (e instanceof HttpError) return oauthJsonError(new OAuthError("slow_down", "Too many requests", 429));
      throw e;
    }
  });

  app.post("/oauth/revoke", async (c) => {
    await oauth.revoke(await formBody(c));
    return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  });

  // Connections (Panko apps, device token).
  app.get("/v1/me/connections", requireAuth, (c) => c.json({ items: oauth.connections(c.get("auth").user.id) }));
  app.delete("/v1/me/connections/:id", requireAuth, (c) => {
    const id = uuidParam(c.req.param("id"));
    const g = s.db.query<{ user_id: string }, [string]>("SELECT user_id FROM oauth_grants WHERE id = ?1 AND revoked_at IS NULL").get(id);
    if (!g || g.user_id !== c.get("auth").user.id) throw new HttpError(404, "not_found");
    oauth.revokeGrant(id);
    return c.body(null, 204);
  });
}
