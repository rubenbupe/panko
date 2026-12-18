/**
 * "Import from another app" worker (docs/IMPORTERS.md §10–§11): reads the file with `@panko/core/importers` off the
 * UI thread, without network. The main thread requests recipes one at a time ("next") and stores them.
 */
import { detectFormat, importArchive, type ArchiveItem } from "@panko/core/importers";

export type WorkerRequest = { type: "open"; name: string; buffer: ArrayBuffer } | { type: "next" };
export type WorkerResponse =
	| { type: "format"; format: string; container: string | null }
	| { type: "item"; item: ArchiveItem }
	| { type: "done" }
	| { type: "error"; message: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null; postMessage(m: WorkerResponse): void };
let items: AsyncGenerator<ArchiveItem> | null = null;

scope.onmessage = async (e) => {
	const m = e.data;
	try {
		if (m.type === "open") {
			const bytes = new Uint8Array(m.buffer);
			const det = detectFormat(m.name, bytes);
			if (det.format !== "unknown") items = importArchive(m.name, bytes, det);
			scope.postMessage({ type: "format", format: det.format, container: det.container });
		} else if (m.type === "next") {
			const r = items ? await items.next() : { done: true as const, value: undefined };
			scope.postMessage(r.done ? { type: "done" } : { type: "item", item: r.value });
		}
	} catch (err) {
		scope.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
	}
};
