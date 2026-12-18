/**
 * "Import from another app" (docs/IMPORTERS.md): detects the format (Paprika, Mela, Recipe Keeper, Mealie,
 * Crouton, schema.org) and reads the file in a worker, locally, with no network or account; recipes are added to the active space here.
 * Never overwrites or deletes: skips existing recipes and restores one with the same id that was in the trash (§1).
 * Photos as JPEG of at most 1600 px (`putImage`); tags and folders matched by name.
 */
import {
	FORMAT_NAMES,
	ImportDeduper,
	archiveImages,
	detectFormat,
	formatMinutes,
	importArchive,
	normalizedKey,
	toIngredientSections,
	toStepSections,
	uuidv4,
	type ArchiveFormat,
	type ArchiveItem,
	type ArchiveRecipe,
	type ImageRef,
	type RecipeFields,
} from "../core";
import { putImage } from "./blobs";
import { list, write, type Change } from "./store";
import { textToNutrition } from "./recipes";
import type { WorkerRequest, WorkerResponse } from "./importWorker";
import { t as i18n } from "../i18n";

export type ImportProgress = { done: number; total: number; current?: string; format?: ArchiveFormat };
export type ImportSummary = { format: ArchiveFormat; imported: string[]; skipped: string[]; failed: { name: string; error: string }[] };

/** The file is not in any supported format (§4.2 `unknown`). */
export class UnknownFileError extends Error {
	constructor() {
		super(i18n("importer.app.unknown"));
	}
}

export const formatName = (f: ArchiveFormat) => FORMAT_NAMES[f];

const lines = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);

interface Reader {
	format: ArchiveFormat | "unknown";
	/** null: the container could not be read (broken zip) */
	container: string | null;
	next(): Promise<ArchiveItem | null>;
	close(): void;
}

/** Reader in a worker; on this thread if the browser can't create one. */
async function openReader(name: string, bytes: Uint8Array): Promise<Reader> {
	let worker: Worker | null = null;
	try {
		worker = new Worker(new URL("./importWorker.ts", import.meta.url), { type: "module" });
	} catch {
		worker = null;
	}
	if (!worker) {
		const det = detectFormat(name, bytes);
		const it = det.format === "unknown" ? null : importArchive(name, bytes, det);
		return {
			format: det.format,
			container: det.container,
			next: async () => {
				const r = it ? await it.next() : null;
				return r && !r.done ? r.value : null;
			},
			close: () => void it?.return(undefined),
		};
	}
	const w = worker;
	let pending: ((r: WorkerResponse) => void) | null = null;
	const ask = (req: WorkerRequest, transfer: Transferable[] = []) =>
		new Promise<WorkerResponse>((resolve) => {
			pending = resolve;
			w.postMessage(req, transfer);
		});
	w.onmessage = (e: MessageEvent<WorkerResponse>) => pending?.(e.data);
	w.onerror = (e) => {
		e.preventDefault();
		pending?.({ type: "error", message: e.message || "worker" });
	};
	const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
	const opened = await ask({ type: "open", name, buffer }, [buffer]);
	if (opened.type === "error") {
		w.terminate();
		throw new Error(opened.message);
	}
	return {
		format: opened.type === "format" ? (opened.format as ArchiveFormat | "unknown") : "unknown",
		container: opened.type === "format" ? opened.container : null,
		next: async () => {
			const r = await ask({ type: "next" });
			if (r.type === "error") throw new Error(r.message);
			return r.type === "item" ? r.item : null;
		},
		close: () => w.terminate(),
	};
}

const errorText = (code: string | null) => (code === "not_a_recipe" ? i18n("importer.app.notRecipe") : i18n("importer.app.unreadable"));

let running = false;

/** Imports a file from another app; only one import at a time (§10). */
export async function importFromApp(file: File, onProgress: (p: ImportProgress) => void, signal?: AbortSignal): Promise<ImportSummary> {
	if (running) throw new Error(i18n("importer.app.busy"));
	running = true;
	try {
		return await runImport(file, onProgress, signal);
	} finally {
		running = false;
	}
}

