/**
 * Web sync (AR §5.7–5.10, §7.1, §11.3): `@panko/core`'s `SyncEngine` over IndexedDB (`IdbLocalStore`)
 * and fetch (`transport`), per-user SSE and the §5.8 triggers with a 2 s debounce.
 * Only the leader tab (Web Locks) syncs and opens the SSE; the others receive changes over
 * BroadcastChannel and the status over the "panko-sync" channel.
 */
import * as React from "react";
import { toast } from "@panko/ui/react";
import { t } from "../i18n";
import {
	Hlc,
	RECORD_TYPES,
	SyncEngine,
	SyncHttpError,
	type FieldMap,
	type HttpTransport,
	type LocalRecord,
	type LocalStore,
	type LocalTx,
	type RecordType,
	type SpaceSyncState,
	type SyncIssue,
} from "../core";
import { LOCAL_SPACE, req, spaceKey, tx, type StoreName, type StoredRecord } from "./db";
import { afterSync, allRaw, broadcast, getActiveSpace, onLocalChange, reloadAll, useStoreVersion, type ClockRow, type ClockState } from "./store";
import { getBlob, setBlobFetcher } from "./blobs";
import { ApiError, api, apiFetch, onAuthLost, type Space } from "./api";
import {
	capabilitiesStale,
	clearSession,
	getSession,
	getSpaces,
	isOnlineSession,
	markRevoked,
	refreshCapabilities,
	refreshMe,
	setSpaces,
	useSession,
} from "./session";
import { isLeader, onLeader } from "./tabs";
import { labelRestores } from "./revisions";
import { cutoutPrefsChanged } from "./cutouts";

const RECORD_STORES = [...RECORD_TYPES] as StoreName[];
const wallOf = (h: string) => Number(h.slice(0, 13));

/* ================================================================== local store (LocalStore) */

type SyncStateRow = { spaceId: string; cursor: number; epoch: string | null; lastSyncAt?: number | null };

function parseIssue(s: string | null): SyncIssue | null {
	if (!s) return null;
	try {
		return JSON.parse(s) as SyncIssue;
	} catch {
		return { reason: "invalid_record", detail: s, at: 0 } as SyncIssue;
	}
}

function toLocal(r: StoredRecord): LocalRecord {
	const fields: FieldMap = {};
	for (const [k, t] of Object.entries(r.clocks)) fields[k] = { v: r.fields[k] ?? null, t };
	return { type: r.type, id: r.id, fields, dirty: [...r.dirtyFields], meta: (r.meta ?? null) as LocalRecord["meta"], syncIssue: parseIssue(r.syncIssue) };
}

function fromLocal(rec: LocalRecord, prev: StoredRecord | undefined, spaceId: string): StoredRecord {
	const fields: Record<string, unknown> = {};
	const clocks: Record<string, string> = {};
	for (const [k, fv] of Object.entries(rec.fields)) {
		fields[k] = fv.v;
		clocks[k] = fv.t;
	}
	// local values without a clock (server fields not received yet)
	if (prev) for (const [k, v] of Object.entries(prev.fields)) if (!(k in clocks) && !(k in prev.clocks)) fields[k] = v;
	const dirtyFields = [...new Set(rec.dirty)].filter((f) => f in clocks).sort();
	const sid = prev?.spaceId ?? spaceId;
	return {
		id: rec.id,
		type: rec.type,
		spaceId: sid,
		space: spaceKey(sid),
		fields,
		clocks,
		dirtyFields,
		dirty: dirtyFields.length ? 1 : 0,
		syncIssue: rec.syncIssue ? JSON.stringify(rec.syncIssue) : null,
		meta: (rec.meta ?? prev?.meta) as StoredRecord["meta"],
		updatedAt: Math.max(0, ...Object.values(clocks).map(wallOf)),
		...(prev?.lastViewedAt ? { lastViewedAt: prev.lastViewedAt } : {}),
	};
}

