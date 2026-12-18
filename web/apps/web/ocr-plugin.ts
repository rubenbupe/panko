import type { Plugin } from "vite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Self-hosts tesseract.js for on-device OCR of photos (src/data/ocr.ts) under `tesseract/<version>/`: its worker, the
 * LSTM-only WASM cores (with and without SIMD; the worker picks one) and the language data from shared/models/ocr.
 * The page only fetches them when someone actually imports from a photo without AI, from the same origin (the CSP
 * allows no CDN), and only the languages it needs (the app's language + English). The service worker caches them on
 * that first use (sw-plugin.ts). The library's own code is a lazy chunk (dynamic import), not in the main bundle.
 * Without the package installed the build still works and photo import stays AI-only.
 *
 * The language data isn't in the repo: the first dev start or build downloads each file listed in
 * shared/models/ocr.sha256 into shared/models/ocr/ (gitignored) and keeps it only if its SHA-256 matches. Offline, the
 * missing languages are just left out.
 */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const pkgDir = (name: string) => [here(`./node_modules/${name}/`), here(`../../node_modules/${name}/`)].find((d) => existsSync(d + "package.json"));
const LANG_DIR = here("../../../shared/models/ocr/");
const CHECKSUMS = here("../../../shared/models/ocr.sha256");
/** tesseract.js 5's default data: integer LSTM models from tesseract-ocr/tessdata_best (Apache 2.0) */
const langUrl = (file: string) => `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${file.split(".")[0]}/4.0.0_best_int/${file}`;

async function ensureLanguageData(): Promise<void> {
	if (!existsSync(CHECKSUMS)) return;
	const wanted = readFileSync(CHECKSUMS, "utf8")
		.split("\n")
		.map((l) => l.trim().split(/\s+/))
		.filter((p): p is [string, string] => p.length === 2 && p[1]!.endsWith(".traineddata.gz"));
	const missing = wanted.filter(([, f]) => !existsSync(LANG_DIR + f));
	if (!missing.length) return;
	mkdirSync(LANG_DIR, { recursive: true });
	await Promise.all(
		missing.map(async ([sha, file]) => {
			try {
				const res = await fetch(langUrl(file));
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const data = Buffer.from(await res.arrayBuffer());
				if (createHash("sha256").update(data).digest("hex") !== sha) throw new Error("checksum mismatch");
				writeFileSync(LANG_DIR + file, data);
			} catch (e) {
				console.warn(`[panko-ocr] couldn't download ${file}: ${(e as Error).message}`);
			}
		}),
	);
}

function sources(): { dir: string; files: Record<string, string> } | null {
	const js = pkgDir("tesseract.js");
	const core = pkgDir("tesseract.js-core");
	if (!js || !core) return null;
	const version: string = JSON.parse(readFileSync(js + "package.json", "utf8")).version;
	const files: Record<string, string> = {
		"worker.min.js": js + "dist/worker.min.js",
		"core/tesseract-core-lstm.wasm.js": core + "tesseract-core-lstm.wasm.js",
		"core/tesseract-core-simd-lstm.wasm.js": core + "tesseract-core-simd-lstm.wasm.js",
	};
	for (const f of existsSync(LANG_DIR) ? readdirSync(LANG_DIR) : []) if (f.endsWith(".traineddata.gz")) files[`lang/${f}`] = LANG_DIR + f;
	const missing = Object.values(files).filter((f) => !existsSync(f));
	if (missing.length || !Object.keys(files).some((f) => f.startsWith("lang/"))) {
		console.warn(`[panko-ocr] photo OCR disabled, missing: ${missing.join(", ") || "shared/models/ocr/*.traineddata.gz"}`);
		return null;
	}
	return { dir: `tesseract/${version}/`, files };
}

export function ocrAssets(): Plugin {
	let src: ReturnType<typeof sources> = null;
	return {
		name: "panko-ocr",
		config: async () => {
			await ensureLanguageData();
			src = sources();
			return {
				define: {
					__PANKO_TESSERACT_DIR__: JSON.stringify(src?.dir ?? null),
					// the languages shipped (tesseract codes), so the page never asks for one that isn't there
					__PANKO_TESSERACT_LANGS__: JSON.stringify(src ? Object.keys(src.files).filter((f) => f.startsWith("lang/")).map((f) => f.slice(5, -".traineddata.gz".length)) : []),
				},
			};
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				if (!src) return next();
				const path = (req.url ?? "").split("?")[0]!.replace(/^\//, "");
				if (!path.startsWith(src.dir)) return next();
				const file = src.files[path.slice(src.dir.length)];
				if (!file) return next();
				res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript; charset=utf-8" : "application/octet-stream");
				res.end(readFileSync(file));
			});
		},
		generateBundle() {
			if (!src) return;
			for (const [name, file] of Object.entries(src.files)) this.emitFile({ type: "asset", fileName: src.dir + name, source: readFileSync(file) });
		},
	};
}
