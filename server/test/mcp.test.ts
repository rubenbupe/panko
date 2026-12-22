/** End-to-end MCP + OAuth 2.1 (AR §12): DCR, PKCE S256, consent with spaces, refresh rotation, scopes, tools. */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { builtinMealSectionId } from "@panko/core/domain";
import { feedItemStateId } from "@panko/core/sync";
import { createFeedService, feedModule } from "../src/feeds/routes";
import type { FeedService } from "../src/feeds/service";
import type { ImportService } from "../src/import/pipeline";
import { createImportService, importModule } from "../src/import/routes";
import { mcpModule } from "../src/mcp/index";
import { toolDefs } from "../src/mcp/tools";
import { makeServer, pngBytes, SHARED, type Session, type TestServer } from "./helpers";

const BASE = "http://localhost:8080";
const REDIRECT = "https://claude.example/api/mcp/auth_callback";
const RESOURCE = `${BASE}/mcp`;

const RSS = readFileSync(join(SHARED, "fixtures", "feed-rss.xml"), "utf8");
const TARTA_HTML = `<html><head><script type="application/ld+json">{"@type":"Recipe","name":"Tarta de queso al horno","recipeIngredient":["500 g de queso crema","4 huevos"],"recipeInstructions":["Mezcla todo.","Hornea 50 minutos."]}</script></head></html>`;
const RECIPE_HTML = `<html><head><script type="application/ld+json">{"@type":"Recipe","name":"Gazpacho","recipeIngredient":["1 kg de tomates","1 pepino"],"recipeInstructions":["Tritura todo.","Enfría y sirve."]}</script></head></html>`;
const fakeFetch = (async (url: string | URL | Request) => {
  const u = String(url);
  if (u === "https://recetas.example/gazpacho") return new Response(RECIPE_HTML, { headers: { "Content-Type": "text/html" } });
  if (u === "https://www.cocinatest.com/feed/") return new Response(RSS, { headers: { "Content-Type": "application/rss+xml" } });
  if (u === "https://www.cocinatest.com/tarta") return new Response(TARTA_HTML, { headers: { "Content-Type": "text/html" } });
  if (u === "https://img.example/plato.png") return new Response(pngBytes(42) as BodyInit, { headers: { "Content-Type": "image/png" } });
  if (u === "https://cimd.example/client.json")
    return new Response(JSON.stringify({ client_id: "https://cimd.example/client.json", client_name: "Cliente CIMD", redirect_uris: [REDIRECT] }), { headers: { "Content-Type": "application/json" } });
  return new Response("no", { status: 404 });
}) as typeof fetch;
const fakeResolve = async () => ["93.184.216.34"];

let srv: TestServer;
let imp: ImportService;
let feeds: FeedService;
afterEach(() => srv?.close());

function setup() {
  srv = makeServer(
    // Huge feed retention: the RSS fixture has fixed dates.
    { AI_PROVIDER: "fake", FEED_ITEM_RETENTION_DAYS: "100000" },
    {
      modules: (s) => {
        imp = createImportService(s, { fetchImpl: fakeFetch, resolve: fakeResolve, timeoutMs: 5_000 });
        feeds = createFeedService(s, { fetchImpl: fakeFetch, resolve: fakeResolve });
        return [importModule(imp), feedModule(feeds, imp), mcpModule(imp, { fetchImpl: fakeFetch, resolve: fakeResolve }, feeds)];
      },
    },
  );
}

const form = (o: Record<string, string | string[]>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  return p.toString();
};

async function raw(method: string, path: string, opts: { body?: string; headers?: Record<string, string> } = {}) {
  return srv.fetch(new Request(`${BASE}${path}`, { method, body: opts.body, headers: opts.headers, redirect: "manual" }));
}

function pkce() {
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function registerClient(extra: Record<string, unknown> = {}) {
  const r = await raw("POST", "/oauth/register", { body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], ...extra }), headers: { "Content-Type": "application/json" } });
  expect(r.status).toBe(201);
  return (await r.json()) as { client_id: string; client_secret?: string };
}

/** Full browser flow: login → consent (chosen spaces) → code → tokens. */
async function authorize(user: Session, clientId: string, opts: { scope?: string; spaces?: string[]; password?: string } = {}) {
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "st-123", resource: RESOURCE });
  if (opts.scope) q.set("scope", opts.scope);
  const query = q.toString();
  const first = await raw("GET", `/oauth/authorize?${query}`);
  expect(first.status).toBe(200);
  expect(await first.text()).toContain('action="/oauth/login"');
  const login = await raw("POST", "/oauth/login", { body: form({ email: user.user.email, password: opts.password ?? "contraseña-segura-123", continue: query }), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  expect(login.status).toBe(303);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const consent = await raw("GET", `/oauth/authorize?${query}`, { headers: { Cookie: cookie } });
  const html = await consent.text();
  expect(html).toContain("quiere acceder a tu Panko");
  expect(consent.headers.get("content-security-policy")).toContain("form-action 'self' https://claude.example");
  const csrf = /name="csrf" value="([^"]+)"/.exec(html)![1]!;
  const spaces = opts.spaces ?? [...html.matchAll(/name="space_ids" value="([^"]+)"/g)].map((m) => m[1]!);
  const allow = await raw("POST", "/oauth/authorize", { body: form({ q: query, csrf, action: "allow", space_ids: spaces }), headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie, Origin: BASE } });
  expect(allow.status).toBe(303);
  const loc = new URL(allow.headers.get("location")!);
  expect(loc.origin + loc.pathname).toBe(REDIRECT);
  expect(loc.searchParams.get("state")).toBe("st-123");
  expect(loc.searchParams.get("iss")).toBe(BASE);
  return { code: loc.searchParams.get("code")!, verifier, cookie, query, csrf };
}