class IdbLocalStore implements LocalStore {
	async getState(spaceId: string): Promise<SpaceSyncState> {
		const row = await tx(["syncState"], "readonly", (t) => t.get<SyncStateRow>("syncState", spaceId));
		return { cursor: row?.cursor ?? 0, epoch: row?.epoch ?? null };
	}
	async dirtyRecords(spaceId: string, limit: number): Promise<LocalRecord[]> {
		return tx(RECORD_STORES, "readonly", async (t) => {
			const out: LocalRecord[] = [];
			for (const type of RECORD_TYPES) {
				if (out.length >= limit) break;
				const rows = await t.getAll<StoredRecord>(type, IDBKeyRange.only([spaceId, 1]), "dirty");
				for (const r of rows) if (out.length < limit) out.push(toLocal(r));
			}
			return out;
		});
	}
	async allRecords(spaceId: string): Promise<LocalRecord[]> {
		return tx(RECORD_STORES, "readonly", async (t) => {
			const out: LocalRecord[] = [];
			for (const type of RECORD_TYPES) for (const r of await t.getAll<StoredRecord>(type, spaceId, "space")) out.push(toLocal(r));
			return out;
		});
	}
	async transaction<T>(spaceId: string, fn: (tx: LocalTx) => Promise<T>): Promise<T> {
		const refs = new Map<string, { type: RecordType; id: string }>();
		const result = await tx([...RECORD_STORES, "syncState"], "readwrite", (t) =>
			fn({
				get: async (type, id) => {
					const r = await t.get<StoredRecord>(type, id);
					return r ? toLocal(r) : null;
				},
				put: async (rec) => {
					const prev = await t.get<StoredRecord>(rec.type, rec.id);
					await t.put(rec.type, fromLocal(rec, prev, spaceId));
					refs.set(`${rec.type}/${rec.id}`, { type: rec.type, id: rec.id });
				},
				remove: async (type, id) => {
					await t.delete(type, id);
					refs.set(`${type}/${id}`, { type, id });
				},
				setState: async (state) => {
					await t.put("syncState", { spaceId, cursor: state.cursor, epoch: state.epoch, lastSyncAt: Date.now() } satisfies SyncStateRow);
				},
			}),
		);
		await afterSync([...refs.values()]);
		return result;
	}
	async readBlob(hash: string) {
		const b = await getBlob(hash);
		return b ? { bytes: new Uint8Array(await b.bytes.arrayBuffer()), contentType: b.mime || "image/jpeg" } : null;
	}
}

/* ================================================================== network (HttpTransport) */

const transport: HttpTransport = {
	async sync(spaceId, body) {
		try {
			// a restore from the edit history: its change carries `restoredFrom` (labels the server's history entry)
			const labelled = await labelRestores(body.changes);
			const resp = await api<Awaited<ReturnType<HttpTransport["sync"]>>>(`/v1/spaces/${spaceId}/sync`, { method: "POST", body: { ...body, changes: labelled.changes } });
			await labelled.done();
			return resp;
		} catch (e) {
			if (e instanceof ApiError && e.status > 0) throw new SyncHttpError(e.status, e.code, e.message);
			throw e;
		}
	},
	async headBlob(spaceId, hash) {
		try {
			await apiFetch(`/v1/spaces/${spaceId}/blobs/${hash}`, { method: "HEAD" });
			return true;
		} catch (e) {
			if (e instanceof ApiError && e.status === 404) return false;
			throw e;
		}
	},
	async putBlob(spaceId, hash, bytes, contentType) {
		try {
			await apiFetch(`/v1/spaces/${spaceId}/blobs/${hash}`, { method: "PUT", body: new Blob([bytes as BlobPart], { type: contentType }), raw: true, headers: { "Content-Type": contentType } });
		} catch (e) {
			if (e instanceof ApiError && e.status > 0) throw new SyncHttpError(e.status, e.code, e.message);
			throw e;
		}
	},
};

/* ================================================================== visible status */

export type SyncStatus = { state: "off" | "idle" | "syncing" | "offline" | "error"; lastSyncAt: number | null; error: string | null; realtime: boolean };
let status: SyncStatus = { state: "off", lastSyncAt: null, error: null, realtime: false };
const statusListeners = new Set<() => void>();
const statusChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("panko-sync") : null;

