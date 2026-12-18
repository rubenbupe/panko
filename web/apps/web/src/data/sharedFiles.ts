/**
 * Files shared to the installed app (manifest `share_target`, POST): the service worker (sw-plugin.ts) keeps them in
 * the "panko-share" cache and opens `#/import?shared=1`; the page takes them from there once (AppShell) and opens the
 * import that fits them.
 */
const SHARE_CACHE = "panko-share";

/** the shared files, removed from the cache as they are read (none outside a browser with the Cache API) */
export async function takeSharedFiles(): Promise<File[]> {
	if (typeof caches === "undefined") return [];
	try {
		const cache = await caches.open(SHARE_CACHE);
		const keys = await cache.keys();
		const files: File[] = [];
		for (const req of [...keys].sort((a: Request, b: Request) => a.url.localeCompare(b.url, undefined, { numeric: true }))) {
			const res = await cache.match(req);
			if (!res) continue;
			const type = res.headers.get("content-type") ?? "application/octet-stream";
			const name = decodeURIComponent(res.headers.get("x-file-name") ?? "file");
			files.push(new File([await res.blob()], name, { type }));
		}
		await caches.delete(SHARE_CACHE);
		return files;
	} catch {
		return [];
	}
}

export type SharedImport = "photo" | "pdf" | "backup" | "app";

const IMAGE = /\.(jpe?g|png|webp|heic|heif)$/i;

/**
 * Which import the shared files go to: photos (all images), a PDF (one), a `.panko` file (a backup or a recipe), and
 * anything else to «Import from another app» (it recognises other apps' exports, or says it can't).
 */
export function sharedImportKind(files: File[]): SharedImport {
	if (files.every((f) => f.type.startsWith("image/") || IMAGE.test(f.name))) return "photo";
	const first = files[0]!;
	if (first.type === "application/pdf" || /\.pdf$/i.test(first.name)) return "pdf";
	if (/\.panko$/i.test(first.name)) return "backup";
	return "app";
}
