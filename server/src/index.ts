/** Panko server startup. */
import { createApp } from "./app";
import { loadConfig } from "./config";
import { mcpGate } from "./mcp/gate";
import { extraModules } from "./modules";
import { createServices } from "./services";

const config = loadConfig();
const services = createServices(config);
const app = createApp(services, extraModules(services));

const server = Bun.serve({
  port: config.port,
  hostname: "0.0.0.0",
  idleTimeout: 0, // SSE: long-lived connections are closed by the hub itself.
  maxRequestBodySize: Math.max(config.blobMaxBytes, config.uploadMaxBytes, config.archiveMaxBytes) + 1024 * 1024,
  fetch: (req, srv) => {
    const r = mcpGate(req, config);
    return r instanceof Response ? r : app.fetch(r, srv);
  },
});

services.log.info(`Panko listening on :${server.port} (${config.publicUrl}${config.mcpPublicUrl ? "; public MCP on " + new URL(config.mcpPublicUrl).host : ""}); AI: ${config.aiProvider}; data: ${config.dataDir}`);

const stop = () => {
  services.log.info("Cerrando…");
  server.stop(true);
  services.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
