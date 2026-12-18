import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serviceWorker } from "./sw-plugin";
import { mediapipeAssets } from "./mediapipe-plugin";
import { ocrAssets } from "./ocr-plugin";

// The API lives on the same origin as the web app (AR §6.1, session cookie). In development, Vite proxies /v1
// to the server (PANKO_API; defaults to the one from `docker compose up -d server` at the repo root).
const api = process.env.PANKO_API || "http://localhost:8080";

// @panko/ui resolves to its source (not the node_modules link): that way Vite doesn't pre-bundle it into
// node_modules/.vite and its changes show up immediately (with HMR) without clearing the cache.
const uiDir = fileURLToPath(new URL("../../packages/ui/", import.meta.url));
const uiExports: Record<string, string> = JSON.parse(readFileSync(uiDir + "package.json", "utf8")).exports;
const uiAlias = Object.entries(uiExports).map(([key, target]) =>
	key.endsWith("/*")
		? { find: new RegExp(`^@panko/ui/${key.slice(2, -2)}/(.*)$`), replacement: uiDir + target.slice(2, -1) + "$1" }
		: { find: new RegExp(`^@panko/ui/${key.slice(2).replace(/[.]/g, "\\.")}$`), replacement: uiDir + target.slice(2) },
);

// base "./" + a hash router: the build in dist/ works from any static host or folder
export default defineConfig({
	base: "./",
	// mediapipeAssets and ocrAssets before serviceWorker: the service worker leaves their files out of the precache
	plugins: [react(), tailwindcss(), mediapipeAssets(), ocrAssets(), serviceWorker()],
	// @panko/core is installed as a symlink to /core: resolve its dependencies (ajv) from the web app's node_modules
	resolve: { preserveSymlinks: true, alias: uiAlias, dedupe: ["react", "react-dom"] },
	// @panko/core isn't pre-bundled either (its changes show up without clearing the cache); its CJS dependency is
	optimizeDeps: { exclude: ["@panko/core"], include: ["@panko/core > ajv/dist/2020"] },
	server: {
		// @panko/core lives in node_modules (linked to /core): watch it so its changes invalidate the cache
		watch: { usePolling: true, interval: 300, ignored: ["!**/node_modules/@panko/core/**"] },
		proxy: {
			"/v1": { target: api, changeOrigin: false, ws: false },
		},
	},
});
