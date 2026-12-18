import type { Plugin } from "vite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Self-hosts MediaPipe for camera hands-free (src/handsfree/camera.ts) under `mediapipe/<version>/`: its ESM build and
 * WASM from @mediapipe/tasks-vision, and the hand / face landmarker models (the same files the Android app downloads). Nothing of it goes into the app's bundle: the page imports it at runtime only when hands-free is
 * turned on, from the same origin (the CSP allows no CDN), and the service worker caches it then (sw-plugin.ts), so
 * after the first use it also works offline. Without the package installed the build still works and hands-free
 * reports "unavailable".
 *
 * The models aren't in the repo: the first dev start or build downloads each one listed in shared/models/mediapipe.sha256
 * from Google's MediaPipe storage (pinned version 1) into shared/models/mediapipe/ (gitignored) and keeps it only if its
 * SHA-256 matches. Offline, hands-free stays unavailable in that build.
 */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const PACKAGE_DIRS = [here("./node_modules/@mediapipe/tasks-vision/"), here("../../node_modules/@mediapipe/tasks-vision/")];
const MODELS_DIR = here("../../../shared/models/mediapipe/");
const CHECKSUMS = here("../../../shared/models/mediapipe.sha256");
const modelUrl = (file: string) => {
	const name = file.replace(/\.task$/, "");
	return `https://storage.googleapis.com/mediapipe-models/${name}/${name}/float16/1/${file}`;
};

async function ensureModels(): Promise<void> {
	if (!existsSync(CHECKSUMS)) return;
	const wanted = readFileSync(CHECKSUMS, "utf8")
		.split("\n")
		.map((l) => l.trim().split(/\s+/))
		.filter((p): p is [string, string] => p.length === 2 && p[1]!.endsWith(".task"));
	const missing = wanted.filter(([, f]) => !existsSync(MODELS_DIR + f));
	if (!missing.length) return;
	mkdirSync(MODELS_DIR, { recursive: true });
	await Promise.all(
		missing.map(async ([sha, file]) => {
			try {
				const res = await fetch(modelUrl(file));
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const data = Buffer.from(await res.arrayBuffer());
				if (createHash("sha256").update(data).digest("hex") !== sha) throw new Error("checksum mismatch");
				writeFileSync(MODELS_DIR + file, data);
			} catch (e) {
				console.warn(`[panko-mediapipe] couldn't download ${file}: ${(e as Error).message}`);
			}
		}),
	);
}

/** published name → source file */
function sources(): { dir: string; files: Record<string, string> } | null {
	const pkg = PACKAGE_DIRS.find((d) => existsSync(d + "package.json"));
	if (!pkg) return null;
	const version: string = JSON.parse(readFileSync(pkg + "package.json", "utf8")).version;
	const files: Record<string, string> = {
		"vision_bundle.mjs": pkg + "vision_bundle.mjs",
		"vision_wasm_internal.js": pkg + "wasm/vision_wasm_internal.js",
		"vision_wasm_internal.wasm": pkg + "wasm/vision_wasm_internal.wasm",
		"hand_landmarker.task": MODELS_DIR + "hand_landmarker.task",
		"face_landmarker.task": MODELS_DIR + "face_landmarker.task",
	};
	const missing = Object.values(files).filter((f) => !existsSync(f));
	if (missing.length) {
		console.warn(`[panko-mediapipe] hands-free disabled, missing: ${missing.join(", ")}`);
		return null;
	}
	return { dir: `mediapipe/${version}/`, files };
}

const TYPES: Record<string, string> = {
	mjs: "text/javascript; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	wasm: "application/wasm",
	task: "application/octet-stream",
};

export function mediapipeAssets(): Plugin {
	let src: ReturnType<typeof sources> = null;
	return {
		name: "panko-mediapipe",
		config: async () => {
			await ensureModels();
			src = sources();
			return { define: { __PANKO_MEDIAPIPE_DIR__: JSON.stringify(src?.dir ?? null) } };
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				if (!src) return next();
				const path = (req.url ?? "").split("?")[0]!.replace(/^\//, "");
				if (!path.startsWith(src.dir)) return next();
				const file = src.files[path.slice(src.dir.length)];
				if (!file) return next();
				res.setHeader("Content-Type", TYPES[file.split(".").pop()!] ?? "application/octet-stream");
				res.end(readFileSync(file));
			});
		},
		generateBundle() {
			if (!src) return;
			for (const [name, file] of Object.entries(src.files)) this.emitFile({ type: "asset", fileName: src.dir + name, source: readFileSync(file) });
		},
	};
}
