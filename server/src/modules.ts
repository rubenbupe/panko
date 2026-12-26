/** Optional modules mounted on the base app (import, Discover/feeds, MCP/OAuth). */
import type { RouteModule } from "./app";
import { createFeedService, feedModule } from "./feeds/routes";
import { createImportService, importModule } from "./import/routes";
import { CutoutService, cutoutModule } from "./cutouts";
import { mcpModule } from "./mcp/index";
import type { Services } from "./services";

export function extraModules(services: Services): RouteModule[] {
  const imports = createImportService(services);
  const feeds = createFeedService(services);
  return [importModule(imports), feedModule(feeds, imports), mcpModule(imports, {}, feeds), cutoutModule(new CutoutService(services))];
}
