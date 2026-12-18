/** Remote MCP server (AR §12.1): stateless Streamable HTTP at `/mcp`, with OAuth 2.1 (oauth.ts) and tools (tools.ts). */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { RouteModule } from "../app";
import type { FeedService } from "../feeds/service";
import type { AuthInfo } from "../http";
import type { ImportService } from "../import/pipeline";
import { SERVER_VERSION } from "../routes/meta";
import type { Services } from "../services";
import { HttpError } from "../util";
import { OAuth, oauthRoutes } from "./oauth";
import { INSTRUCTIONS, McpTools, requiredScopes, ToolError, toolDefs, type ToolName } from "./tools";

/** Panko's icon, served at `/mcp/icon.png` and announced in serverInfo so clients don't fall back to the domain's favicon. */
const ICON = Bun.file(new URL("./icon.png", import.meta.url));

function buildServer(tools: McpTools, auth: AuthInfo, log: Services["log"], base: string): Server {
  const icons = [{ src: `${base}/mcp/icon.png`, mimeType: "image/png", sizes: ["256x256"] }];
  const server = new Server({ name: "panko", title: "Panko", version: SERVER_VERSION, icons }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  const defs = toolDefs();
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: defs.map((d) => ({ name: d.name, description: d.description, inputSchema: d.inputSchema as never, outputSchema: d.outputSchema as never, annotations: d.annotations })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const def = defs.find((d) => d.name === req.params.name);
    if (!def) return { isError: true, content: [{ type: "text", text: `Unknown tool: ${req.params.name}` }] };
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    try {
      tools.validateInput(def, args);
      const out = await tools.call(def.name as ToolName, args, auth);
      return { structuredContent: out, content: [{ type: "text", text: JSON.stringify(out) }] };
    } catch (e) {
      if (e instanceof ToolError) return { isError: true, content: [{ type: "text", text: e.message }] };
      if (e instanceof HttpError) {
        const msg = e.code === "forbidden" ? "You only have viewer access to this space" : e.code === "space_not_found" ? "Space not found" : `${e.code}: ${e.message}`;
        return { isError: true, content: [{ type: "text", text: msg }] };
      }
      log.error(`MCP ${def.name}`, e);
      return { isError: true, content: [{ type: "text", text: "Internal error" }] };
    }
  });
  return server;
}

/** `feeds` (optional) enables the Discover tools. */
export function mcpModule(imports: ImportService | null, opts: ConstructorParameters<typeof OAuth>[1] = {}, feeds: FeedService | null = null): RouteModule {
  return (app, s) => {
    if (!s.config.mcpEnabled) return;
    const oauth = new OAuth(s, opts);
    const tools = new McpTools(s, imports, feeds);
    oauthRoutes(app, s, oauth);

    const unauthorized = (desc?: string) =>
      new Response(JSON.stringify({ error: "invalid_token", error_description: desc ?? "Missing or invalid access token" }), {
        status: 401,
        headers: { "Content-Type": "application/json", "WWW-Authenticate": oauth.wwwAuthenticate(desc ? `, error="invalid_token", error_description="${desc}"` : "") },
      });

    app.get("/mcp/icon.png", () => new Response(ICON, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } }));
    app.get("/mcp", () => new Response(null, { status: 405, headers: { Allow: "POST" } }));
    app.delete("/mcp", () => new Response(null, { status: 405, headers: { Allow: "POST" } }));

    app.post("/mcp", async (c) => {
      // DNS rebinding protection: if there is an Origin, it must be ours.
      const origin = c.req.header("origin");
      if (origin && !oauth.isOwnOrigin(origin)) return c.json({ error: "forbidden_origin" }, 403);
      const m = /^Bearer\s+(.+)$/i.exec(c.req.header("authorization") ?? "");
      if (!m) return unauthorized();
      const auth = oauth.verifyAccess(m[1]!.trim());
      if (!auth) return unauthorized("The access token is invalid or expired");
      if (s.config.requireEmailVerification && auth.user.email_verified_at === null) return c.json({ error: "email_not_verified" }, 403);
      s.limiter.hit(`mcp:${auth.user.id}`, 600, 60_000);

      let body: unknown;
      try {
        const text = await c.req.text();
        if (text.length > 4 * 1024 * 1024) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, 413);
        body = JSON.parse(text);
      } catch {
        return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
      }
      // Scopes: 403 insufficient_scope with WWW-Authenticate (AR §12.2) before entering the SDK.
      const msgs = (Array.isArray(body) ? body : [body]) as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } }[];
      for (const msg of msgs) {
        if (msg?.method !== "tools/call") continue;
        const need = requiredScopes(String(msg.params?.name ?? ""), msg.params?.arguments);
        const missing = need.filter((x) => !auth.oauth!.scopes.includes(x));
        if (missing.length) {
          return new Response(JSON.stringify({ error: "insufficient_scope", error_description: `Missing scope: ${missing.join(" ")}` }), {
            status: 403,
            headers: { "Content-Type": "application/json", "WWW-Authenticate": `Bearer error="insufficient_scope", scope="${[...new Set([...auth.oauth!.scopes, ...need])].join(" ")}", resource_metadata="${oauth.protectedResourceMetadataUrl()}"` },
          });
        }
      }

      const server = buildServer(tools, auth, s.log, oauth.base);
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await server.connect(transport);
      try {
        const res = await transport.handleRequest(c.req.raw, { parsedBody: body });
        const out = new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers });
        return out;
      } finally {
        await transport.close().catch(() => {});
        await server.close().catch(() => {});
      }
    });
  };
}
