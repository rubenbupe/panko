/**
 * The web app's store: IndexedDB records kept in memory (for synchronous reads from React), writes with a
 * per-field HLC (AR §5.2: one edit = one HLC for all changed fields) and notification of other tabs over
 * BroadcastChannel ("panko"), which reload what changed from IndexedDB.
 */
import * as React from "react";
import { DEFAULTS, HLC_ZERO, Hlc, RECORD_INFO, RECORD_TYPES, canon, randomNodeId, uuidv4, type RecordFields, type RecordType } from "../core";
import { openDb, spaceKey, tx, type StoredRecord, type Tx } from "./db";

export type Rec<T extends RecordType> = RecordFields[T] & { id: string; spaceId: string | null; meta?: StoredRecord["meta"]; updatedAt: number; dirty: boolean };

export type ClockState = { node: string; wall: number; counter: number; maxRemote: string; clockOffsetMs: number };
export type ClockRow = { key: "clock"; value: ClockState };

const cache = new Map<RecordType, Map<string, StoredRecord>>(RECORD_TYPES.map((t) => [t, new Map()]));
const versions = new Map<RecordType, number>(RECORD_TYPES.map((t) => [t, 0]));
const listeners = new Set<() => void>();
let ready = false;
let activeSpace: string | null = null;
let nodeId = "";

const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("panko") : null;

function notify(types: Iterable<RecordType>) {
	for (const t of types) versions.set(t, (versions.get(t) ?? 0) + 1);
	snapshots.clear();
	listeners.forEach((fn) => fn());
}