function setStatus(next: Partial<SyncStatus>) {
	status = { ...status, ...next };
	statusListeners.forEach((fn) => fn());
	if (isLeader()) statusChannel?.postMessage({ kind: "status", status });
}
statusChannel?.addEventListener("message", (e: MessageEvent) => {
	const msg = e.data as { kind: string; status?: SyncStatus; event?: ImportEvent };
	if (msg.kind === "status" && msg.status && !isLeader()) {
		status = msg.status;
		statusListeners.forEach((fn) => fn());
	}
	if (msg.kind === "request" && isLeader()) void syncAll({ refreshSpaces: true });
	if (msg.kind === "hello" && isLeader()) statusChannel?.postMessage({ kind: "status", status });
	if (msg.kind === "import" && msg.event) importListeners.forEach((fn) => fn(msg.event!));
});

export const getSyncStatus = (): SyncStatus => status;

export function useSyncStatus(): SyncStatus {
	return React.useSyncExternalStore(
		(fn) => {
			statusListeners.add(fn);
			return () => statusListeners.delete(fn);
		},
		() => status,
		() => status,
	);
}

/** records pending upload and with issues (from the in-memory store) */
export function usePendingSync(): { pending: number; issues: { type: RecordType; id: string; title: string; issue: SyncIssue }[]; localOnly: number } {
	useSession();
	useStoreVersion();
	const out = { pending: 0, issues: [] as { type: RecordType; id: string; title: string; issue: SyncIssue }[], localOnly: 0 };
	for (const type of RECORD_TYPES) {
		for (const r of allRaw(type)) {
			if (r.spaceId === null) {
				if (type === "recipe" && r.fields.deleted !== true) out.localOnly++;
				continue;
			}
			if (r.dirty) out.pending++;
			const issue = parseIssue(r.syncIssue);
			if (issue) out.issues.push({ type, id: r.id, title: String(r.fields.title ?? r.fields.name ?? r.id), issue });
		}
	}
	return out;
}

/* ================================================================== import events (SSE `import`) */

export type ImportEvent = { jobId: string; status: string; stage: string | null; progress: number };
const importListeners = new Set<(e: ImportEvent) => void>();
export function onImportEvent(fn: (e: ImportEvent) => void) {
	importListeners.add(fn);
	return () => importListeners.delete(fn);
}

/* ================================================================== engine */

const store = new IdbLocalStore();
let engine: SyncEngine | null = null;
let loadedClock: ClockState | null = null;
let spacesFetchedAt = 0;
let spacesDirty = true;
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

async function readClock(): Promise<ClockState> {
	return (await tx(["kv"], "readonly", (t) => t.get<ClockRow>("kv", "clock")))!.value;
}

const hlcGreater = (a: { wall: number; counter: number }, b: { wall: number; counter: number }) => a.wall > b.wall || (a.wall === b.wall && a.counter > b.counter);

async function getEngine(): Promise<SyncEngine> {
	const st = await readClock();
	if (!engine) {
		engine = new SyncEngine({
			store,
			transport,
			clock: Hlc.fromState(st),
			clockOffsetMs: st.clockOffsetMs || 0,
			onForbidden: () => {
				spacesDirty = true;
			},
		});
	} else if (hlcGreater(st, engine.clock)) {
		// local edits (store.write) advance the clock in kv
		engine.clock.wall = st.wall;
		engine.clock.counter = st.counter;
	}
	loadedClock = st;
	return engine;
}

/** persists the engine clock; if a local edit advanced it meanwhile, the greater one wins */
async function persistClock() {
	if (!engine) return;
	const e = engine;
	await tx(["kv"], "readwrite", async (t) => {
		const row = (await t.get<ClockRow>("kv", "clock"))!;
		const cur = row.value;
		const advanced = loadedClock && hlcGreater(cur, loadedClock);
		const take = advanced && hlcGreater(cur, e.clock) ? cur : e.clock;
		await t.put("kv", {
			key: "clock",
			value: { ...cur, wall: take.wall, counter: take.counter, maxRemote: e.clock.maxRemote > cur.maxRemote ? e.clock.maxRemote : cur.maxRemote, clockOffsetMs: e.clockOffsetMs },
		});
	});
}

/** records and state of a space the user no longer belongs to (AR §5.10) */
async function dropSpace(spaceId: string) {
	await tx([...RECORD_STORES, "syncState"], "readwrite", async (t) => {
		for (const type of RECORD_TYPES) for (const r of await t.getAll<StoredRecord>(type, spaceId, "space")) await t.delete(type, r.id);
		await t.delete("syncState", spaceId);
	});
	await reloadAll();
	broadcast("all", "sync");
}

