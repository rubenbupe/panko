import * as React from "react";

/**
 * What the ⌘K search remembers on this device: the last searches that led somewhere and the recipes opened
 * lately. Kept in localStorage (it can be missing or full: then nothing is remembered).
 */
const SEARCHES_KEY = "panko-recent-searches";
const OPENED_KEY = "panko-recent-recipes";
const MAX_SEARCHES = 5;
const MAX_OPENED = 12;

const listeners = new Set<() => void>();
const cache = new Map<string, string[]>();

function read(key: string): string[] {
	const hit = cache.get(key);
	if (hit) return hit;
	let list: string[] = [];
	try {
		const raw = JSON.parse(window.localStorage.getItem(key) ?? "[]");
		if (Array.isArray(raw)) list = raw.filter((x): x is string => typeof x === "string");
	} catch {
		/* nothing remembered */
	}
	cache.set(key, list);
	return list;
}

function write(key: string, list: string[]) {
	cache.set(key, list);
	try {
		window.localStorage.setItem(key, JSON.stringify(list));
	} catch {
		/* kept for this session only */
	}
	for (const l of listeners) l();
}

/** most recent first, without repeats (searches compared ignoring case) */
function pushFront(key: string, value: string, max: number, same: (a: string, b: string) => boolean) {
	write(key, [value, ...read(key).filter((x) => !same(x, value))].slice(0, max));
}

export function rememberSearch(query: string) {
	const q = query.trim();
	if (q) pushFront(SEARCHES_KEY, q, MAX_SEARCHES, (a, b) => a.toLowerCase() === b.toLowerCase());
}

export function clearSearches() {
	write(SEARCHES_KEY, []);
}

export function rememberOpened(recipeId: string) {
	if (read(OPENED_KEY)[0] !== recipeId) pushFront(OPENED_KEY, recipeId, MAX_OPENED, (a, b) => a === b);
}

function subscribe(l: () => void) {
	listeners.add(l);
	return () => listeners.delete(l);
}

export const useRecentSearches = () => React.useSyncExternalStore(subscribe, () => read(SEARCHES_KEY));
/** ids of the recipes opened lately, most recent first (some may be gone since) */
export const useRecentlyOpened = () => React.useSyncExternalStore(subscribe, () => read(OPENED_KEY));
