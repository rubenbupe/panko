/**
 * A recipe's edit history (server revisions): the paged list, one revision's diff, and restoring one. A restore is
 * a normal local edit with the revision's `fields`; its sync push carries `restoredFrom` so the server labels the new
 * history entry. Pending restores live in the `kv` store (shared by every tab: only the leader tab pushes) until a
 * push has carried them.
 */
import type { RecordType } from "../core";
import { api } from "./api";
import { kvGet, kvSet } from "./db";
import { get, write } from "./store";

export type Revision = {
	id: string;
	createdAt: number;
	updatedAt: number;
	user: { id: string; name: string | null };
	device: { id: string; name: string } | null;
	/** field names, or the markers "created", "deleted" (to the trash) and "restored" (back from the trash) */
	changed: string[];
	restoredFrom: string | null;
};
export type RevisionPage = { revisions: Revision[]; nextCursor: string | null };
export type RevisionDetail = {
	revision: Revision;
	before: Record<string, unknown>;
	after: Record<string, unknown>;
	/** the whole recipe as of this revision (without deleted, isFavorite, createdAt) */
	fields: Record<string, unknown>;
};

export const MARKERS = ["created", "deleted", "restored"] as const;
export const isMarker = (f: string) => (MARKERS as readonly string[]).includes(f);

const base = (spaceId: string, recordId: string) => `/v1/spaces/${spaceId}/records/recipe/${encodeURIComponent(recordId)}/revisions`;

export function fetchRevisions(spaceId: string, recordId: string, cursor: string | null, limit = 30): Promise<RevisionPage> {
	const q = new URLSearchParams({ limit: String(limit) });
	if (cursor) q.set("cursor", cursor);
	return api<RevisionPage>(`${base(spaceId, recordId)}?${q}`);
}

export function fetchRevision(spaceId: string, recordId: string, revisionId: string): Promise<RevisionDetail> {
	return api<RevisionDetail>(`${base(spaceId, recordId)}/${encodeURIComponent(revisionId)}`);
}

/* ------------------------------------------------------------------ restore */

const PENDING_KEY = "pendingRestores";
/** a pending restore expires if no push ever carried it (the edit changed nothing, or the space went away) */
const PENDING_TTL = 7 * 86_400_000;
type Pending = Record<string, { revisionId: string; at: number }>;
const pendingKey = (type: string, id: string) => `${type}:${id.toLowerCase()}`;

async function readPending(): Promise<Pending> {
	const all = (await kvGet<Pending>(PENDING_KEY).catch(() => undefined)) ?? {};
	const now = Date.now();
	for (const [k, v] of Object.entries(all)) if (now - v.at > PENDING_TTL) delete all[k];
	return all;
}

/**
 * Labels a sync push: the changes of records with a pending restore get `restoredFrom`. `done()` (after the server
 * accepted the push) forgets the ones that went out.
 */
export async function labelRestores<C extends { type: string; id: string; restoredFrom?: string }>(changes: C[]): Promise<{ changes: C[]; done: () => Promise<void> }> {
	if (!changes.length) return { changes, done: async () => undefined };
	const pending = await readPending();
	const sent: string[] = [];
	const out = changes.map((c) => {
		const p = pending[pendingKey(c.type, c.id)];
		if (!p) return c;
		sent.push(pendingKey(c.type, c.id));
		return { ...c, restoredFrom: p.revisionId.toLowerCase() };
	});
	if (!sent.length) return { changes, done: async () => undefined };
	return {
		changes: out,
		done: async () => {
			const now = await readPending();
			for (const k of sent) if (now[k]?.revisionId === pending[k]?.revisionId) delete now[k];
			await kvSet(PENDING_KEY, now);
		},
	};
}

/** the recipe fields a restore writes: the revision's, minus anything the server didn't send */
const RESTORABLE = [
	"title",
	"summary",
	"notes",
	"language",
	"source",
	"author",
	"yield",
	"prepTime",
	"cookTime",
	"totalTime",
	"ingredients",
	"steps",
	"nutrition",
	"images",
	"video",
	"categories",
	"cuisines",
	"rating",
	"collectionIds",
	"tagIds",
] as const;

const canon = (v: unknown) => JSON.stringify(v ?? null);

/**
 * Restores a revision: writes its fields as a new local edit and marks the record so the next push carries
 * `restoredFrom`. Returns false when the recipe already matches that version (nothing to write).
 */
export async function restoreRevision(recipeId: string, detail: RevisionDetail, type: RecordType = "recipe"): Promise<boolean> {
	const current = get("recipe", recipeId) as Record<string, unknown> | undefined;
	const values: Record<string, unknown> = {};
	for (const f of RESTORABLE) if (f in detail.fields && canon(detail.fields[f]) !== canon(current?.[f])) values[f] = detail.fields[f];
	if (!Object.keys(values).length) return false;
	// marked first, so a push that starts right after the write already carries it
	const pending = await readPending();
	pending[pendingKey(type, recipeId)] = { revisionId: detail.revision.id, at: Date.now() };
	await kvSet(PENDING_KEY, pending);
	await write([{ type: "recipe", id: recipeId, fields: values as never }]);
	return true;
}