async function knownSpaceIds(): Promise<string[]> {
	const rows = await tx(["syncState"], "readonly", (t) => t.getAll<SyncStateRow>("syncState"));
	const ids = new Set(rows.map((r) => r.spaceId));
	for (const type of RECORD_TYPES) for (const r of allRaw(type)) if (r.spaceId) ids.add(r.spaceId);
	return [...ids];
}

export async function refreshSpaces(): Promise<Space[]> {
	const { items } = await api<{ items: Space[] }>("/v1/spaces");
	spacesFetchedAt = Date.now();
	spacesDirty = false;
	const keep = new Set(items.map((s) => s.id));
	for (const id of await knownSpaceIds()) if (!keep.has(id)) await dropSpace(id);
	await setSpaces(items);
	return items;
}

async function runSync(opts: { refreshSpaces?: boolean; only?: string[] }) {
	const s = getSession();
	if (!isOnlineSession(s) || !isLeader()) return;
	if (typeof navigator !== "undefined" && navigator.onLine === false) {
		setStatus({ state: "offline" });
		return;
	}
	setStatus({ state: "syncing", error: null });
	try {
		if (opts.refreshSpaces || spacesDirty || Date.now() - spacesFetchedAt > 5 * 60_000) await refreshSpaces();
		const e = await getEngine();
		const all = getSpaces().map((sp) => sp.id);
		const active = getActiveSpace() ?? s.personalSpaceId;
		// the active space first; with `only` (SSE event), just those
		const order = (opts.only?.length ? opts.only : [active, ...all.filter((id) => id !== active)]).filter((id) => all.includes(id));
		for (const id of order) {
			const out = await e.syncSpace(id);
			if (out.status === "device_revoked") {
				await handleRevoked();
				return;
			}
			if (out.status === "space_gone") {
				await dropSpace(id);
				spacesDirty = true;
				continue;
			}
			if (out.status === "error") throw out.error;
		}
		await persistClock();
		setStatus({ state: "idle", lastSyncAt: Date.now(), error: null });
	} catch (err) {
		await persistClock().catch(() => undefined);
		const offline = err instanceof ApiError && err.code === "network";
		setStatus({ state: offline ? "offline" : "error", error: offline ? null : err instanceof Error ? err.message : String(err) });
	}
}

/** syncs now (no debounce); if one is in progress, chains another when it finishes */
export function syncAll(opts: { refreshSpaces?: boolean; only?: string[] } = {}): Promise<void> {
	if (!isLeader()) {
		statusChannel?.postMessage({ kind: "request" });
		return Promise.resolve();
	}
	if (running) {
		again = true;
		return running;
	}
	running = (async () => {
		let o = opts;
		do {
			again = false;
			await runSync(o);
			o = {};
		} while (again);
	})().finally(() => {
		running = null;
	});
	return running;
}

/** debounced trigger (2 s by default, AR §5.8) */
export function scheduleSync(delay = 2000) {
	if (!isOnlineSession(getSession())) return;
	if (timer) clearTimeout(timer);
	timer = setTimeout(() => {
		timer = null;
		void syncAll();
	}, delay);
}

/* ================================================================== SSE (AR §7.1) */

let es: EventSource | null = null;
let backoff = 0;
let connectedAt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let hiddenTimer: ReturnType<typeof setTimeout> | null = null;

async function needsSync(spaceId: string, seq: number, epoch: string) {
	const st = await store.getState(spaceId);
	return seq > st.cursor || (st.epoch !== null && st.epoch !== epoch);
}