async function token(params: Record<string, string>) {
  const r = await raw("POST", "/oauth/token", { body: form(params), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  return { status: r.status, body: (await r.json()) as any };
}

async function connect(accessToken: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
    fetch: ((input: string | URL | Request, init?: RequestInit) => srv.fetch(new Request(input, init))) as typeof fetch,
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  await client.connect(transport);
  return client;
}

async function fullSetup(scope?: string) {
  setup();
  const admin = await srv.register("admin@panko.test", { locale: "es-ES" });
  const c = await registerClient();
  const a = await authorize(admin, c.client_id, { scope });
  const t = await token({ grant_type: "authorization_code", code: a.code, code_verifier: a.verifier, redirect_uri: REDIRECT, client_id: c.client_id, resource: RESOURCE });
  expect(t.status).toBe(200);
  return { admin, clientId: c.client_id, tokens: t.body };
}

/** Descriptions from AR §12.3 ("Description:" blocks in ARCHITECTURE.md). */
function arDescriptions(): Record<string, string> {
  const md = readFileSync(join(import.meta.dir, "..", "..", "docs", "ARCHITECTURE.md"), "utf8");
  const sec = md.slice(md.indexOf("### 12.3 Tools"), md.indexOf("## 13. Security"));
  const out: Record<string, string> = {};
  for (const m of sec.matchAll(/#### `([a-z_]+)`\s+Description:\n((?:> .*\n)+)/g)) out[m[1]!] = m[2]!.split("\n").filter(Boolean).map((l) => l.replace(/^> /, "")).join(" ");
  return out;
}

describe("OAuth 2.1", () => {
  test("RFC 9728 / 8414 metadata and 401 with WWW-Authenticate", async () => {
    setup();
    const pr = await (await raw("GET", "/.well-known/oauth-protected-resource")).json();
    expect(pr).toEqual({ resource: RESOURCE, authorization_servers: [BASE], scopes_supported: ["recipes:read", "recipes:write", "plan:read", "plan:write", "shopping:read", "shopping:write", "import"], bearer_methods_supported: ["header"], resource_name: "Panko" });
    expect((await (await raw("GET", "/.well-known/oauth-protected-resource/mcp")).json()).resource).toBe(RESOURCE);
    const as = await (await raw("GET", "/.well-known/oauth-authorization-server")).json();
    expect(as).toMatchObject({ issuer: BASE, authorization_endpoint: `${BASE}/oauth/authorize`, token_endpoint: `${BASE}/oauth/token`, registration_endpoint: `${BASE}/oauth/register`, code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true });
    const r = await raw("POST", "/mcp", { body: "{}", headers: { "Content-Type": "application/json" } });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource", scope="recipes:read recipes:write plan:read plan:write shopping:read shopping:write import"`);
    expect((await raw("GET", "/mcp")).status).toBe(405);
  });

  test("DCR: valid redirect_uris and client_secret_post", async () => {
    setup();
    const bad = await raw("POST", "/oauth/register", { body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }), headers: { "Content-Type": "application/json" } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("invalid_redirect_uri");
    const local = await registerClient({ redirect_uris: ["http://127.0.0.1:33418/callback"] });
    expect(local.client_id).toStartWith("pk_c_");
    const conf = await registerClient({ token_endpoint_auth_method: "client_secret_post" });
    expect(conf.client_secret).toStartWith("pk_cs_");
  });

  test("full flow: PKCE S256, single-use code, consent with spaces, rotating refresh", async () => {
    setup();
    const admin = await srv.register("admin@panko.test", { locale: "es-ES" });
    const shared = await srv.req("POST", "/v1/spaces", { token: admin.token, body: { name: "Casa" } });
    const c = await registerClient();
    // Only the personal space.
    const a = await authorize(admin, c.client_id, { spaces: [admin.user.personalSpaceId] });
    const base = { grant_type: "authorization_code", code: a.code, redirect_uri: REDIRECT, client_id: c.client_id, resource: RESOURCE };
    expect((await token({ ...base, code_verifier: pkce().verifier })).body.error).toBe("invalid_grant");
    // The code was already spent by the failed attempt.
    expect((await token({ ...base, code_verifier: a.verifier })).body.error).toBe("invalid_grant");

    const b = await authorize(admin, c.client_id, { spaces: [admin.user.personalSpaceId] });
    const ok = await token({ ...base, code: b.code, code_verifier: b.verifier });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    expect(ok.body.access_token).toStartWith("pk_at_");
    expect(ok.body.refresh_token).toStartWith("pk_rt_");
    expect(ok.body.scope.split(" ").length).toBe(7);

    // Tools only see the grant's spaces.
    const client = await connect(ok.body.access_token);
    const sp = await client.callTool({ name: "list_spaces", arguments: {} });
    expect((sp.structuredContent as any).spaces.map((x: any) => x.id)).toEqual([admin.user.personalSpaceId]);
    const denied = await client.callTool({ name: "list_folders", arguments: { space_id: shared.body.id } });
    expect(denied.isError).toBe(true);
    await client.close();

    // Rotation: the new refresh works; reusing the old one revokes the whole grant.
    const r1 = await token({ grant_type: "refresh_token", refresh_token: ok.body.refresh_token, client_id: c.client_id });
    expect(r1.status).toBe(200);
    expect(r1.body.refresh_token).not.toBe(ok.body.refresh_token);
    const reuse = await token({ grant_type: "refresh_token", refresh_token: ok.body.refresh_token, client_id: c.client_id });
    expect(reuse.body.error).toBe("invalid_grant");
    expect((await token({ grant_type: "refresh_token", refresh_token: r1.body.refresh_token, client_id: c.client_id })).body.error).toBe("invalid_grant");
    const dead = await raw("POST", "/mcp", { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), headers: { Authorization: `Bearer ${r1.body.access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" } });
    expect(dead.status).toBe(401);
  });

  test("authorization errors: PKCE required, resource, unknown client, deny, CSRF", async () => {
    setup();
    const admin = await srv.register("admin@panko.test");
    const c = await registerClient();
    const q = (o: Record<string, string>) => new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: REDIRECT, state: "s", resource: RESOURCE, code_challenge: pkce().challenge, code_challenge_method: "S256", ...o }).toString();
    const noPkce = await raw("GET", `/oauth/authorize?${q({ code_challenge_method: "plain" })}`);
    expect(noPkce.status).toBe(303);
    expect(new URL(noPkce.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
    const badRes = await raw("GET", `/oauth/authorize?${q({ resource: "https://otro.example/mcp" })}`);
    expect(new URL(badRes.headers.get("location")!).searchParams.get("error")).toBe("invalid_target");
    const badRedirect = await raw("GET", `/oauth/authorize?${q({ redirect_uri: "https://evil.example/cb" })}`);
    expect(badRedirect.status).toBe(200); // error page, no redirect
    expect(await badRedirect.text()).toContain("redirect_uri no registrada");
    const badLogin = await raw("POST", "/oauth/login", { body: form({ email: "admin@panko.test", password: "mal", continue: q({}) }), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    expect(await badLogin.text()).toContain("Correo o contraseña incorrectos");

    const a = await authorize(admin, c.client_id);
    const deny = await raw("POST", "/oauth/authorize", { body: form({ q: a.query, csrf: a.csrf, action: "deny" }), headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: a.cookie } });
    expect(new URL(deny.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
    const forged = await raw("POST", "/oauth/authorize", { body: form({ q: a.query, csrf: "x".repeat(64), action: "allow", space_ids: admin.user.personalSpaceId }), headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: a.cookie } });
    expect(forged.status).toBe(200);
    expect(forged.headers.get("location")).toBeNull();
    const crossOrigin = await raw("POST", "/oauth/authorize", { body: form({ q: a.query, csrf: a.csrf, action: "allow", space_ids: admin.user.personalSpaceId }), headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: a.cookie, Origin: "https://evil.example" } });
    expect(crossOrigin.headers.get("location")).toBeNull();
  });

  test("Client ID Metadata Document", async () => {
    setup();
    const admin = await srv.register("admin@panko.test");
    const a = await authorize(admin, "https://cimd.example/client.json");
    const t = await token({ grant_type: "authorization_code", code: a.code, code_verifier: a.verifier, redirect_uri: REDIRECT, client_id: "https://cimd.example/client.json", resource: RESOURCE });
    expect(t.status).toBe(200);
    const conns = await srv.req("GET", "/v1/me/connections", { token: admin.token });
    expect(conns.body.items[0].clientName).toBe("Cliente CIMD");
  });

  test("separate tokens: device token not valid on /mcp nor OAuth on /v1; connections and revocation", async () => {
    const { admin, tokens } = await fullSetup();
    const asDevice = await raw("POST", "/mcp", { body: "{}", headers: { Authorization: `Bearer ${admin.token}`, "Content-Type": "application/json" } });
    expect(asDevice.status).toBe(401);
    expect((await srv.req("GET", "/v1/me", { token: tokens.access_token })).status).toBe(401);
    const conns = await srv.req("GET", "/v1/me/connections", { token: admin.token });
    expect(conns.body.items).toHaveLength(1);
    expect(conns.body.items[0]).toMatchObject({ clientName: "Claude", clientUri: null, spaceIds: [admin.user.personalSpaceId] });
    expect((await srv.req("DELETE", `/v1/me/connections/${conns.body.items[0].id}`, { token: admin.token })).status).toBe(204);
    const r = await raw("POST", "/mcp", { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), headers: { Authorization: `Bearer ${tokens.access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" } });
    expect(r.status).toBe(401);
    // RFC 7009 revocation of the refresh token.
    const again = await fullSetupSameServer(admin);
    expect((await raw("POST", "/oauth/revoke", { body: form({ token: again.refresh_token }), headers: { "Content-Type": "application/x-www-form-urlencoded" } })).status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: again.refresh_token, client_id: again.clientId })).body.error).toBe("invalid_grant");
  });
});

async function fullSetupSameServer(admin: Session) {
  const c = await registerClient();
  const a = await authorize(admin, c.client_id);
  const t = await token({ grant_type: "authorization_code", code: a.code, code_verifier: a.verifier, redirect_uri: REDIRECT, client_id: c.client_id, resource: RESOURCE });
  return { ...t.body, clientId: c.client_id };
}

describe("MCP", () => {
  test("initialize, instructions and 40 tools with the exact descriptions from AR §12.3", async () => {
    const { tokens } = await fullSetup();
    const client = await connect(tokens.access_token);
    expect(client.getServerVersion()).toEqual({ name: "panko", title: "Panko", version: "1.0.0", icons: [{ src: `${BASE}/mcp/icon.png`, mimeType: "image/png", sizes: ["256x256"] }] });
    expect(client.getInstructions()).toStartWith("Panko is the user's recipe book.");
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "add_to_shopping_list", "check_shopping_items", "create_folder", "create_recipe", "create_tag", "create_upload", "import_archive", "delete_folder", "delete_recipe", "delete_tag",
        "duplicate_recipe", "edit_shopping_item", "follow_feed", "get_cook_history", "get_import_status", "get_plan", "get_recipe", "get_recipe_history",
        "get_shopping_list", "import_recipe", "list_feed_items", "list_feeds", "list_folders", "list_meal_sections", "list_spaces", "list_tags", "log_cooked", "mark_feed_items",
        "organize_recipes", "plan_meal", "remove_from_plan", "remove_shopping_items", "rename_folder", "restore_recipe_version", "save_feed_item",
        "search_recipes", "unfollow_feed", "update_plan_entry", "update_recipe", "update_tag",
      ].sort(),
    );
    const ar = arDescriptions();
    expect(Object.keys(ar).length).toBe(40);
    for (const t of tools) expect(t.description).toBe(ar[t.name]!);
    expect(tools.find((t) => t.name === "import_recipe")!.annotations).toMatchObject({ openWorldHint: true, readOnlyHint: false });
    expect(tools.find((t) => t.name === "get_recipe")!.annotations).toMatchObject({ readOnlyHint: true });
    // Deletions are flagged as destructive and say to use them only on an explicit request; nothing else is.
    const destructive = tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name).sort();
    expect(destructive).toEqual(["delete_folder", "delete_recipe", "delete_tag", "remove_from_plan", "remove_shopping_items", "unfollow_feed"]);
    for (const n of destructive) expect(tools.find((t) => t.name === n)!.description).toContain("explicitly ask");
    // The apps have no favorites.
    const surface = tools.map((t) => [t.description, Object.keys(t.inputSchema.properties ?? {}), Object.keys((t.outputSchema as any)?.properties ?? {})]);
    expect(JSON.stringify(surface).toLowerCase()).not.toContain("favorite");
    expect(toolDefs().length).toBe(40);
    await client.close();
  });

  test("recipes: create (image and tags), search, read, update, folders and tags", async () => {
    const { admin, tokens } = await fullSetup();
    const client = await connect(tokens.access_token);
    const bad = await client.callTool({ name: "create_recipe", arguments: { recipe: { title: "" } } });
    expect(bad.isError).toBe(true);
    expect((bad.content as any)[0].text).toContain("ingredients");
    const created = await client.callTool({
      name: "create_recipe",
      arguments: {
        recipe: {
          title: "Crema de calabaza",
          summary: "Suave y rápida",
          yield: { servings: 4, text: null },
          ingredients: [{ name: null, items: [{ text: "500 g de calabaza" }, { text: "1 cebolla" }] }],
          steps: [{ name: null, items: [{ text: "Sofríe la cebolla." }, { text: "Añade la calabaza y tritura." }] }],
          tags: ["Otoño", "Cremas"],
          images: [{ url: "https://img.example/plato.png" }],
          source: { kind: "web", url: "https://blog.example/crema" },
          isFavorite: true,
        },
      },
    });
    expect(created.isError).toBeFalsy();
    const out = created.structuredContent as any;
    expect(out.recipe_url).toBe(`${BASE}/#/recipe/${out.recipe_id}?space=${admin.user.personalSpaceId}`);
    expect(out.warnings).toEqual([]);

    const found = (await client.callTool({ name: "search_recipes", arguments: { query: "calabaza" } })).structuredContent as any;
    expect(found.recipes[0]).toMatchObject({ id: out.recipe_id, title: "Crema de calabaza", servings: 4 });
    expect(found.recipes[0].is_favorite).toBeUndefined();
    expect(found.recipes[0].tags.sort()).toEqual(["Cremas", "Otoño"]);
    const byTag = (await client.callTool({ name: "search_recipes", arguments: { query: "", tag: "otoño" } })).structuredContent as any;
    expect(byTag.recipes).toHaveLength(1);
    expect((await client.callTool({ name: "search_recipes", arguments: { query: "", favorites_only: true } })).isError).toBe(true);
    expect(srv.services.records.values(admin.user.personalSpaceId, "recipe", out.recipe_id)!.isFavorite).toBe(false);

    const got = (await client.callTool({ name: "get_recipe", arguments: { recipe_id: out.recipe_id } })).structuredContent as any;
    expect(got.recipe.title).toBe("Crema de calabaza");
    expect(got.recipe.ingredients[0].items[0]).toMatchObject({ quantity: 500, unit: "g" });
    expect(got.recipe.images[0].url).toStartWith(`${BASE}/v1/b/`);
    expect(got.recipe.tags.sort()).toEqual(["Cremas", "Otoño"]);
    expect(got.recipe.isFavorite).toBeUndefined();
    expect(got.is_favorite).toBeUndefined();

    const upd = (await client.callTool({ name: "update_recipe", arguments: { recipe_id: out.recipe_id, changes: { notes: "Mejor al día siguiente.", tags: ["Otoño"] }, rating: 5 } })).structuredContent as any;
    expect(upd.updated_fields.sort()).toEqual(["notes", "rating", "tags"]);
    const unknown = await client.callTool({ name: "update_recipe", arguments: { recipe_id: out.recipe_id, changes: { color: "rojo" } } });
    expect(unknown.isError).toBe(true);
    const tags = (await client.callTool({ name: "list_tags", arguments: {} })).structuredContent as any;
    expect(tags.tags.find((t: any) => t.name === "Otoño")).toMatchObject({ color: "gray", recipe_count: 1 });
    expect(tags.tags.find((t: any) => t.name === "Cremas").recipe_count).toBe(0);
    expect(((await client.callTool({ name: "list_folders", arguments: {} })).structuredContent as any).folders).toEqual([]);

    // Changes reach the apps through sync like any other.
    const rec = srv.services.records.values(admin.user.personalSpaceId, "recipe", out.recipe_id)!;
    expect(rec.notes).toBe("Mejor al día siguiente.");
    expect((await client.callTool({ name: "update_recipe", arguments: { recipe_id: out.recipe_id, delete: true } })).isError).toBe(true);
    const gone = (await client.callTool({ name: "delete_recipe", arguments: { recipe_ids: [out.recipe_id] } })).structuredContent as any;
    expect(gone.deleted).toEqual([{ recipe_id: out.recipe_id, title: "Crema de calabaza" }]);
    expect(srv.services.records.values(admin.user.personalSpaceId, "recipe", out.recipe_id)!.deleted).toBe(true);
    expect((await client.callTool({ name: "get_recipe", arguments: { recipe_id: out.recipe_id } })).isError).toBe(true);
    await client.close();
  });

  test("meal plan and shopping", async () => {
    const { admin, tokens } = await fullSetup();
    const client = await connect(tokens.access_token);
    const r = (await client.callTool({ name: "create_recipe", arguments: { recipe: { title: "Lentejas", yield: { servings: 2, text: null }, ingredients: [{ name: null, items: [{ text: "200 g de lentejas" }, { text: "1 zanahoria" }] }], steps: [{ name: null, items: [{ text: "Cuece todo." }] }] } } })).structuredContent as any;
    const p1 = (await client.callTool({ name: "plan_meal", arguments: { date: "2026-12-07", recipe_id: r.recipe_id, meal: "lunch", servings: 4 } })).structuredContent as any;
    expect(p1).toMatchObject({ date: "2026-12-07", meal: "lunch", title: "Lentejas" });
    await client.callTool({ name: "plan_meal", arguments: { date: "2026-12-07", note: "Cena fuera", meal: "dinner" } });
    expect((await client.callTool({ name: "plan_meal", arguments: { date: "2026-12-08" } })).isError).toBe(true);
    const plan = (await client.callTool({ name: "get_plan", arguments: { start_date: "2026-12-01", end_date: "2026-12-31" } })).structuredContent as any;
    expect(plan.days).toHaveLength(1);
    expect(plan.days[0].entries.map((e: any) => [e.kind, e.meal])).toEqual([["recipe", "lunch"], ["note", "dinner"]]);
    expect((await client.callTool({ name: "get_plan", arguments: { start_date: "2026-01-01", end_date: "2026-03-01" } })).isError).toBe(true);

    // Meal sections (ARCHITECTURE §4.5): built-ins implicit, a renamed built-in, a custom one and a deleted one.
    const spaceId = admin.user.personalSpaceId;
    const custom = "0b0f6c3e-9a51-4c38-8f0e-3c1f8a2b7d10";
    const now = Date.now();
    srv.services.records.write(spaceId, "mealSection", custom, { title: "Brunch", sortIndex: 0, createdAt: now, deleted: false }, { updatedBy: null });
    srv.services.records.write(spaceId, "mealSection", builtinMealSectionId("dinner"), { title: "Supper", sortIndex: 1, createdAt: now, deleted: false }, { updatedBy: null });
    srv.services.records.write(spaceId, "mealSection", builtinMealSectionId("snack"), { title: null, sortIndex: 9, createdAt: now, deleted: true }, { updatedBy: null });
    const ms = (await client.callTool({ name: "list_meal_sections", arguments: {} })).structuredContent as any;
    expect(ms.sections.map((m: any) => [m.meal, m.name])).toEqual([["breakfast", "Breakfast"], [custom, "Brunch"], ["lunch", "Lunch"], ["dinner", "Supper"], ["dessert", "Dessert"]]);
    const p2 = (await client.callTool({ name: "plan_meal", arguments: { date: "2026-12-09", note: "Tortitas", meal: "brunch" } })).structuredContent as any;
    expect(p2).toMatchObject({ meal: custom, meal_name: "Brunch" });
    expect((await client.callTool({ name: "plan_meal", arguments: { date: "2026-12-09", note: "x", meal: "snack" } })).isError).toBe(true);
    const plan2 = (await client.callTool({ name: "get_plan", arguments: { start_date: "2026-12-07", end_date: "2026-12-07" } })).structuredContent as any;
    expect(plan2.days[0].entries.map((e: any) => e.meal_name)).toEqual(["Lunch", "Supper"]);

    const add = (await client.callTool({ name: "add_to_shopping_list", arguments: { recipe_id: r.recipe_id, servings: 4 } })).structuredContent as any;
    expect(add.added.find((a: any) => a.name === "lentejas")).toMatchObject({ quantity: 400, unit: "g" });
    const more = (await client.callTool({ name: "add_to_shopping_list", arguments: { items: ["100 g de lentejas", "2 limones"] } })).structuredContent as any;
    expect(more.merged[0]).toMatchObject({ name: "lentejas", quantity: 500 });
    expect(more.added[0].name).toBe("limones");
    const list = (await client.callTool({ name: "get_shopping_list", arguments: {} })).structuredContent as any;
    expect(list.aisles.length).toBeGreaterThan(0);
    expect(list.text).toContain("500 g lentejas");
    await client.close();
  });

  test("import_recipe + get_import_status (saves the recipe) and insufficient scopes → 403", async () => {
    const { admin, tokens } = await fullSetup();
    const client = await connect(tokens.access_token);
    const job = (await client.callTool({ name: "import_recipe", arguments: { url: "https://recetas.example/gazpacho" } })).structuredContent as any;
    expect(job.job_id).toBeTruthy();
    await imp.idle();
    const st = (await client.callTool({ name: "get_import_status", arguments: { job_id: job.job_id } })).structuredContent as any;
    expect(st.status).toBe("done");
    expect(st.recipe_id).toBeTruthy();
    expect(srv.services.records.values(admin.user.personalSpaceId, "recipe", st.recipe_id)!.title).toBe("Gazpacho");
    const draft = (await client.callTool({ name: "import_recipe", arguments: { url: "https://recetas.example/gazpacho", save: false } })).structuredContent as any;
    await imp.idle();
    const st2 = (await client.callTool({ name: "get_import_status", arguments: { job_id: draft.job_id } })).structuredContent as any;
    expect(st2.recipe_id).toBeNull();
    expect(st2.recipe.title).toBe("Gazpacho");
    await client.close();

    // Read-only connection.
    const c2 = await registerClient();
    const a = await authorize(admin, c2.client_id, { scope: "recipes:read" });
    const t = await token({ grant_type: "authorization_code", code: a.code, code_verifier: a.verifier, redirect_uri: REDIRECT, client_id: c2.client_id, resource: RESOURCE });
    expect(t.body.scope).toBe("recipes:read");
    const ro = await connect(t.body.access_token);
    await expect(ro.callTool({ name: "create_recipe", arguments: { recipe: { title: "x" } } })).rejects.toThrow();
    await ro.close();
    const r = await raw("POST", "/mcp", {
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "plan_meal", arguments: { date: "2026-12-07", note: "x" } } }),
      headers: { Authorization: `Bearer ${t.body.access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    });
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(r.headers.get("www-authenticate")).toContain("plan:write");
  });
  test("uploads: photos by image_upload_ids and an export imported with import_archive", async () => {
    const { admin, tokens } = await fullSetup();
    const client = await connect(tokens.access_token);
    const space = admin.user.personalSpaceId;
    const put = async (up: any, bytes: Uint8Array) => {
      const u = new URL(up.put_url);
      return raw("PUT", u.pathname + u.search, { body: bytes as unknown as string, headers: up.headers });
    };
    // Solid-color PNGs: different pictures (pngBytes' extra byte is lost when the server re-encodes).
    const colorPng = async (r: number) => new Uint8Array(await (await import("sharp")).default({ create: { width: 4, height: 4, channels: 3, background: { r, g: 80, b: 40 } } }).png().toBuffer());
    const upload = async (kind: string, contentType: string, bytes: Uint8Array, filename?: string) => {
      const up = (await client.callTool({ name: "create_upload", arguments: { kind, content_type: contentType, size: bytes.length, ...(filename ? { filename } : {}) } })).structuredContent as any;
      expect(up.method).toBe("PUT");
      expect(up.put_url).toStartWith(`${BASE}/v1/uploads/${up.upload_id}/data?`);
      expect((await put(up, bytes)).status).toBe(200);
      return up.upload_id as string;
    };

    // Photos: unsupported type and oversized files are refused up front.
    expect((await client.callTool({ name: "create_upload", arguments: { kind: "image", content_type: "image/gif", size: 10 } })).isError).toBe(true);
    expect((await client.callTool({ name: "create_upload", arguments: { kind: "image", content_type: "image/png", size: 16 * 1024 * 1024 } })).isError).toBe(true);
    // An upload that was never sent cannot be used.
    const empty = (await client.callTool({ name: "create_upload", arguments: { kind: "image", content_type: "image/png", size: 100 } })).structuredContent as any;
    const notSent = await client.callTool({ name: "create_recipe", arguments: { recipe: { title: "x", ingredients: [], steps: [] }, image_upload_ids: [empty.upload_id] } });
    expect(notSent.isError).toBe(true);
    expect((notSent.content as any)[0].text).toContain("PUT the file");

    const img1 = await upload("image", "image/png", await colorPng(10));
    const created = (await client.callTool({
      name: "create_recipe",
      arguments: {
        recipe: { title: "Pan de molde", ingredients: [{ name: null, items: [{ text: "500 g de harina" }] }], steps: [{ name: null, items: [{ text: "Hornea." }] }], images: [{ url: "https://img.example/plato.png" }] },
        image_upload_ids: [img1],
      },
    })).structuredContent as any;
    const v = srv.services.records.values(space, "recipe", created.recipe_id)! as any;
    expect(v.images).toHaveLength(2);
    expect(v.images[0].url).toBeUndefined(); // the uploaded photo is the cover
    expect(v.images[1].url).toBe("https://img.example/plato.png");
    expect(srv.services.blobs.isLinked(space, v.images[0].hash)).toBe(true);
    // The upload is consumed.
    expect(imp.uploads.get(img1)).toBeNull();
    expect((await client.callTool({ name: "create_recipe", arguments: { recipe: { title: "y", ingredients: [], steps: [] }, image_upload_ids: [img1] } })).isError).toBe(true);

    // update_recipe puts new photos in front of the current ones.
    const img2 = await upload("image", "image/png", await colorPng(200));
    const upd = (await client.callTool({ name: "update_recipe", arguments: { recipe_id: created.recipe_id, image_upload_ids: [img2] } })).structuredContent as any;
    expect(upd.updated_fields).toEqual(["images"]);
    const v2 = srv.services.records.values(space, "recipe", created.recipe_id)! as any;
    expect(v2.images.map((i: any) => i.hash)).toEqual([expect.any(String), v.images[0].hash, v.images[1].hash]);

    // An image upload is not an export, and vice versa.
    const img3 = await upload("image", "image/png", pngBytes(9));
    expect((await client.callTool({ name: "import_archive", arguments: { upload_id: img3 } })).isError).toBe(true);

    // A Crouton recipe (single .crumb file) with its photo inside, imported on the server.
    const crumb = new TextEncoder().encode(
      JSON.stringify({
        uuid: "11111111-2222-4333-8444-999999999999",
        name: "Bizcocho de yogur",
        serves: 8,
        dateCreated: "2024-03-01T10:00:00Z",
        ingredients: [{ order: 0, uuid: "i1", quantity: { amount: 200, quantityType: "GRAMS" }, ingredient: { uuid: "x", name: "harina" } }],
        steps: [{ order: 0, uuid: "s1", isSection: false, step: "Mezcla y hornea 40 minutos." }],
        images: [Buffer.from(pngBytes(11)).toString("base64")],
        tags: [],
      }),
    );
    const arch = await upload("archive", "application/octet-stream", crumb, "Bizcocho de yogur.crumb");
    expect((await client.callTool({ name: "create_recipe", arguments: { recipe: { title: "z", ingredients: [], steps: [] }, image_upload_ids: [arch] } })).isError).toBe(true);
    const job = (await client.callTool({ name: "import_archive", arguments: { upload_id: arch } })).structuredContent as any;
    expect(job.job_id).toBeTruthy();
    await imp.archives.idle();
    const st = (await client.callTool({ name: "get_import_status", arguments: { job_id: job.job_id } })).structuredContent as any;
    expect(st).toMatchObject({ status: "done", format: "crouton", progress: 1, recipes: { done: 1, total: 1 }, summary: { imported: 1, skipped: 0, failed: 0 } });
    const found = (await client.callTool({ name: "search_recipes", arguments: { query: "bizcocho" } })).structuredContent as any;
    const rec = srv.services.records.values(space, "recipe", found.recipes[0].id)! as any;
    expect(rec.createdAt).toBe(Date.parse("2024-03-01T10:00:00Z"));
    expect(rec.images).toHaveLength(1);
    // Importing it again skips it.
    const again = await upload("archive", "application/octet-stream", crumb, "Bizcocho de yogur.crumb");
    const job2 = (await client.callTool({ name: "import_archive", arguments: { upload_id: again } })).structuredContent as any;
    await imp.archives.idle();
    expect(((await client.callTool({ name: "get_import_status", arguments: { job_id: job2.job_id } })).structuredContent as any).summary).toMatchObject({ imported: 0, skipped: 1 });
    await client.close();
  });

  test("library: duplicate, organize, folders and tags (create, rename, recolor, delete)", async () => {
    const { admin, tokens } = await fullSetup();
    const sp = admin.user.personalSpaceId;
    const client = await connect(tokens.access_token);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(`${name}: ${(r.content as any)[0].text}`);
      return r.structuredContent as any;
    };
    const recipe = (title: string) => ({ title, yield: { servings: 2, text: null }, ingredients: [{ name: null, items: [{ text: "2 huevos" }] }], steps: [{ name: null, items: [{ text: "Bate." }] }] });
    const a = await call("create_recipe", { recipe: { ...recipe("Tortilla"), tags: ["Cena"] } });
    const b = await call("create_recipe", { recipe: recipe("Revuelto") });

    // Folders: create (no duplicates), rename, organize, delete (recipes are kept, taken out of it).
    const f = await call("create_folder", { name: "Huevos" });
    expect(f).toMatchObject({ created: true, folder: { name: "Huevos" } });
    expect(await call("create_folder", { name: "  huevos " })).toEqual({ folder: f.folder, created: false });
    expect(srv.services.records.values(sp, "collection", f.folder.id)).toMatchObject({ name: "Huevos", sortIndex: 0, deleted: false });
    expect((await call("rename_folder", { folder_id: f.folder.id, name: "Con huevo" })).folder.name).toBe("Con huevo");
    const org = await call("organize_recipes", { recipe_ids: [a.recipe_id, b.recipe_id], add_folder_ids: [f.folder.id], add_tags: ["Rápida"], remove_tags: ["Cena"] });
    expect(org.updated_recipe_ids.sort()).toEqual([a.recipe_id, b.recipe_id].sort());
    expect(org.created_tags).toEqual(["Rápida"]);
    const again = await call("organize_recipes", { recipe_ids: [a.recipe_id], add_folder_ids: [f.folder.id] });
    expect(again.updated_recipe_ids).toEqual([]);
    expect((await client.callTool({ name: "organize_recipes", arguments: { recipe_ids: [a.recipe_id], add_folder_ids: ["00000000-0000-0000-0000-000000000000"] } })).isError).toBe(true);
    expect((await call("list_folders", {})).folders).toEqual([{ id: f.folder.id, name: "Con huevo", recipe_count: 2 }]);
    const tagsNow = (await call("list_tags", {})).tags;
    expect(tagsNow.find((t: any) => t.name === "Cena").recipe_count).toBe(0);
    expect(tagsNow.find((t: any) => t.name === "Rápida").recipe_count).toBe(2);

    // Duplicate: full copy with a new id and "(copia)" (the account is in Spanish).
    const dup = await call("duplicate_recipe", { recipe_id: a.recipe_id });
    expect(dup.title).toBe("Tortilla (copia)");
    const orig = srv.services.records.values(sp, "recipe", a.recipe_id)!;
    const copy = srv.services.records.values(sp, "recipe", dup.recipe_id)!;
    expect(copy.collectionIds).toEqual(orig.collectionIds);
    expect(copy.tagIds).toEqual(orig.tagIds);
    expect(copy.ingredients).toEqual(orig.ingredients);
    expect((await call("search_recipes", { query: "", folder_id: f.folder.id })).recipes).toHaveLength(3);

    // Tags: create (default color blue, no duplicates), rename/recolor, delete (removed from recipes).
    const t = await call("create_tag", { name: "Vegetariana" });
    expect(t).toMatchObject({ created: true, tag: { name: "Vegetariana", color: "blue" } });
    expect((await call("create_tag", { name: "vegetariana", color: "red" })).created).toBe(false);
    expect((await call("update_tag", { tag_id: t.tag.id, name: "Veggie", color: "green" })).tag).toEqual({ id: t.tag.id, name: "Veggie", color: "green" });
    expect((await client.callTool({ name: "update_tag", arguments: { tag_id: t.tag.id, color: "fucsia" } })).isError).toBe(true);
    const rapida = tagsNow.find((x: any) => x.name === "Rápida");
    expect((await call("delete_tag", { tag_id: rapida.id })).recipes_updated).toBe(3);
    expect(srv.services.records.values(sp, "tag", rapida.id)!.deleted).toBe(true);
    expect(srv.services.records.values(sp, "recipe", a.recipe_id)!.tagIds).toEqual([]);
    expect((await call("delete_folder", { folder_id: f.folder.id })).recipes_updated).toBe(3);
    expect(srv.services.records.values(sp, "recipe", b.recipe_id)!.collectionIds).toEqual([]);
    expect((await call("list_folders", {})).folders).toEqual([]);
    expect((await client.callTool({ name: "rename_folder", arguments: { folder_id: f.folder.id, name: "x" } })).isError).toBe(true);

    // Bulk delete: all ids must exist, or nothing is deleted.
    expect((await client.callTool({ name: "delete_recipe", arguments: { recipe_ids: [b.recipe_id, "00000000-0000-0000-0000-000000000000"] } })).isError).toBe(true);
    expect(srv.services.records.values(sp, "recipe", b.recipe_id)!.deleted).toBe(false);
    expect((await call("delete_recipe", { recipe_ids: [b.recipe_id, dup.recipe_id] })).deleted).toHaveLength(2);
    expect((await call("search_recipes", { query: "" })).recipes.map((r: any) => r.id)).toEqual([a.recipe_id]);
    await client.close();
  });

  test("meal plan entries (move, change, remove) and shopping list (check, edit, remove, clear)", async () => {
    const { admin, tokens } = await fullSetup();
    const sp = admin.user.personalSpaceId;
    const client = await connect(tokens.access_token);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(`${name}: ${(r.content as any)[0].text}`);
      return r.structuredContent as any;
    };
    const r1 = await call("create_recipe", { recipe: { title: "Lentejas", yield: { servings: 2, text: null }, ingredients: [{ name: null, items: [{ text: "200 g de lentejas" }] }], steps: [{ name: null, items: [{ text: "Cuece." }] }] } });
    const r2 = await call("create_recipe", { recipe: { title: "Garbanzos", yield: { servings: 2, text: null }, ingredients: [{ name: null, items: [{ text: "200 g de garbanzos" }] }], steps: [{ name: null, items: [{ text: "Cuece." }] }] } });
    const e1 = await call("plan_meal", { date: "2026-12-07", recipe_id: r1.recipe_id, meal: "lunch" });
    await call("plan_meal", { date: "2026-12-08", recipe_id: r2.recipe_id, meal: "dinner" });
    const note = await call("plan_meal", { date: "2026-12-07", note: "Cena fuera", meal: "dinner" });

    // Move to the end of another day/slot, then swap its recipe and servings.
    const moved = await call("update_plan_entry", { entry_id: e1.entry_id, date: "2026-12-08", meal: "dinner" });
    expect(moved).toMatchObject({ date: "2026-12-08", meal: "dinner", kind: "recipe", title: "Lentejas" });
    expect(srv.services.records.values(sp, "mealPlanEntry", e1.entry_id)!.sortIndex).toBe(1);
    const changed = await call("update_plan_entry", { entry_id: e1.entry_id, recipe_id: r2.recipe_id, servings: 6, meal: null });
    expect(changed).toMatchObject({ recipe_id: r2.recipe_id, title: "Garbanzos", servings: 6, meal: null });
    expect((await call("update_plan_entry", { entry_id: note.entry_id, note: "Cena en casa de Ana" })).title).toBe("Cena en casa de Ana");
    expect((await client.callTool({ name: "update_plan_entry", arguments: { entry_id: e1.entry_id, note: "x" } })).isError).toBe(true);
    expect((await client.callTool({ name: "update_plan_entry", arguments: { entry_id: e1.entry_id } })).isError).toBe(true);
    expect((await call("remove_from_plan", { entry_ids: [note.entry_id] })).removed).toEqual([note.entry_id]);
    expect(srv.services.records.values(sp, "mealPlanEntry", note.entry_id)!.deleted).toBe(true);
    const plan = await call("get_plan", { start_date: "2026-12-01", end_date: "2026-12-31" });
    expect(plan.days.map((d: any) => [d.date, d.entries.length])).toEqual([["2026-12-08", 2]]);

    // Shopping list.
    const add = await call("add_to_shopping_list", { items: ["200 g de harina", "2 limones", "1 l de leche"] });
    const [harina, limones, leche] = add.added;
    expect((await call("check_shopping_items", { item_ids: [harina.item_id, limones.item_id] })).updated).toHaveLength(2);
    expect(srv.services.records.values(sp, "shoppingItem", harina.item_id)!.isChecked).toBe(true);
    let list = await call("get_shopping_list", {});
    expect(list.aisles.flatMap((a: any) => a.items).map((i: any) => i.item_id)).toEqual([leche.item_id]);
    await call("check_shopping_items", { item_ids: [limones.item_id], checked: false });
    const edited = await call("edit_shopping_item", { item_id: leche.item_id, text: "2 l de leche" });
    expect(edited).toMatchObject({ item_id: leche.item_id, name: "leche", quantity: 2, unit: "l", aisle: "dairy" });
    expect((await call("edit_shopping_item", { item_id: leche.item_id, aisle: "drinks" })).aisle).toBe("drinks");
    expect((await call("edit_shopping_item", { item_id: limones.item_id, text: "3 limas" })).name).toBe("limas");
    const cleared = await call("remove_shopping_items", { which: "checked" });
    expect(cleared.removed).toEqual([harina.item_id]);
    expect(srv.services.records.values(sp, "shoppingItem", harina.item_id)!.deleted).toBe(true);
    expect((await call("remove_shopping_items", { item_ids: [limones.item_id] })).removed).toEqual([limones.item_id]);
    expect((await client.callTool({ name: "remove_shopping_items", arguments: { item_ids: [leche.item_id], which: "all" } })).isError).toBe(true);
    expect((await call("remove_shopping_items", { which: "all" })).removed).toEqual([leche.item_id]);
    list = await call("get_shopping_list", { include_checked: true });
    expect(list.aisles).toEqual([]);
    await client.close();
  });

  test("shopping list: items grouped by recipe (subset, edited lines, unsaved recipe, several groups, merge, old style)", async () => {
    const { admin, tokens } = await fullSetup();
    const sp = admin.user.personalSpaceId;
    const client = await connect(tokens.access_token);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(`${name}: ${(r.content as any)[0].text}`);
      return r.structuredContent as any;
    };
    const recipe = (title: string, lines: string[]) =>
      call("create_recipe", { recipe: { title, yield: { servings: 4, text: null }, ingredients: [{ name: null, items: lines.map((text) => ({ text })) }], steps: [{ name: null, items: [{ text: "Mix." }] }] } });
    const cake = await recipe("Cheesecake", ["500 g cream cheese", "4 eggs", "200 g sugar"]);
    const flan = await recipe("Flan", ["6 eggs", "1 l milk", "150 g sugar"]);
    const values = (id: string) => srv.services.records.values(sp, "shoppingItem", id)!;
    const refs = (line: any) => line.recipes.map((r: any) => r.title);

    // Subset of a saved recipe, with one line edited (a substitution): only those lines, attributed to it.
    const a = await call("add_to_shopping_list", { recipes: [{ recipe_id: cake.recipe_id, ingredients: ["500 g ricotta", "4 eggs"] }] });
    expect(a.added.map((l: any) => l.name)).toEqual(["ricotta", "eggs"]);
    for (const l of a.added) expect(l.recipes).toEqual([{ recipe_id: cake.recipe_id, title: "Cheesecake" }]);
    const eggs = a.added[1];
    expect(values(eggs.item_id)).toMatchObject({ recipes: [{ id: cake.recipe_id, title: "Cheesecake" }], recipeId: cake.recipe_id, recipeTitle: "Cheesecake" });

    // Several groups in one call: a whole saved recipe scaled, an unsaved recipe and loose items. Merges append recipes.
    const b = await call("add_to_shopping_list", {
      recipes: [
        { recipe_id: flan.recipe_id, servings: 8 },
        { recipe_title: "Christmas punch", ingredients: ["1 l apple juice", "2 eggs"] },
      ],
      items: ["kitchen paper", "3 eggs"],
    });
    const mergedEggs = b.merged.find((l: any) => l.item_id === eggs.item_id);
    expect(mergedEggs.quantity).toBe(4 + 12 + 2 + 3);
    expect(refs(mergedEggs)).toEqual(["Cheesecake", "Flan", "Christmas punch"]);
    expect(values(eggs.item_id).recipes).toEqual([
      { id: cake.recipe_id, title: "Cheesecake" },
      { id: flan.recipe_id, title: "Flan" },
      { id: null, title: "Christmas punch" },
    ]);
    // The legacy pair stays the first recipe.
    expect(values(eggs.item_id)).toMatchObject({ recipeId: cake.recipe_id, recipeTitle: "Cheesecake" });
    expect(b.added.find((l: any) => l.name === "milk")).toMatchObject({ quantity: 2, unit: "l" });
    expect(refs(b.added.find((l: any) => l.name === "apple juice"))).toEqual(["Christmas punch"]);
    expect(refs(b.added.find((l: any) => l.name === "kitchen paper"))).toEqual([]);
    expect(values(b.added.find((l: any) => l.name === "kitchen paper").item_id)).toMatchObject({ recipes: [], recipeId: null, recipeTitle: null });

    // Adding the same recipe again only sums: no duplicate recipe (by id, and by folded title for unsaved ones).
    const c = await call("add_to_shopping_list", { recipes: [{ recipe_id: flan.recipe_id, ingredients: ["2 eggs"] }, { recipe_title: "CHRISTMAS punch", ingredients: ["2 eggs"] }] });
    expect(c.merged[0].quantity).toBe(25);
    expect(refs(c.merged[0])).toEqual(["Cheesecake", "Flan", "Christmas punch"]);
    // A line added by hand that matches leaves the recipes alone.
    await call("add_to_shopping_list", { items: ["2 eggs"] });
    expect(values(eggs.item_id).recipes).toHaveLength(3);

    // A legacy item (only recipeId/recipeTitle) is read through the pair and gains the list on merge.
    const legacy = "0b8f7c1e-1111-4a2b-8c3d-4e5f6a7b8c9d";
    srv.services.records.write(sp, "shoppingItem", legacy, { name: "butter", quantity: 100, unit: "g", category: "dairy", isChecked: false, recipeId: cake.recipe_id, recipeTitle: "Cheesecake", createdAt: Date.now(), deleted: false }, { updatedBy: null });
    let list = await call("get_shopping_list", {});
    const butter = list.aisles.flatMap((x: any) => x.items).find((i: any) => i.item_id === legacy);
    expect(butter).toMatchObject({ recipes: [{ recipe_id: cake.recipe_id, title: "Cheesecake" }], recipe_title: "Cheesecake" });
    const d = await call("add_to_shopping_list", { recipes: [{ recipe_title: "Shortbread", ingredients: ["50 g butter"] }] });
    expect(d.merged[0]).toMatchObject({ item_id: legacy, quantity: 150 });
    expect(values(legacy).recipes).toEqual([{ id: cake.recipe_id, title: "Cheesecake" }, { id: null, title: "Shortbread" }]);
    list = await call("get_shopping_list", {});
    expect(list.aisles.flatMap((x: any) => x.items).find((i: any) => i.item_id === eggs.item_id).recipes.map((r: any) => r.title)).toEqual(["Cheesecake", "Flan", "Christmas punch"]);

    // Old style: recipe_id + servings adds every ingredient, and items alongside it are attributed to that recipe.
    await call("remove_shopping_items", { which: "all" });
    const old = await call("add_to_shopping_list", { recipe_id: cake.recipe_id, servings: 2, items: ["1 lemon"] });
    expect(old.added.map((l: any) => [l.name, l.quantity])).toEqual([["cream cheese", 250], ["eggs", 2], ["sugar", 100], ["lemon", 1]]);
    for (const l of old.added) expect(refs(l)).toEqual(["Cheesecake"]);

    // Invalid groups.
    for (const bad of [
      { recipes: [{ recipe_title: "No lines" }] },
      { recipes: [{ servings: 2 }] },
      { recipes: [{ recipe_title: "Scaled", servings: 2, ingredients: ["1 egg"] }] },
      { recipes: [{ recipe_id: "00000000-0000-4000-8000-000000000000" }] },
    ]) expect((await client.callTool({ name: "add_to_shopping_list", arguments: bad })).isError).toBe(true);
    await client.close();
  });

  test("cooking log, recipe history and restoring a version", async () => {
    const { admin, tokens } = await fullSetup();
    const sp = admin.user.personalSpaceId;
    const client = await connect(tokens.access_token);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(`${name}: ${(r.content as any)[0].text}`);
      return r.structuredContent as any;
    };
    const r = await call("create_recipe", { recipe: { title: "Pisto", yield: { servings: 4, text: null }, ingredients: [{ name: null, items: [{ text: "2 calabacines" }] }], steps: [{ name: null, items: [{ text: "Sofríe." }] }] } });

    const log1 = await call("log_cooked", { recipe_id: r.recipe_id, date: "2026-11-30", servings: 2 });
    expect(log1.cooked_at).toBe("2026-11-30T12:00:00.000Z");
    expect(srv.services.records.values(sp, "cookLog", log1.log_id)).toMatchObject({ recipeId: r.recipe_id, servings: 2, note: "", deleted: false });
    await call("log_cooked", { recipe_id: r.recipe_id, note: "Con huevo" });
    expect((await client.callTool({ name: "log_cooked", arguments: { recipe_id: r.recipe_id, date: "2999-01-01" } })).isError).toBe(true);
    const hist = await call("get_cook_history", { recipe_id: r.recipe_id });
    expect(hist.entries.map((e: any) => e.note)).toEqual(["Con huevo", ""]);
    expect(hist.entries[1]).toMatchObject({ recipe_title: "Pisto", servings: 2 });
    expect((await call("get_cook_history", { limit: 1 })).entries).toHaveLength(1);

    // History: created + two edits (the second one past the coalescing window).
    const t0 = srv.services.now();
    await call("update_recipe", { recipe_id: r.recipe_id, changes: { title: "Pisto manchego", notes: "Mejor de un día para otro." } });
    srv.setNow(t0 + 20 * 60_000); // past the 10-minute coalescing window, within the token lifetime
    {
      await call("update_recipe", { recipe_id: r.recipe_id, changes: { title: "Pisto rápido" } });
      const page = await call("get_recipe_history", { recipe_id: r.recipe_id });
      expect(page.revisions.map((x: any) => [...x.changed].sort())).toEqual([["title"], ["notes", "title"], ["created"]]);
      const first = page.revisions[page.revisions.length - 1];
      const detail = await call("get_recipe_history", { recipe_id: r.recipe_id, revision_id: first.revision_id, limit: 1 });
      expect(detail.revisions).toHaveLength(1);
      expect(detail.next_cursor).toBeTruthy();
      expect(detail.version.recipe.title).toBe("Pisto");
      expect(detail.version.revision.changed).toEqual(["created"]);

      const restored = await call("restore_recipe_version", { recipe_id: r.recipe_id, revision_id: first.revision_id });
      expect(restored.restored_fields.sort()).toEqual(["notes", "title"]);
      const v = srv.services.records.values(sp, "recipe", r.recipe_id)!;
      expect(v.title).toBe("Pisto");
      expect(v.notes).toBe("");
      const latest = (await call("get_recipe_history", { recipe_id: r.recipe_id, limit: 1 })).revisions[0];
      expect(latest.restored_from).toBe(first.revision_id);
      expect((await call("restore_recipe_version", { recipe_id: r.recipe_id, revision_id: first.revision_id })).restored_fields).toEqual([]);
      expect((await client.callTool({ name: "get_recipe_history", arguments: { recipe_id: r.recipe_id, revision_id: "00000000-0000-0000-0000-000000000000" } })).isError).toBe(true);
    }
    await client.close();
  });

  test("Discover: follow a blog, list and mark posts, save one as a recipe, unfollow", async () => {
    const { admin, tokens } = await fullSetup();
    const sp = admin.user.personalSpaceId;
    const client = await connect(tokens.access_token);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(`${name}: ${(r.content as any)[0].text}`);
      return r.structuredContent as any;
    };
    expect((await client.callTool({ name: "follow_feed", arguments: { url: "https://nada.example/" } })).isError).toBe(true);
    const f = await call("follow_feed", { url: "https://www.cocinatest.com/feed/" });
    expect(f).toMatchObject({ already_following: false, feed: { url: "https://www.cocinatest.com/feed/", title: "Cocina Test & Co" } });
    await feeds.idle();
    expect((await call("follow_feed", { url: "https://www.cocinatest.com/feed/" })).already_following).toBe(true);
    const listed = await call("list_feeds", {});
    expect(listed.feeds).toEqual([{ feed_id: f.feed.feed_id, url: "https://www.cocinatest.com/feed/", title: "Cocina Test & Co", site_url: "https://www.cocinatest.com/", status: "ok" }]);

    const items = await call("list_feed_items", {});
    expect(items.items.length).toBeGreaterThanOrEqual(3);
    const tarta = items.items.find((i: any) => i.url === "https://www.cocinatest.com/tarta");
    const lentejas = items.items.find((i: any) => i.url === "https://www.cocinatest.com/lentejas");
    expect(tarta).toMatchObject({ feed_id: f.feed.feed_id, read: false, saved: false, hidden: false });

    const marked = await call("mark_feed_items", { item_ids: [lentejas.item_id], hidden: true, read: true });
    expect(marked.items).toEqual([{ item_id: lentejas.item_id, read: true, saved: false, hidden: true }]);
    expect(srv.services.records.values(sp, "feedItemState", feedItemStateId(lentejas.item_id))).toMatchObject({ itemId: lentejas.item_id, hidden: true, read: true });
    expect((await call("list_feed_items", {})).items.map((i: any) => i.item_id)).not.toContain(lentejas.item_id);
    expect((await call("list_feed_items", { state: "hidden" })).items.map((i: any) => i.item_id)).toEqual([lentejas.item_id]);
    expect((await call("mark_feed_items", { item_ids: [lentejas.item_id], hidden: false })).items[0]).toMatchObject({ hidden: false, read: true });
    expect((await client.callTool({ name: "mark_feed_items", arguments: { item_ids: ["00000000-0000-0000-0000-000000000000"], read: true } })).isError).toBe(true);

    const job = await call("save_feed_item", { item_id: tarta.item_id });
    await imp.idle();
    const st = await call("get_import_status", { job_id: job.job_id });
    expect(st.status).toBe("done");
    expect(srv.services.records.values(sp, "recipe", st.recipe_id)!.title).toBe("Tarta de queso al horno");
    expect((await call("list_feed_items", { state: "saved" })).items.map((i: any) => i.item_id)).toEqual([tarta.item_id]);

    expect((await call("unfollow_feed", { feed_id: f.feed.feed_id })).feed_id).toBe(f.feed.feed_id);
    expect(srv.services.records.values(sp, "feed", f.feed.feed_id)!.deleted).toBe(true);
    expect((await call("list_feeds", {})).feeds).toEqual([]);
    expect((await call("list_feed_items", {})).items).toEqual([]);
    await client.close();
  });

  test("viewers cannot use the new write tools", async () => {
    setup();
    const owner = await srv.register("owner@panko.test", { locale: "es-ES" });
    const shared = await srv.req("POST", "/v1/spaces", { token: owner.token, body: { name: "Casa" } });
    const inv = await srv.req("POST", `/v1/spaces/${shared.body.id}/invites`, { token: owner.token, body: { role: "viewer" } });
    expect(inv.status).toBe(201);
    const viewer = await srv.register("viewer@panko.test", { inviteToken: inv.body.token, locale: "es-ES" });
    const c = await registerClient();
    const a = await authorize(viewer, c.client_id);
    const t = await token({ grant_type: "authorization_code", code: a.code, code_verifier: a.verifier, redirect_uri: REDIRECT, client_id: c.client_id, resource: RESOURCE });
    const client = await connect(t.body.access_token);
    for (const [name, args] of [
      ["create_folder", { name: "x" }],
      ["create_tag", { name: "x" }],
      ["remove_shopping_items", { which: "all" }],
      ["delete_recipe", { recipe_ids: ["00000000-0000-0000-0000-000000000000"] }],
    ] as const) {
      const r = await client.callTool({ name, arguments: { ...args, space_id: shared.body.id } });
      expect(r.isError).toBe(true);
      expect((r.content as any)[0].text).toBe("You only have viewer access to this space");
    }
    expect((await client.callTool({ name: "get_cook_history", arguments: { space_id: shared.body.id } })).isError).toBeFalsy();
    await client.close();
  });
});
