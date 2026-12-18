/**
 * Move or copy recipes to another space (docs/ARCHITECTURE.md §5.10). Every space of the account is kept locally
 * (IndexedDB holds all of them and sync goes through each one), so the copies are written straight into the target
 * with `write(…, space: target)`, as regular creates with a new id and new HLCs; the next sync uploads them.
 *
 * Photos are content-addressed: before the copies exist locally (so before sync can push them), each one is linked
 * to the target space on the server (`POST /v1/spaces/{target}/blobs/{hash}/link`). A photo the server can't link
 * but this browser has is uploaded by sync instead (§5.8 step 2).
 */
import { list, write, type Change } from "./store";
import { ApiError, apiFetch, type Space } from "./api";
import { getSpaces } from "./session";
import { hasBlob } from "./blobs";
import type { Recipe } from "./recipes";
import { copiedFields, matchByName, recipeBlobHashes, remapIds, withCreated, type Named } from "./transferPlan";
import { uuidv7 } from "../core";

export type TransferMode = "move" | "copy";

/** the spaces recipes of `from` can go to: the account's others where the user can write */
export function transferTargets(from: string | null, spaces: Space[] = getSpaces()): Space[] {
	if (!from) return [];
	return spaces.filter((s) => s.id !== from && (s.role === "owner" || s.role === "editor"));
}

/** links the recipes' photos to `target` (they already are in `source`); before writing anything that uses them */
async function linkBlobs(source: string, target: string, hashes: string[]) {
	for (const hash of hashes) {
		try {
			await apiFetch(`/v1/spaces/${target}/blobs/${hash}/link`, { method: "POST", body: { fromSpaceId: source } });
		} catch (e) {
			// not on the server for the source either (never uploaded): the copy is no worse off than the original
			if (e instanceof ApiError && e.status === 404 && e.code === "not_found") continue;
			// no permission is no permission; any other failure (offline…) is fine if sync can upload our own copy
			if (e instanceof ApiError && e.status === 403) throw e;
			if (await hasBlob(hash)) continue;
			throw e;
		}
	}
}

/** the target ids of the source space's `wanted` folders or tags, creating (in `changes`) the names `target` lacks */
function resolveNamed<T extends Named>(wanted: T[], target: Named[], create: (missing: T, id: string) => Change, changes: Change[]): Map<string, string> {
	const { matched, missing } = matchByName(wanted, target);
	const created = missing.map((m) => {
		const id = uuidv7();
		changes.push(create(m, id));
		return id;
	});
	return withCreated(wanted, matched, missing, created);
}

/**
 * Writes the copies of `recipes` (all from the same space) into `target`, with their folders and tags resolved by
 * name (created there if missing); on "move" the originals go to the trash in the same write.
 * Returns the ids of the copies (same order).
 */
export async function transferRecipes(recipes: Recipe[], target: string, mode: TransferMode): Promise<string[]> {
	const source = recipes[0]?.spaceId;
	if (!source || source === target || recipes.some((r) => r.spaceId !== source)) throw new Error("transfer: recipes must come from one other space");

	await linkBlobs(source, target, [...new Set(recipes.flatMap((r) => recipeBlobHashes(r)))]);

	const changes: Change[] = [];
	const folderIds = new Set(recipes.flatMap((r) => r.collectionIds));
	const tagIds = new Set(recipes.flatMap((r) => r.tagIds));
	const folders = resolveNamed(
		list("collection", { space: source }).filter((c) => folderIds.has(c.id)),
		list("collection", { space: target }),
		(c, id) => ({ type: "collection", id, space: target, fields: { name: c.name, sortIndex: 0 } }),
		changes,
	);
	const tags = resolveNamed(
		list("tag", { space: source }).filter((tg) => tagIds.has(tg.id)),
		list("tag", { space: target }),
		(tg, id) => ({ type: "tag", id, space: target, fields: { name: tg.name, color: tg.color } }),
		changes,
	);

	const ids = recipes.map(() => uuidv7());
	recipes.forEach((r, i) => {
		const fields = copiedFields(r, {
			title: r.title,
			collectionIds: remapIds(r.collectionIds, folders),
			tagIds: remapIds(r.tagIds, tags),
			// a move is the same recipe somewhere else: it keeps when it was added
			...(mode === "move" ? { createdAt: r.createdAt } : {}),
		});
		changes.push({ type: "recipe", id: ids[i], space: target, fields });
	});
	if (mode === "move") for (const r of recipes) changes.push({ type: "recipe", id: r.id, fields: { deleted: true } });

	await write(changes);
	return ids;
}

/** Undo of a transfer: the copies to the trash and, after a move, the originals back */
export async function undoTransfer(originals: string[], copies: string[], mode: TransferMode) {
	await write([
		...copies.map((id) => ({ type: "recipe" as const, id, fields: { deleted: true } })),
		...(mode === "move" ? originals.map((id) => ({ type: "recipe" as const, id, fields: { deleted: false } })) : []),
	]);
}