async function runImport(file: File, onProgress: (p: ImportProgress) => void, signal?: AbortSignal): Promise<ImportSummary> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	let reader: Reader;
	try {
		reader = await openReader(file.name, bytes);
	} catch (e) {
		if (e instanceof Error && e.message === "unknown_format") throw new UnknownFileError();
		throw new Error(i18n("importer.app.unreadableFile"));
	}
	if (reader.format === "unknown") {
		reader.close();
		if (reader.container === null) throw new Error(i18n("importer.app.unreadableFile"));
		throw new UnknownFileError();
	}
	const format = reader.format;
	const summary: ImportSummary = { format, imported: [], skipped: [], failed: [] };

	// what is already in the active space (trash included, to restore by id)
	const dedupe = new ImportDeduper(
		list("recipe", { includeDeleted: true }).map((r) => ({ id: r.id, title: r.title, sourceURL: r.source?.url ?? null, deleted: r.deleted === true })),
	);
	const tagsByKey = new Map(list("tag").map((t) => [normalizedKey(t.name), t.id]));
	const foldersByKey = new Map(list("collection").map((c) => [normalizedKey(c.name), c.id]));

	let batch: Change[] = [];
	let pendingRecipes = 0;
	const flush = async () => {
		if (batch.length) await write(batch);
		batch = [];
		pendingRecipes = 0;
	};
	let done = 0;
	let total = 0;
	onProgress({ done, total, format });
	try {
		for (;;) {
			if (signal?.aborted) break;
			let item: ArchiveItem | null;
			try {
				item = await reader.next();
			} catch (e) {
				if (e instanceof Error && e.message === "unreadable_file") throw new Error(i18n("importer.app.unreadableFile"));
				throw e;
			}
			if (!item) break;
			total = Math.max(item.total, done + 1);
			const entryName = item.entry.split("/").pop() ?? item.entry;
			onProgress({ done, total, current: item.recipe?.title || entryName, format });
			done++;
			if (!item.recipe) {
				summary.failed.push({ name: entryName, error: errorText(item.error) });
				continue;
			}
			const r = item.recipe;
			const id = r.id ?? uuidv4();
			const title = r.title || i18n("common.untitled");
			const decision = dedupe.decide({ id, title: r.title, sourceURL: r.sourceURL });
			if (decision === "skip") {
				summary.skipped.push(title);
				continue;
			}
			try {
				const tagIds: string[] = [];
				for (const tg of r.tags) {
					const key = normalizedKey(tg.name);
					let tid = tagsByKey.get(key);
					if (!tid) {
						tid = uuidv4();
						tagsByKey.set(key, tid);
						batch.push({ type: "tag", id: tid, fields: { name: tg.name.slice(0, 60), color: tg.color } });
					}
					if (!tagIds.includes(tid)) tagIds.push(tid);
				}
				const collectionIds: string[] = [];
				for (const name of r.folders) {
					const key = normalizedKey(name);
					let cid = foldersByKey.get(key);
					if (!cid) {
						cid = uuidv4();
						foldersByKey.set(key, cid);
						batch.push({ type: "collection", id: cid, fields: { name: name.slice(0, 100), sortIndex: 0 } });
					}
					if (!collectionIds.includes(cid)) collectionIds.push(cid);
				}
				const images: ImageRef[] = [];
				for (const img of archiveImages(r)) {
					const stored = await putImage(img.bytes, img.type).catch(() => null);
					if (stored && !images.some((i) => i.hash === stored.hash)) images.push({ hash: stored.hash, width: stored.width, height: stored.height });
				}
				const fields = archiveToRecipe(r, title, images, tagIds, collectionIds);
				batch.push({ type: "recipe", id, fields: decision === "restore" ? { ...fields, deleted: false } : fields });
				pendingRecipes++;
				summary.imported.push(title);
			} catch (e) {
				summary.failed.push({ name: title, error: e instanceof Error ? e.message : i18n("common.error") });
			}
			if (pendingRecipes >= 20) await flush();
		}
		await flush();
	} finally {
		reader.close();
	}
	onProgress({ done, total: Math.max(total, done), format });
	return summary;
}

export function archiveToRecipe(r: ArchiveRecipe, title: string, images: ImageRef[], tagIds: string[], collectionIds: string[] = []): Partial<RecipeFields> {
	return {
		title: title.slice(0, 300),
		summary: r.summary,
		yield: r.servings > 0 ? { servings: Math.min(r.servings, 1000), text: null } : null,
		prepTime: r.prepMinutes > 0 ? formatMinutes(r.prepMinutes) : null,
		cookTime: r.cookMinutes > 0 ? formatMinutes(r.cookMinutes) : null,
		source: r.sourceURL ? { kind: "web", url: r.sourceURL, name: r.sourceName } : r.sourceName ? { kind: "manual", url: null, name: r.sourceName } : null,
		notes: r.notes,
		nutrition: r.nutrition ? textToNutrition(r.nutrition) : null,
		ingredients: toIngredientSections(lines(r.ingredientsText)),
		steps: toStepSections(lines(r.stepsText)),
		images,
		tagIds,
		collectionIds,
		rating: r.rating,
		isFavorite: r.isFavorite,
		// the date it was added in the source app, if present (keeps the "Recently added" order)
		...(r.createdAt !== null ? { createdAt: r.createdAt } : {}),
	};
}