function openEvents() {
	if (es || !isLeader() || !isOnlineSession(getSession()) || document.visibilityState === "hidden") return;
	const src = new EventSource("/v1/events");
	es = src;
	src.onopen = () => {
		connectedAt = Date.now();
		setStatus({ realtime: true });
	};
	src.addEventListener("hello", (e) => {
		const d = JSON.parse((e as MessageEvent).data) as { spaces: { spaceId: string; seq: number; epoch: string }[] };
		const known = new Set(getSpaces().map((s) => s.id));
		if (d.spaces.some((s) => !known.has(s.spaceId)) || d.spaces.length !== known.size) spacesDirty = true;
		void Promise.all(d.spaces.map(async (s) => ((await needsSync(s.spaceId, s.seq, s.epoch)) ? s.spaceId : null))).then((ids) => {
			const todo = ids.filter((x): x is string => !!x);
			if (todo.length || spacesDirty) void syncAll({ only: todo });
		});
	});
	src.addEventListener("space", (e) => {
		const d = JSON.parse((e as MessageEvent).data) as { spaceId: string; seq: number; epoch: string };
		void needsSync(d.spaceId, d.seq, d.epoch).then((yes) => yes && scheduleSync(300));
	});
	src.addEventListener("spaces", () => {
		spacesDirty = true;
		scheduleSync(300);
	});
	src.addEventListener("capabilities", () => void refreshCapabilities().catch(() => undefined));
	// account settings changed on another device (the card style, §4.6): the user again, then the records
	src.addEventListener("me", () => {
		cutoutPrefsChanged();
		void refreshMe()
			.catch(() => undefined)
			.then(() => scheduleSync(300));
	});
	src.addEventListener("import", (e) => {
		const d = JSON.parse((e as MessageEvent).data) as ImportEvent;
		importListeners.forEach((fn) => fn(d));
		statusChannel?.postMessage({ kind: "import", event: d });
	});
	src.addEventListener("revoked", () => void handleRevoked());
	src.onerror = () => {
		src.close();
		if (es === src) es = null;
		setStatus({ realtime: false });
		if (!isOnlineSession(getSession())) return;
		if (connectedAt && Date.now() - connectedAt > 60_000) backoff = 0;
		connectedAt = 0;
		const base = Math.min(60_000, 1000 * 2 ** backoff);
		backoff = Math.min(backoff + 1, 6);
		const delay = base * (0.8 + Math.random() * 0.4);
		if (reconnectTimer) clearTimeout(reconnectTimer);
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null;
			// a 401 here (device revoked) is caught by apiFetch, which stops everything
			void refreshCapabilities()
				.then(openEvents)
				.catch((err) => {
					if (!(err instanceof ApiError) || err.status !== 401) openEvents();
				});
		}, delay);
	};
}

function closeEvents() {
	if (reconnectTimer) clearTimeout(reconnectTimer);
	reconnectTimer = null;
	es?.close();
	es = null;
	setStatus({ realtime: false });
}

/* ================================================================== lifecycle */

let started = false;

/** starts sync (leader tab with a session): on startup, on sign-in and after "Continue" */
export function startSync() {
	if (!isOnlineSession(getSession())) {
		setStatus({ state: "off", realtime: false });
		return;
	}
	setBlobFetcher(fetchBlob);
	if (!isLeader()) {
		statusChannel?.postMessage({ kind: "hello" });
		return;
	}
	spacesDirty = true;
	setStatus({ state: "idle" });
	void syncAll({ refreshSpaces: true });
	openEvents();
	if (capabilitiesStale()) void refreshMe().catch(() => undefined);
}

export function stopSync() {
	closeEvents();
	if (timer) clearTimeout(timer);
	timer = null;
	setBlobFetcher(null);
	setStatus({ state: "off", realtime: false });
}

async function fetchBlob(hash: string, width: number | null = null): Promise<Blob | null> {
	const s = getSession();
	if (!isOnlineSession(s)) return null;
	const active = getActiveSpace();
	const ids = [...new Set([active, ...getSpaces().map((sp) => sp.id)].filter(Boolean) as string[])];
	for (const id of ids) {
		try {
			const res = await apiFetch(`/v1/spaces/${id}/blobs/${hash}${width ? `?w=${width}` : ""}`);
			return await res.blob();
		} catch (e) {
			if (e instanceof ApiError && (e.status === 404 || e.status === 403)) continue;
			// 400/415: the server doesn't produce that thumbnail; the caller asks for the original
			return null;
		}
	}
	return null;
}

/** AR §5.10: 401 device_revoked → stop sync/SSE; data stays visible and editable */
async function handleRevoked() {
	const s = getSession();
	if (!s || s.revoked) return;
	stopSync();
	await markRevoked();
	toast(t("account.revoked.title"), { description: t("account.revoked.body") });
}

