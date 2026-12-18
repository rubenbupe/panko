// Gets an MCP access token by running the full OAuth flow (DCR → login → consent → token) against a running
// server. Usage (in Docker): bun server/test/manual/oauth-token.ts http://server:8080 admin@panko.test panko-dev-123
// Prints the access token to stdout. Development only (MCP Inspector, manual testing).
const [base = "http://localhost:8080", email = "admin@panko.test", password = "panko-dev-123"] = process.argv.slice(2);
const meta = (await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json()) as { resource: string };
const redirect = "http://127.0.0.1:6274/oauth/callback";
const reg = (await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "MCP Inspector (dev)", redirect_uris: [redirect] }) })).json()) as { client_id: string };
const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");
const query = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "x", resource: meta.resource }).toString();
const login = await fetch(`${base}/oauth/login`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ email, password, continue: query }) });
const cookie = login.headers.get("set-cookie")?.split(";")[0];
if (!cookie) throw new Error(`login failed (${login.status})`);
const html = await (await fetch(`${base}/oauth/authorize?${query}`, { headers: { Cookie: cookie } })).text();
const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1];
const body = new URLSearchParams({ q: query, csrf: csrf ?? "", action: "allow" });
for (const m of html.matchAll(/name="space_ids" value="([^"]+)"/g)) body.append("space_ids", m[1]!);
const allow = await fetch(`${base}/oauth/authorize`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie }, body });
const code = new URL(allow.headers.get("location")!).searchParams.get("code");
const tok = (await (await fetch(`${base}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: code!, code_verifier: verifier, redirect_uri: redirect, client_id: reg.client_id, resource: meta.resource }) })).json()) as { access_token: string };
console.log(tok.access_token);

export {};
