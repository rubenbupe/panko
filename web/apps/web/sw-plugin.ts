import type { Plugin } from "vite";
import { readdirSync, statSync } from "node:fs";

/**
 * Generates dist/sw.js (AR §11.3, B4): precaches the shell (HTML/JS/CSS/fonts/illustrations) in a cache
 * versioned by the build's content; cache-first for the shell, network-only for /v1/* (the data is already
 * in IndexedDB). No dependencies (no Workbox).
 */
export function serviceWorker(): Plugin {
	let publicDir = "public";
	return {
		name: "panko-sw",
		apply: "build",
		configResolved(c) {
			publicDir = c.publicDir;
		},
		async generateBundle(_, bundle) {
			const files = new Set<string>(Object.keys(bundle));
			const walk = (dir: string, prefix: string) => {
				for (const f of readdirSync(dir)) {
					const p = `${dir}/${f}`;
					if (statSync(p).isDirectory()) walk(p, `${prefix}${f}/`);
					else files.add(`${prefix}${f}`);
				}
			};
			try {
				walk(publicDir, "");
			} catch {
				/* no public dir */
			}
			files.delete("sw.js");
			// MediaPipe (camera hands-free, mediapipe-plugin.ts, ~20 MB) and tesseract.js (photo OCR, ocr-plugin.ts, ~25 MB
			// with every language): never precached, cached on first use instead
			const lazyDir = (root: string) => [...files].find((f) => f.startsWith(root + "/"))?.split("/").slice(0, 2).join("/") ?? null;
			const mediapipe = lazyDir("mediapipe");
			const tesseract = lazyDir("tesseract");
			for (const f of [...files]) if (f.startsWith("mediapipe/") || f.startsWith("tesseract/")) files.delete(f);
			const list = ["./", ...[...files].filter((f) => !f.endsWith(".map")).sort().map((f) => `./${f}`)];
			// the version follows the content of the build: a new build → a new cache → "New version available"
			const enc = new TextEncoder();
			const parts: Uint8Array[] = [];
			for (const f of [...files].sort()) {
				const item = bundle[f];
				parts.push(enc.encode(f));
				if (item && item.type === "chunk") parts.push(enc.encode(item.code));
				else if (item && item.type === "asset") parts.push(typeof item.source === "string" ? enc.encode(item.source) : item.source);
			}
			const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
			let at = 0;
			for (const p of parts) {
				all.set(p, at);
				at += p.length;
			}
			const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
			const version = [...digest.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
			this.emitFile({ type: "asset", fileName: "sw.js", source: swSource(version, list, mediapipe, tesseract) });
		},
	};
}

function swSource(version: string, files: string[], mediapipe: string | null, tesseract: string | null) {
	return `// Panko service worker — generated at build time (sw-plugin.ts). Version ${version}
const CACHE = "panko-shell-${version}";
const FILES = ${JSON.stringify(files)};

self.addEventListener("install", (event) => {
	event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});

// MediaPipe for camera hands-free and tesseract.js for photo OCR: fetched the first time they're used and kept
// (cache-first) for offline use; another version's files are dropped
const LAZY = { mediapipe: ${JSON.stringify(mediapipe)}, tesseract: ${JSON.stringify(tesseract)} };
const dropStale = (name, dir) =>
	caches.open("panko-" + name).then((c) => c.keys().then((reqs) => Promise.all(reqs.filter((r) => !dir || !new URL(r.url).pathname.includes("/" + dir + "/")).map((r) => c.delete(r)))));

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("panko-shell-") && k !== CACHE).map((k) => caches.delete(k))))
			.then(() => Promise.all(Object.entries(LAZY).map(([name, dir]) => dropStale(name, dir))))
			.then(() => self.clients.claim()),
	);
});

self.addEventListener("message", (event) => {
	if (event.data === "skip-waiting") self.skipWaiting();
});

// The share target (manifest share_target, POST): shared files wait in the "panko-share" cache for the page
// (data/sharedFiles.ts), which opens the import that fits them; a shared link or text goes on as ?url=…&text=…
// (router.tsx, adoptShareTarget).
const SHARE_CACHE = "panko-share";
async function receiveShare(req) {
	const base = new URL("./", self.registration.scope);
	let form;
	try {
		form = await req.formData();
	} catch {
		return Response.redirect(base.href, 303);
	}
	const files = form.getAll("files").filter((f) => typeof f !== "string" && f.size > 0);
	if (files.length) {
		await caches.delete(SHARE_CACHE);
		const cache = await caches.open(SHARE_CACHE);
		await Promise.all(
			files.map((f, i) =>
				cache.put(new Request(new URL("__shared/" + i, base).href), new Response(f, { headers: { "content-type": f.type || "application/octet-stream", "x-file-name": encodeURIComponent(f.name || "file") } })),
			),
		);
		return Response.redirect(base.href + "#/import?shared=1", 303);
	}
	const params = new URLSearchParams();
	for (const k of ["url", "text", "title"]) {
		const v = form.get(k);
		if (typeof v === "string" && v.trim()) params.set(k, v);
	}
	return Response.redirect(base.href + (params.toString() ? "?" + params.toString() : ""), 303);
}

self.addEventListener("fetch", (event) => {
	const req = event.request;
	if (req.method === "POST" && new URL(req.url).pathname.endsWith("/share-target")) {
		event.respondWith(receiveShare(req));
		return;
	}
	if (req.method !== "GET") return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	// the API and invitation links always go to the network (the data is in IndexedDB)
	if (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/i/") || url.pathname.startsWith("/.well-known/") || url.pathname.startsWith("/mcp")) return;
	const lazy = Object.keys(LAZY).find((name) => url.pathname.includes("/" + name + "/"));
	if (lazy) {
		event.respondWith(
			caches.open("panko-" + lazy).then((c) =>
				c.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => (res.ok && res.status === 200 ? c.put(req, res.clone()).then(() => res) : res))),
			),
		);
		return;
	}
	if (req.mode === "navigate") {
		event.respondWith(caches.match("./", { ignoreSearch: true }).then((hit) => hit || fetch(req)));
		return;
	}
	event.respondWith(
		caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)),
	);
});
`;
}
