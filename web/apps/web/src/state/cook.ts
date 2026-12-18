/**
 * The cooking session (CookSessionCenter + CookHistory.resume on iOS): which recipes are being cooked (several at
 * once), the step and scale of each, and which one is showing. It lives in the app shell (cook mode covers every
 * screen) and is kept in localStorage, so a session closed halfway (or a reload) can be resumed with
 * «Keep cooking» for a few hours.
 */
import * as React from "react";

/** `checked`: the ingredient lines ticked off (by index), kept with the session until it ends */
export type CookEntry = { recipeId: string; step: number; factor: number; checked?: number[] };
export type CookState = { open: boolean; entries: CookEntry[]; current: number };
type Stored = { entries: CookEntry[]; current: number; closedAt: number };

const KEY = "panko-cook-session";
/** how long a closed session can be resumed (as iOS) */
const RESUME_WINDOW = 6 * 3600_000;

let state: CookState = { open: false, entries: [], current: 0 };
const listeners = new Set<() => void>();

function readStored(): Stored | null {
	try {
		const v = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Stored | null;
		if (!v || !Array.isArray(v.entries) || !v.entries.length || Date.now() - v.closedAt > RESUME_WINDOW) return null;
		return v;
	} catch {
		return null;
	}
}
let stored: Stored | null = typeof window !== "undefined" ? readStored() : null;

function persist() {
	stored = state.entries.length ? { entries: state.entries, current: state.current, closedAt: Date.now() } : null;
	try {
		if (stored) window.localStorage.setItem(KEY, JSON.stringify(stored));
		else window.localStorage.removeItem(KEY);
	} catch {
		/* not remembered */
	}
}

function set(next: Partial<CookState>, save = true) {
	state = { ...state, ...next };
	if (save) persist();
	listeners.forEach((fn) => fn());
}

/** opens cook mode on `recipeId`: switches to it if it is already in the session, else starts a new one with it */
export function startCooking(recipeId: string, factor = 1) {
	const at = state.entries.findIndex((e) => e.recipeId === recipeId);
	if (state.open && at >= 0) return set({ current: at });
	const resume = stored?.entries.findIndex((e) => e.recipeId === recipeId) ?? -1;
	// «Keep cooking»: the remembered session already has it
	if (stored && resume >= 0) return set({ open: true, entries: stored.entries, current: resume });
	set({ open: true, entries: [{ recipeId, step: 0, factor }], current: 0 });
}

/**
 * opens cook mode on several recipes at once (a plan day or week), in order, each from its first step; a recipe
 * listed twice is cooked once. Replaces any session that was open or could be resumed.
 */
export function startCookingMany(list: { recipeId: string; factor?: number }[]) {
	const seen = new Set<string>();
	const entries: CookEntry[] = [];
	for (const e of list) {
		if (seen.has(e.recipeId)) continue;
		seen.add(e.recipeId);
		entries.push({ recipeId: e.recipeId, step: 0, factor: e.factor && e.factor > 0 ? e.factor : 1 });
	}
	if (!entries.length) return;
	set({ open: true, entries, current: 0 });
}

/** reopens the last session closed halfway */
export function resumeCooking() {
	if (!stored) return;
	set({ open: true, entries: stored.entries, current: Math.min(stored.current, stored.entries.length - 1) });
}

/** adds a recipe to the open session (cook several at once) and shows it */
export function addToSession(recipeId: string, factor = 1) {
	const at = state.entries.findIndex((e) => e.recipeId === recipeId);
	if (at >= 0) return set({ current: at });
	set({ entries: [...state.entries, { recipeId, step: 0, factor }], current: state.entries.length });
}

export function removeFromSession(recipeId: string) {
	const entries = state.entries.filter((e) => e.recipeId !== recipeId);
	if (!entries.length) return endSession();
	set({ entries, current: Math.min(state.current, entries.length - 1) });
}

export const showRecipe = (index: number) => set({ current: Math.max(0, Math.min(state.entries.length - 1, index)) });

export function updateEntry(index: number, patch: Partial<CookEntry>) {
	const e = state.entries[index];
	if (!e) return;
	set({ entries: state.entries.map((x, i) => (i === index ? { ...x, ...patch } : x)) });
}

/** closes cook mode keeping the session to resume */
export function closeCooking() {
	set({ open: false });
}

/** finished (or abandoned on purpose): nothing to resume */
export function endSession() {
	state = { open: false, entries: [], current: 0 };
	persist();
	listeners.forEach((fn) => fn());
}

/** forgets a session to resume without opening it */
export const dismissResume = () => {
	if (!state.open) endSession();
};

const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};
export const useCook = () => React.useSyncExternalStore(subscribe, () => state, () => state);
/** the session that can be resumed (closed halfway, within the window) while cook mode is closed */
export const useResume = (): Stored | null => {
	const s = React.useSyncExternalStore(subscribe, () => (state.open ? null : stored), () => null);
	return s && Date.now() - s.closedAt <= RESUME_WINDOW ? s : null;
};
