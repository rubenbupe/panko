/**
 * `.panko` backup (docs/PANKO-FORMAT.md): exports the active space as a ZIP with the `panko.export` v1 document
 * (`panko.json`, built by `buildPankoExport` from @panko/core) and its photos (`photos/<sha256>.<ext>`), and imports
 * `.panko` archives from any platform or a single recipe (Panko recipe document or schema.org → editor). Importing
 * only adds: existing records are skipped; anything in the trash is restored.
 */
import {
	RECORD_TYPES,
	normalizeDuration,
	toIngredientSections,
	toStepSections,
	type RecipeFields,
	type RecordType,
} from "../core";
import { fullBlob, putBlob } from "./blobs";
import { getActiveSpace, list, raw, write, type Change } from "./store";
import { sha256Hex } from "../core";
import { PANKO_EXPORT_TYPES, buildPankoExport, imageType, isPankoExport, readPankoExport, readPankoFile, writePankoArchive, type PankoExportType } from "@panko/core/importers";
import { cutoutBlobs } from "@panko/core/domain";
import { t as i18n } from "../i18n";


export type ExportStats = { recipes: number; photos: number; bytes: number };

/** `only`: export just those recipes (with their folders and tags; no plan, shopping or feeds) */
export async function exportBackup(spaceName: string, only?: string[]): Promise<{ blob: Blob; stats: ExportStats }> {
	const hashes = new Set<string>();
	const pick = only ? new Set(only) : null;
	const chosen = list("recipe").filter((r) => !pick || pick.has(r.id));
	const folderIds = new Set(chosen.flatMap((r) => r.collectionIds));
	const tagIds = new Set(chosen.flatMap((r) => r.tagIds));
	const keep = (t: PankoExportType, r: { id: string; recipeId?: string | null }) =>
		!pick || (t === "recipe" ? pick.has(r.id) : t === "collection" ? folderIds.has(r.id) : t === "tag" ? tagIds.has(r.id) : t === "cookLog" ? pick.has(r.recipeId ?? "") : false);
	const records: Partial<Record<PankoExportType, Record<string, unknown>[]>> = {};
	for (const t of PANKO_EXPORT_TYPES) {
		records[t] = (list(t) as unknown as { id: string; recipeId?: string | null }[]).filter((r) => keep(t, r)) as unknown as Record<string, unknown>[];
	}
	for (const r of chosen) {
		for (const i of r.images ?? []) hashes.add(i.hash);
		for (const s of r.steps ?? []) for (const st of s.items) if (st.imageHash) hashes.add(st.imageHash);
		for (const h of cutoutBlobs((r as { cutouts?: unknown }).cutouts)) hashes.add(h);
	}
	const photos = new Map<string, Uint8Array>();
	for (const h of hashes) {
		// the original: local or from the server (with an account the web app only stores thumbnails)
		const b = await fullBlob(h);
		if (b) photos.set(h, new Uint8Array(await b.arrayBuffer()));
	}
	const doc = buildPankoExport({ records, spaceName, exportedAt: Date.now() });
	const zip = await writePankoArchive(doc, photos, "web");
	const blob = new Blob([zip as BlobPart], { type: "application/octet-stream" });
	return { blob, stats: { recipes: doc.records.recipe.length, photos: photos.size, bytes: blob.size } };
}

