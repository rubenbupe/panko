/**
 * IndexedDB "panko" (AR §11.3): one store per record type, `syncState`, `blobs`, `feedItemsCache`,
 * `pendingImports` and `kv`. Minimal promise wrapper (no dependencies): transactions allow `await`ing
 * requests of the same transaction (not anything else: it would auto-commit).
 */
import { RECORD_TYPES, type RecordType } from "../core";
import { t as tr } from "../i18n";

export const DB_NAME = "panko";
/** 2: `mealSection` store (docs/ARCHITECTURE.md §4.5) */
export const DB_VERSION = 2;

export type StoreName = RecordType | "syncState" | "blobs" | "feedItemsCache" | "pendingImports" | "kv";

/** record as stored (AR §4.4) */
export type StoredRecord = {
	id: string;
	type: RecordType;
	/** null = local only (no account or not assigned) */
	spaceId: string | null;
	/** indexable spaceId key ("local" when null: IndexedDB does not index null) */
	space: string;
	fields: Record<string, unknown>;
	clocks: Record<string, string>;
	dirtyFields: string[];
	/** 1/0: booleans are not valid IndexedDB keys */
	dirty: 0 | 1;
	syncIssue: string | null;
	/** server metadata (createdBy, updatedBy, serverUpdatedAt) */
	meta?: { createdBy?: string | null; updatedBy?: string | null; serverUpdatedAt?: number | null };
	/** max wall time of `clocks` (for "recent" sorting) */
	updatedAt: number;
	lastViewedAt?: number;
};

export type StoredBlob = { hash: string; mime: string; bytes: Blob; size: number; createdAt: number };

export const LOCAL_SPACE = "local";
export const spaceKey = (spaceId: string | null) => spaceId ?? LOCAL_SPACE;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			// creates whatever is missing: a new database, or record types added in a later version
			const has = (name: string) => db.objectStoreNames.contains(name);
			for (const t of RECORD_TYPES) {
				if (has(t)) continue;
				const s = db.createObjectStore(t, { keyPath: "id" });
				s.createIndex("space", "space");
				s.createIndex("dirty", ["space", "dirty"]);
				if (t === "recipe") s.createIndex("title", "fields.title");
				if (t === "mealPlanEntry") s.createIndex("day", "fields.day");
			}
			if (!has("syncState")) db.createObjectStore("syncState", { keyPath: "spaceId" });
			if (!has("blobs")) db.createObjectStore("blobs", { keyPath: "hash" });
			if (!has("feedItemsCache")) db.createObjectStore("feedItemsCache", { keyPath: "id" });
			if (!has("pendingImports")) db.createObjectStore("pendingImports", { keyPath: "id" });
			if (!has("kv")) db.createObjectStore("kv", { keyPath: "key" });
		};
		req.onsuccess = () => {
			const db = req.result;
			// another tab upgraded: let it, and reload into the new version
			db.onversionchange = () => {
				db.close();
				window.location.reload();
			};
			resolve(db);
		};
		req.onerror = () => reject(req.error);
		req.onblocked = () => reject(new Error(tr("library.db.blocked")));
	});
	return dbPromise;
}

export const req = <T>(r: IDBRequest<T>) =>
	new Promise<T>((resolve, reject) => {
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error);
	});

export type Tx = {
	get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined>;
	getAll<T>(store: StoreName, query?: IDBKeyRange | IDBValidKey, index?: string): Promise<T[]>;
	put(store: StoreName, value: unknown): Promise<void>;
	delete(store: StoreName, key: IDBValidKey): Promise<void>;
	raw: IDBTransaction;
};

/** one transaction; `fn` may only await requests of that same transaction */
export async function tx<R>(stores: StoreName[], mode: IDBTransactionMode, fn: (t: Tx) => Promise<R>): Promise<R> {
	const db = await openDb();
	const raw = db.transaction(stores, mode);
	const done = new Promise<void>((resolve, reject) => {
		raw.oncomplete = () => resolve();
		raw.onerror = () => reject(raw.error);
		raw.onabort = () => reject(raw.error ?? new Error(tr("library.db.aborted")));
	});
	const t: Tx = {
		raw,
		get: (s, k) => req(raw.objectStore(s).get(k)),
		getAll: (s, q, index) => req(index ? raw.objectStore(s).index(index).getAll(q) : raw.objectStore(s).getAll(q)),
		put: async (s, v) => {
			await req(raw.objectStore(s).put(v));
		},
		delete: async (s, k) => {
			await req(raw.objectStore(s).delete(k));
		},
	};
	let result: R;
	try {
		result = await fn(t);
	} catch (e) {
		try {
			raw.abort();
		} catch {
			/* already finished */
		}
		throw e;
	}
	await done;
	return result;
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
	const row = await tx(["kv"], "readonly", (t) => t.get<{ key: string; value: T }>("kv", key));
	return row?.value;
}
export async function kvSet(key: string, value: unknown): Promise<void> {
	await tx(["kv"], "readwrite", (t) => t.put("kv", { key, value }));
}