let installed = false;
export function installSync() {
	if (installed) return;
	installed = true;
	onAuthLost((e) => {
		if (isOnlineSession(getSession()) && (e.code === "device_revoked" || e.code === "unauthorized" || e.code === "account_disabled")) void handleRevoked();
	});
	onLocalChange(() => {
		if (isLeader()) scheduleSync();
	});
	onLeader((leader) => {
		if (leader) {
			started = true;
			startSync();
		}
	});
	document.addEventListener("visibilitychange", () => {
		if (!isLeader() || !isOnlineSession(getSession())) return;
		if (document.visibilityState === "visible") {
			if (hiddenTimer) clearTimeout(hiddenTimer);
			hiddenTimer = null;
			openEvents();
			scheduleSync(500);
			if (capabilitiesStale()) void refreshCapabilities().catch(() => undefined);
		} else {
			// in the background the SSE closes after 5 min (AR §7.1)
			hiddenTimer = setTimeout(closeEvents, 5 * 60_000);
		}
	});
	window.addEventListener("online", () => scheduleSync(500));
	window.addEventListener("offline", () => setStatus({ state: "offline" }));
	if (!started && isOnlineSession(getSession())) startSync();
}

/* ================================================================== first sign-in and sign-out (AR §5.9, §5.10) */

/** local-only records (no account) in this browser */
export function localOnlyCounts(): { recipes: number; total: number } {
	let recipes = 0;
	let total = 0;
	for (const type of RECORD_TYPES)
		for (const r of allRaw(type)) {
			if (r.spaceId !== null || r.fields.deleted === true) continue;
			total++;
			if (type === "recipe") recipes++;
		}
	return { recipes, total };
}

/** uploads local data: `spaceId = dest` (feedItemState → personal) with all fields dirty; nothing is deleted */
export async function adoptLocal(dest: string) {
	const s = getSession();
	if (!s) return;
	await tx(RECORD_STORES, "readwrite", async (t) => {
		for (const type of RECORD_TYPES) {
			for (const r of await t.getAll<StoredRecord>(type, LOCAL_SPACE, "space")) {
				const sid = type === "feedItemState" ? s.personalSpaceId : dest;
				const dirtyFields = Object.keys(r.clocks).sort();
				await t.put(type, { ...r, spaceId: sid, space: spaceKey(sid), dirtyFields, dirty: dirtyFields.length ? 1 : 0, syncIssue: null } satisfies StoredRecord);
			}
		}
	});
	await reloadAll();
	broadcast("all", "sync");
	await syncAll();
}

/** deletes from the browser the photos (and thumbnails) no longer used by any recipe left here */
async function dropUnusedPhotos() {
	await tx(["recipe", "blobs"], "readwrite", async (t) => {
		const used = new Set<string>();
		for (const r of await t.getAll<StoredRecord>("recipe")) {
			const f = r.fields as { images?: { hash: string }[]; steps?: { items: { imageHash?: string | null }[] }[] };
			for (const i of f.images ?? []) used.add(i.hash);
			for (const sec of f.steps ?? []) for (const st of sec.items) if (st.imageHash) used.add(st.imageHash);
		}
		for (const key of (await req(t.raw.objectStore("blobs").getAllKeys())) as string[]) {
			// a thumbnail (`hash@w480`) stays if its photo is still in use
			if (!used.has(key.split("@")[0]!)) await t.delete("blobs", key);
		}
	});
}

/**
 * Sign out: with `keep`, personal-space data becomes local-only (keeping ids and clocks) and shared-space
 * data is deleted; without `keep`, all account data is deleted.
 */
export async function signOut(keep: boolean) {
	const s = getSession();
	stopSync();
	if (s && !s.revoked) await api("/v1/auth/logout", { method: "POST", quiet401: true }).catch(() => undefined);
	const personal = s?.personalSpaceId ?? null;
	await tx([...RECORD_STORES, "syncState"], "readwrite", async (t) => {
		for (const type of RECORD_TYPES) {
			for (const r of await t.getAll<StoredRecord>(type)) {
				if (r.spaceId === null) continue;
				if (keep && r.spaceId === personal) await t.put(type, { ...r, spaceId: null, space: LOCAL_SPACE, syncIssue: null } satisfies StoredRecord);
				else await t.delete(type, r.id);
			}
		}
		for (const row of await t.getAll<SyncStateRow>("syncState")) await t.delete("syncState", row.spaceId);
	});
	await dropUnusedPhotos();
	await clearSession();
	await reloadAll();
	broadcast("all", "sync");
}
