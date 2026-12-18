/** Public MCP base URL (MCP_PUBLIC_URL): token-in-path gate, metadata and a full OAuth + MCP round trip through it. */
import { afterEach, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { gatePath } from "../src/mcp/gate";
import { mcpModule } from "../src/mcp/index";
import { createImportService, importModule } from "../src/import/routes";
import { makeServer, PASSWORD, pngBytes, type TestServer } from "./helpers";

const PUB = "https://mcp.example.com";
const TOKEN = "/s3cr3t-t0ken";
const BASE = `${PUB}${TOKEN}`;
const RESOURCE = `${BASE}/mcp`;
const REDIRECT = "https://claude.example/api/mcp/auth_callback";

let srv: TestServer;
afterEach(() => srv?.close());

function setup() {
  srv = makeServer({ AI_PROVIDER: "fake", MCP_PUBLIC_URL: `${BASE}/` }, {
    modules: (s) => {
      const imp = createImportService(s);
      return [importModule(imp), mcpModule(imp)];
    },
  });
}

const get = (url: string, init: RequestInit = {}) => srv.fetch(new Request(url, { redirect: "manual", ...init }));
const post = (url: string, body: string, headers: Record<string, string>) => get(url, { method: "POST", body, headers });
const formType = { "Content-Type": "application/x-www-form-urlencoded" };
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

describe("gatePath", () => {
  test("maps token-prefixed and RFC 9728 / 8414 well-known paths; rejects the rest", () => {
    expect(gatePath(`${TOKEN}/mcp`, TOKEN)).toBe("/mcp");
    expect(gatePath(`${TOKEN}/oauth/token`, TOKEN)).toBe("/oauth/token");
    expect(gatePath(`${TOKEN}/.well-known/oauth-authorization-server`, TOKEN)).toBe("/.well-known/oauth-authorization-server");
    expect(gatePath(`/.well-known/oauth-protected-resource${TOKEN}/mcp`, TOKEN)).toBe("/.well-known/oauth-protected-resource/mcp");
    expect(gatePath(`/.well-known/oauth-authorization-server${TOKEN}`, TOKEN)).toBe("/.well-known/oauth-authorization-server");
    expect(gatePath(`${TOKEN}/v1/uploads/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/data`, TOKEN)).toBe("/v1/uploads/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/data");
    for (const p of [`${TOKEN}/v1/uploads`, `${TOKEN}/v1/uploads/x/data`, `${TOKEN}/v1/uploads/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/complete`, "/v1/uploads/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/data"])
      expect(gatePath(p, TOKEN)).toBeNull();
    for (const p of ["/mcp", "/oauth/token", "/.well-known/oauth-protected-resource", `${TOKEN}/v1/meta`, `${TOKEN}/`, `${TOKEN}`, "/s3cr3t-t0kenX/mcp", `/.well-known/oauth-protected-resource/wrong/mcp`])
      expect(gatePath(p, TOKEN)).toBeNull();
  });
});

describe("public MCP host", () => {
  test("everything but MCP and OAuth, and anything without the token, is a 404; the private host is untouched", async () => {
    setup();
    for (const p of ["/", "/v1/meta", "/mcp", "/oauth/register", `${TOKEN}/v1/meta`, `${TOKEN}/`, "/other/mcp"]) expect((await get(`${PUB}${p}`)).status).toBe(404);
    const fav = await get(`${PUB}/favicon.ico`);
    expect(fav.status).toBe(200);
    expect(fav.headers.get("content-type")).toBe("image/png");
    expect((await get(`${PUB}/favicon.ico/x`)).status).toBe(404);
    expect((await get("http://localhost:8080/v1/meta")).status).toBe(200);
    expect((await get("http://localhost:8080/.well-known/oauth-protected-resource")).status).toBe(200);
  });

  test("metadata and the 401 challenge point at the public base", async () => {
    setup();
    for (const p of [`${TOKEN}/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource${TOKEN}/mcp`]) {
      const r = await get(`${PUB}${p}`);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ resource: RESOURCE, authorization_servers: [BASE] });
    }
    const as = (await (await get(`${PUB}/.well-known/oauth-authorization-server${TOKEN}`)).json()) as any;
    expect(as).toMatchObject({ issuer: BASE, authorization_endpoint: `${BASE}/oauth/authorize`, token_endpoint: `${BASE}/oauth/token`, registration_endpoint: `${BASE}/oauth/register` });
    const r = await post(RESOURCE, "{}", { "Content-Type": "application/json" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(`resource_metadata="${PUB}/.well-known/oauth-protected-resource${TOKEN}/mcp"`);
  });

  test("full OAuth flow and tools/list through the public base", async () => {
    setup();
    const user = await srv.register("admin@panko.test");
    const reg = await post(`${BASE}/oauth/register`, JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT] }), { "Content-Type": "application/json" });
    expect(reg.status).toBe(201);
    const clientId = ((await reg.json()) as any).client_id as string;

    const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");
    const query = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "st", resource: RESOURCE }).toString();

    const first = await get(`${BASE}/oauth/authorize?${query}`);
    expect(await first.text()).toContain(`action="${TOKEN}/oauth/login"`);
    const login = await post(`${BASE}/oauth/login`, form({ email: user.user.email, password: PASSWORD, continue: query }), formType);
    expect(login.status).toBe(303);
    expect(login.headers.get("location")).toBe(`${TOKEN}/oauth/authorize?${query}`);
    const setCookie = login.headers.get("set-cookie")!;
    expect(setCookie).toContain(`Path=${TOKEN}/oauth`);
    expect(setCookie).toContain("Secure");
    const cookie = setCookie.split(";")[0]!;

    const consent = await get(`${BASE}/oauth/authorize?${query}`, { headers: { Cookie: cookie } });
    const html = await consent.text();
    expect(html).toContain(`action="${TOKEN}/oauth/authorize"`);
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)![1]!;
    const body = new URLSearchParams({ q: query, csrf, action: "allow" });
    body.append("space_ids", user.user.personalSpaceId);
    const allow = await post(`${BASE}/oauth/authorize`, body.toString(), { ...formType, Cookie: cookie, Origin: PUB });
    expect(allow.status).toBe(303);
    const loc = new URL(allow.headers.get("location")!);
    expect(loc.searchParams.get("iss")).toBe(BASE);

    const tok = await post(`${BASE}/oauth/token`, form({ grant_type: "authorization_code", code: loc.searchParams.get("code")!, code_verifier: verifier, redirect_uri: REDIRECT, client_id: clientId, resource: RESOURCE }), formType);
    expect(tok.status).toBe(200);
    const access = ((await tok.json()) as any).access_token as string;

    const client = new Client({ name: "test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
      fetch: ((input: string | URL | Request, init?: RequestInit) => srv.fetch(new Request(input, init))) as typeof fetch,
      requestInit: { headers: { Authorization: `Bearer ${access}`, Origin: PUB } },
    });
    await client.connect(transport);
    expect((await client.listTools()).tools.length).toBeGreaterThan(30);
    // Icon announced on the public base (not the domain's favicon) and served through the gate.
    const icon = client.getServerVersion()!.icons![0]!;
    expect(icon.src).toBe(`${BASE}/mcp/icon.png`);
    const png = await get(icon.src);
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect((await png.arrayBuffer()).byteLength).toBeGreaterThan(1000);

    // A photo uploaded from the client's sandbox: the PUT URL is on the public base and passes the gate.
    const photo = pngBytes(7);
    const up = (await client.callTool({ name: "create_upload", arguments: { kind: "image", content_type: "image/png", size: photo.length } })).structuredContent as any;
    expect(up.put_url).toStartWith(`${BASE}/v1/uploads/${up.upload_id}/data?`);
    expect((await get(up.put_url, { method: "PUT", body: photo as BodyInit, headers: { "Content-Type": "image/png" } })).status).toBe(200);
    const created = await client.callTool({ name: "create_recipe", arguments: { recipe: { title: "Photo test", ingredients: [{ name: null, items: [{ text: "1 egg" }] }], steps: [{ name: null, items: [{ text: "Cook it." }] }] }, image_upload_ids: [up.upload_id] } });
    expect(created.isError).toBeFalsy();
    const rid = (created.structuredContent as any).recipe_id;
    expect((srv.services.records.values(user.user.personalSpaceId, "recipe", rid) as any).images).toHaveLength(1);
    await client.close();

    // A foreign Origin is refused even with a valid token.
    const foreign = await post(RESOURCE, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), { Authorization: `Bearer ${access}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", Origin: "https://evil.example" });
    expect(foreign.status).toBe(403);
  });
});
