import * as React from "react";
import { measureDish } from "./parts/dishBounds";

/**
 * Motion helpers shared by the screens: the recipe photo's shared-element name (card → page and back),
 * the reduced-motion preference, staggered entrances and list presence (rows animating in and out).
 * Every effect here is decorative: with `prefers-reduced-motion: reduce` they collapse to instant changes.
 */

export const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* ------------------------------------------------------------ shared photo */

/**
 * The recipe whose photo morphs between its card and its page during a route's view transition. Only the
 * card that was clicked carries the name (a recipe can show twice in the library: «Recent» and «All"), so a
 * view-transition-name is never duplicated (that would cancel the transition).
 */
let hero: { id: string; slot: string } | null = null;

export const heroName = (id: string) => `recipe-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

/**
 * remembers the clicked card and names its photo right away, so the old snapshot already has it. A card showing a cut-out
 * dish shares only the dish (the recipe page shows the same dish on the card's design, parts/DetailCutoutCover.tsx).
 */
export function markHero(id: string, slot: string, el: Element | null) {
	hero = { id, slot };
	const dish = el?.querySelector<HTMLImageElement>("img[data-hero-dish]");
	if (dish) measureDish(dish);
	const photo = dish ?? el?.querySelector<HTMLElement>("[data-hero]");
	if (photo) photo.style.viewTransitionName = heroName(id);
}

/** the style for a photo that may be the shared one: the card in `slot`, or the recipe's page (slot "page") */
export function heroStyle(id: string, slot: string): React.CSSProperties | undefined {
	if (!hero || hero.id !== id || (slot !== "page" && hero.slot !== slot)) return undefined;
	return { viewTransitionName: heroName(id) };
}

/** forgets the shared photo when the app goes somewhere that isn't the library or that recipe's page */
export function keepHeroFor(route: { name: string; param?: string }) {
	if (!hero) return;
	const library = route.name === "recipes" || route.name === "tag";
	if (!library && !(route.name === "recipe" && route.param === hero.id)) hero = null;
}

/* ---------------------------------------------------------------- entrance */

/**
 * the n-th item of a grid fading up when it first shows, a little after the one before it (capped, so long
 * lists don't wait). Nothing when coming back to a screen (it was already seen) or when it is the shared photo.
 */
export function riseIn(i: number, skip = false, step = 35, cap = 10): { className?: string; style?: React.CSSProperties } {
	if (skip || (typeof document !== "undefined" && document.documentElement.dataset.nav === "back")) return {};
	return { className: "rise-in", style: { animationDelay: `${Math.min(i, cap) * step}ms` } };
}

/* ---------------------------------------------------------------- presence */

export type Presence<T> = { item: T; state: "enter" | "idle" | "leave" };

/**
 * A list that remembers what just left it: rows removed from `items` stay (in place, `state: "leave"`) for
 * `leaveMs` so they can animate out, and rows added after the first render come with `state: "enter"` for
 * `enterMs`. Render is idempotent (StrictMode renders twice): what was shown is only recorded on commit.
 */
export function usePresence<T>(items: T[], key: (t: T) => string, leaveMs = 520, enterMs = 450): Presence<T>[] {
	const shown = React.useRef<Presence<T>[] | null>(null);
	const leaving = React.useRef(new Map<string, { item: T; until: number }>());
	const entering = React.useRef(new Map<string, number>());
	const [, force] = React.useReducer((n: number) => n + 1, 0);

	const now = Date.now();
	const prev = shown.current;
	const ids = new Set(items.map(key));
	const reduce = reducedMotion();
	if (prev && !reduce) {
		const before = new Set(prev.filter((p) => p.state !== "leave").map((p) => key(p.item)));
		for (const p of prev) {
			const k = key(p.item);
			if (!ids.has(k) && p.state !== "leave" && !leaving.current.has(k)) leaving.current.set(k, { item: p.item, until: now + leaveMs });
		}
		for (const k of ids) if (!before.has(k) && !entering.current.has(k)) entering.current.set(k, now + enterMs);
	}
	for (const [k, l] of leaving.current) if (ids.has(k) || l.until <= now) leaving.current.delete(k);
	for (const [k, until] of entering.current) if (!ids.has(k) || until <= now) entering.current.delete(k);

	const out: Presence<T>[] = items.map((item) => ({ item, state: entering.current.has(key(item)) ? "enter" : "idle" }));
	// each leaving row goes back after the row it followed before, so it collapses where it was
	if (prev)
		prev.forEach((p, at) => {
			const l = leaving.current.get(key(p.item));
			if (!l) return;
			let pos = 0;
			for (let j = at - 1; j >= 0; j--) {
				const idx = out.findIndex((o) => key(o.item) === key(prev[j]!.item));
				if (idx >= 0) {
					pos = idx + 1;
					break;
				}
			}
			out.splice(pos, 0, { item: l.item, state: "leave" });
		});

	React.useLayoutEffect(() => {
		shown.current = out;
	});
	const timers = [...leaving.current.values()].map((l) => l.until).concat([...entering.current.values()]);
	const next = timers.length ? Math.min(...timers) : null;
	React.useEffect(() => {
		if (next === null) return;
		const id = window.setTimeout(force, Math.max(0, next - Date.now()) + 16);
		return () => window.clearTimeout(id);
	}, [next]);
	return out;
}