export function download(blob: Blob, name: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type ImportResult = { kind: "records"; added: Record<string, number>; skipped: number; restored: number } | { kind: "draft"; draft: Partial<RecipeFields> };

export async function importBackup(file: File): Promise<ImportResult> {
	let doc: unknown;
	let photos: Map<string, Uint8Array>;
	let archive: boolean;
	try {
		({ document: doc, photos, archive } = await readPankoFile(new Uint8Array(await file.arrayBuffer())));
	} catch (e) {
		throw new Error(i18n(e instanceof Error && e.message === "not_panko_archive" ? "importer.backup.notPanko" : "importer.backup.unreadable"));
	}
	if (!doc || typeof doc !== "object") throw new Error(i18n("importer.backup.unknownFormat"));
	const d = doc as Record<string, unknown>;
	if (d.format === "panko.export") {
		// a library document only travels inside a .panko archive
		if (!archive || !isPankoExport(d)) throw new Error(i18n("importer.backup.notPanko"));
		return importExport(d, photos);
	}
	if (d.format === "panko.recipe") return { kind: "draft", draft: pankoRecipeDraft(d) };
	const ld = findSchemaRecipe(doc);
	if (ld) return { kind: "draft", draft: schemaOrgDraft(ld) };
	throw new Error(i18n("importer.backup.notPanko"));
}

async function addRecords(incoming: { type: RecordType; id: string; fields: Record<string, unknown> }[]): Promise<ImportResult> {
	const added: Record<string, number> = {};
	let skipped = 0;
	let restored = 0;
	const changes: Change[] = [];
	for (const r of incoming) {
		if (!RECORD_TYPES.includes(r.type) || r.type === "feedItemState" || typeof r.id !== "string") continue;
		const prev = raw(r.type, r.id);
		const { deleted: _deleted, ...fields } = r.fields;
		if (prev && prev.fields.deleted !== true) {
			skipped++;
			continue;
		}
		if (prev && prev.spaceId !== getActiveSpace()) {
			skipped++;
			continue;
		}
		if (prev) restored++;
		else added[r.type] = (added[r.type] ?? 0) + 1;
		changes.push({ type: r.type, id: r.id, fields: { ...fields, deleted: false } as never });
	}
	for (let i = 0; i < changes.length; i += 200) await write(changes.slice(i, i + 200));
	return { kind: "records", added, skipped, restored };
}

async function importExport(d: unknown, photos: Map<string, Uint8Array>): Promise<ImportResult> {
	for (const [hash, bytes] of photos) {
		if ((await sha256Hex(bytes)) === hash) await putBlob(hash, bytes, imageType(bytes) ?? "image/jpeg");
	}
	return addRecords(readPankoExport(d));
}

/* ------------------------------------------------ single recipes → editor */

const lines = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);

function pankoRecipeDraft(d: Record<string, unknown>): Partial<RecipeFields> {
	const r = (d.recipe ?? d) as Record<string, unknown>;
	const { tags: _t, images: _i, format: _f, ...rest } = r;
	return { ...(rest as Partial<RecipeFields>), images: [] };
}

function findSchemaRecipe(v: unknown): Record<string, unknown> | null {
	if (!v || typeof v !== "object") return null;
	if (Array.isArray(v)) {
		for (const x of v) {
			const hit = findSchemaRecipe(x);
			if (hit) return hit;
		}
		return null;
	}
	const o = v as Record<string, unknown>;
	const t = o["@type"];
	if (t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"))) return o;
	return findSchemaRecipe(o["@graph"]);
}

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/<[^>]+>/g, "").trim() : "");

// TODO(core): replace with fromSchemaOrg from @panko/core/recipe (schemaorg-to-panko.json vectors)
function schemaOrgDraft(o: Record<string, unknown>): Partial<RecipeFields> {
	const ings = (Array.isArray(o.recipeIngredient) ? o.recipeIngredient : Array.isArray(o.ingredients) ? o.ingredients : []).map(text).filter(Boolean);
	const steps: string[] = [];
	const walk = (x: unknown) => {
		if (typeof x === "string") steps.push(...lines(text(x)));
		else if (Array.isArray(x)) x.forEach(walk);
		else if (x && typeof x === "object") {
			const s = x as Record<string, unknown>;
			if (s["@type"] === "HowToSection") {
				if (text(s.name)) steps.push(`${text(s.name)}:`);
				walk(s.itemListElement);
			} else walk(s.text ?? s.name);
		}
	};
	walk(o.recipeInstructions);
	const y = Array.isArray(o.recipeYield) ? o.recipeYield[0] : o.recipeYield;
	const servings = typeof y === "number" ? y : Number(/\d+/.exec(String(y ?? ""))?.[0] ?? 0);
	const url = typeof o.url === "string" ? o.url : null;
	return {
		title: text(o.name),
		summary: text(o.description),
		yield: servings > 0 ? { servings, text: typeof y === "string" && !/^\d+$/.test(y.trim()) ? y.trim() : null } : null,
		prepTime: normalizeDuration(text(o.prepTime)),
		cookTime: normalizeDuration(text(o.cookTime)),
		totalTime: normalizeDuration(text(o.totalTime)),
		source: url ? { kind: "web", url, name: null } : null,
		ingredients: toIngredientSections(ings),
		steps: toStepSections(steps),
		images: [],
	};
}