export function subscribe(fn: () => void) {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

/* ---------------------------------------------------------------- boot */

export async function boot(): Promise<void> {
	if (ready) return;
	await openDb();
	nodeId = await tx(["kv"], "readwrite", async (t) => {
		const row = await t.get<ClockRow>("kv", "clock");
		if (row) return row.value.node;
		const node = randomNodeId();
		await t.put("kv", { key: "clock", value: { node, wall: 0, counter: 0, maxRemote: HLC_ZERO, clockOffsetMs: 0 } });
		return node;
	});
	await tx([...RECORD_TYPES], "readonly", async (t) => {
		for (const type of RECORD_TYPES) {
			const rows = await t.getAll<StoredRecord>(type);
			const m = cache.get(type)!;
			m.clear();
			for (const r of rows) m.set(r.id, r);
		}
	});
	ready = true;
	channel?.addEventListener("message", (e: MessageEvent) => {
		const msg = e.data as { kind: string; refs?: { type: RecordType; id: string }[]; origin?: string };
		if (msg.kind === "records" && msg.refs) {
			const refs = msg.refs;
			// an edit in another tab: the leader tab syncs it (same trigger as a local edit)
			void reload(refs).then(() => msg.origin === "local" && changeHooks.forEach((fn) => fn(refs)));
		}
		if (msg.kind === "reload-all") void reloadAll();
	});
	notify(RECORD_TYPES);
}

export const getNodeId = () => nodeId;
export const isReady = () => ready;

async function reload(refs: { type: RecordType; id: string }[]) {
	const types = [...new Set(refs.map((r) => r.type))];
	await tx(types, "readonly", async (t) => {
		for (const r of refs) {
			const row = await t.get<StoredRecord>(r.type, r.id);
			if (row) cache.get(r.type)!.set(r.id, row);
			else cache.get(r.type)!.delete(r.id);
		}
	});
	notify(types);
}

export async function reloadAll() {
	await tx([...RECORD_TYPES], "readonly", async (t) => {
		for (const type of RECORD_TYPES) {
			const m = cache.get(type)!;
			m.clear();
			for (const r of await t.getAll<StoredRecord>(type)) m.set(r.id, r);
		}
	});
	notify(RECORD_TYPES);
}

/** notifies the other tabs (and this one) of changes made outside `write` (sync, bulk import) */
export function broadcast(refs: { type: RecordType; id: string }[] | "all", origin: "local" | "sync" = "local") {
	channel?.postMessage(refs === "all" ? { kind: "reload-all", origin } : { kind: "records", refs, origin });
}

/* ------------------------------------------------------------ space */

export function setActiveSpace(spaceId: string | null) {
	if (activeSpace === spaceId) return;
	activeSpace = spaceId;
	notify(RECORD_TYPES);
}
export const getActiveSpace = () => activeSpace;

/* ------------------------------------------------------------- reads */

function toRec<T extends RecordType>(r: StoredRecord): Rec<T> {
	return { ...(DEFAULTS[r.type] as object), ...r.fields, id: r.id, spaceId: r.spaceId, meta: r.meta, updatedAt: r.updatedAt, dirty: r.dirty === 1 } as Rec<T>;
}

const snapshots = new Map<string, unknown>();

/** visible (not deleted) records of the active space */
export function list<T extends RecordType>(type: T, opts: { space?: string | null; includeDeleted?: boolean } = {}): Rec<T>[] {
	const space = opts.space === undefined ? activeSpace : opts.space;
	const key = `${type}|${spaceKey(space)}|${opts.includeDeleted ? 1 : 0}|${versions.get(type)}`;
	const hit = snapshots.get(key);
	if (hit) return hit as Rec<T>[];
	const out: Rec<T>[] = [];
	for (const r of cache.get(type)!.values()) {
		if (r.spaceId !== space) continue;
		if (!opts.includeDeleted && r.fields.deleted === true) continue;
		out.push(toRec<T>(r));
	}
	snapshots.set(key, out);
	return out;
}

export function get<T extends RecordType>(type: T, id: string | undefined | null): Rec<T> | undefined {
	if (!id) return undefined;
	const r = cache.get(type)!.get(id);
	return r ? toRec<T>(r) : undefined;
}

export function raw(type: RecordType, id: string): StoredRecord | undefined {
	return cache.get(type)!.get(id);
}

export function allRaw(type: RecordType): StoredRecord[] {
	return [...cache.get(type)!.values()];
}

/** React: the records of a type (re-renders on change) */
export function useRecords<T extends RecordType>(type: T): Rec<T>[] {
	return React.useSyncExternalStore(subscribe, () => list(type), () => [] as Rec<T>[]);
}
export function useRecord<T extends RecordType>(type: T, id: string | undefined | null): Rec<T> | undefined {
	const v = React.useSyncExternalStore(
		subscribe,
		() => (id ? cache.get(type)!.get(id) : undefined),
		() => undefined,
	);
	return React.useMemo(() => (v ? toRec<T>(v) : undefined), [v]);
}
export function useStoreVersion(): number {
	return React.useSyncExternalStore(
		subscribe,
		() => [...versions.values()].reduce((a, b) => a + b, 0),
		() => 0,
	);
}

/* ------------------------------------------------------------ writes */

export type Change<T extends RecordType = RecordType> = {
	type: T;
	id?: string;
	/** field values; on create they are filled in with the type's `default`s */
	fields: Partial<RecordFields[T]>;
	/** space for a create (defaults to the active one) */
	space?: string | null;
};

const wallOf = (h: string) => Number(h.slice(0, 13));

/** writes records: one HLC for the whole edit, only on the fields that change (AR §5.2) */
export async function write(changes: Change[]): Promise<string[]> {
	if (!changes.length) return [];
	const ids = changes.map((c) => c.id ?? uuidv4());
	const types = [...new Set(changes.map((c) => c.type))];
	const refs: { type: RecordType; id: string }[] = [];
	const written: StoredRecord[] = [];
	await tx(["kv", ...types], "readwrite", async (t: Tx) => {
		const row = (await t.get<ClockRow>("kv", "clock"))!;
		const clock = Hlc.fromState(row.value);
		const h = clock.now(Date.now() + (row.value.clockOffsetMs || 0));
		for (const [i, c] of changes.entries()) {
			const id = ids[i]!;
			const prev = await t.get<StoredRecord>(c.type, id);
			let rec: StoredRecord;
			let values: Record<string, unknown>;
			if (!prev) {
				const space = c.space === undefined ? activeSpace : c.space;
				values = { ...(DEFAULTS[c.type] as object), createdAt: Date.now(), deleted: false, ...c.fields };
				rec = { id, type: c.type, spaceId: space, space: spaceKey(space), fields: {}, clocks: {}, dirtyFields: [], dirty: 0, syncIssue: null, updatedAt: 0 };
			} else {
				rec = { ...prev, fields: { ...prev.fields }, clocks: { ...prev.clocks }, dirtyFields: [...prev.dirtyFields] };
				values = c.fields as Record<string, unknown>;
			}
			let touched = false;
			const serverFields = RECORD_INFO[c.type].serverFields;
			for (const [f, v] of Object.entries(values)) {
				if (v === undefined) continue;
				if (prev && f in rec.fields && canon(rec.fields[f]) === canon(v)) continue;
				// server-written fields (x-panko-writer: server): local value without a clock, never uploaded
				if (serverFields.includes(f)) {
					rec.fields[f] = v;
					continue;
				}
				rec.fields[f] = v;
				rec.clocks[f] = h;
				if (!rec.dirtyFields.includes(f)) rec.dirtyFields.push(f);
				touched = true;
			}
			if (!touched && prev) continue;
			rec.dirtyFields.sort();
			rec.dirty = rec.dirtyFields.length ? 1 : 0;
			rec.updatedAt = Math.max(0, ...Object.values(rec.clocks).map(wallOf));
			await t.put(c.type, rec);
			written.push(rec);
			refs.push({ type: c.type, id });
		}
		await t.put("kv", { key: "clock", value: { ...row.value, ...clock.state } });
	});
	for (const r of written) cache.get(r.type)!.set(r.id, r);
	notify(types);
	broadcast(refs);
	changeHooks.forEach((fn) => fn(refs));
	return ids;
}

export async function create<T extends RecordType>(type: T, fields: Partial<RecordFields[T]>, id?: string): Promise<string> {
	const [newId] = await write([{ type, id: id ?? uuidv4(), fields }]);
	return newId!;
}
export async function update<T extends RecordType>(type: T, id: string, fields: Partial<RecordFields[T]>): Promise<void> {
	await write([{ type, id, fields }]);
}
/** delete = tombstone (AR §5.1); `restore` undoes it with a later HLC */
export const remove = (type: RecordType, id: string) => update(type, id, { deleted: true } as never);
export const restore = (type: RecordType, id: string) => update(type, id, { deleted: false } as never);

/** local UI state (not synced): `lastViewedAt` */
export async function touchViewed(type: RecordType, id: string) {
	const r = cache.get(type)!.get(id);
	if (!r) return;
	const next = { ...r, lastViewedAt: Date.now() };
	await tx([type], "readwrite", (t) => t.put(type, next));
	cache.get(type)!.set(id, next);
}

/* ------------------------------------------------- hooks for sync */

const changeHooks = new Set<(refs: { type: RecordType; id: string }[]) => void>();
/** called after every local write (the sync engine hooks in here for its debounce) */
export function onLocalChange(fn: (refs: { type: RecordType; id: string }[]) => void) {
	changeHooks.add(fn);
	return () => changeHooks.delete(fn);
}

/** after a sync transaction: reloads the touched records from IndexedDB and notifies (this tab and the others) */
export async function afterSync(refs: { type: RecordType; id: string }[]) {
	if (!refs.length) return;
	await reload(refs);
	broadcast(refs, "sync");
}

/** replaces whole records (sync, space migrations) and notifies */
export async function putRaw(rows: StoredRecord[], deletes: { type: RecordType; id: string }[] = []) {
	const types = [...new Set([...rows.map((r) => r.type), ...deletes.map((d) => d.type)])];
	if (!types.length) return;
	await tx(types, "readwrite", async (t) => {
		for (const r of rows) await t.put(r.type, r);
		for (const d of deletes) await t.delete(d.type, d.id);
	});
	for (const r of rows) cache.get(r.type)!.set(r.id, r);
	for (const d of deletes) cache.get(d.type)!.delete(d.id);
	notify(types);
	broadcast([...rows.map((r) => ({ type: r.type, id: r.id })), ...deletes], "sync");
}
