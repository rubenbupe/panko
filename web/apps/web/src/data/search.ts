/**
 * The recipe search shared by the ⌘K palette (shell/SearchDialog.tsx) and the search page (screens/Search.tsx):
 * how recipes are indexed and ranked, and what a search can be limited to (a folder, a tag or the unsorted ones).
 */
import { fold } from "../core";
import { compareText } from "../i18n";
import { ingredientLines, type Recipe } from "./recipes";
import type { Collection, Tag } from "./library";

/** a recipe's searchable text, folded once */
export type Indexed = { recipe: Recipe; title: string; summary: string; lines: string[]; folded: string[] };

export function indexRecipes(recipes: readonly Recipe[]): Indexed[] {
	return recipes.map((r) => {
		const lines = ingredientLines(r);
		return { recipe: r, title: fold(r.title ?? ""), summary: fold(r.summary ?? ""), lines, folded: lines.map(fold) };
	});
}

/**
 * how well a recipe matches the folded query `q`: its title first (starting with it, then a word starting with it,
 * then anywhere), then an ingredient (that line is shown on the card), then its summary; null when it doesn't
 */
export function match(x: Indexed, q: string): { rank: number; ingredient?: string } | null {
	if (x.title.startsWith(q)) return { rank: 0 };
	if (x.title.includes(` ${q}`)) return { rank: 1 };
	if (x.title.includes(q)) return { rank: 2 };
	const i = x.folded.findIndex((l) => l.includes(q));
	if (i >= 0) return { rank: 3, ingredient: x.lines[i] };
	if (x.summary.includes(q)) return { rank: 4 };
	return null;
}

export type Match = { recipe: Recipe; rank: number; ingredient?: string };

/** every recipe of the index that matches the folded query, best first (then by title) */
export function searchIndex(index: readonly Indexed[], q: string): Match[] {
	if (!q) return [];
	const out: Match[] = [];
	for (const x of index) {
		const m = match(x, q);
		if (m) out.push({ recipe: x.recipe, ...m });
	}
	return out.sort((a, b) => a.rank - b.rank || compareText(a.recipe.title, b.recipe.title));
}

/** what a search is limited to: a folder, a tag, or the recipes in no folder */
export type ScopeRef = { kind: "folder"; id: string } | { kind: "tag"; id: string } | { kind: "unsorted" };

/** a scope that exists: its name, the list it comes from and which recipes are in it */
export type SearchScope = { ref: ScopeRef; key: string; label: string; path: string; test: (r: Recipe) => boolean };

export function resolveScope(ref: ScopeRef | null, folders: readonly Collection[], tags: readonly Tag[], unsortedLabel: string): SearchScope | null {
	if (!ref) return null;
	if (ref.kind === "unsorted") {
		const known = new Set(folders.map((f) => f.id));
		return { ref, key: "unsorted", label: unsortedLabel, path: "recipes/unsorted", test: (r) => !r.collectionIds.some((id) => known.has(id)) };
	}
	if (ref.kind === "folder") {
		const f = folders.find((x) => x.id === ref.id);
		return f ? { ref, key: `f:${f.id}`, label: f.name, path: `recipes/${f.id}`, test: (r) => r.collectionIds.includes(f.id) } : null;
	}
	const tag = tags.find((x) => x.id === ref.id);
	return tag ? { ref, key: `t:${tag.id}`, label: tag.name, path: `tag/${tag.id}`, test: (r) => r.tagIds.includes(tag.id) } : null;
}

/** the scope of a library route: #/recipes/<folder>, #/recipes/unsorted, #/tag/<id> (none for the rest) */
export function scopeOfRoute(route: { name: string; param?: string }): ScopeRef | null {
	if (route.name === "tag" && route.param) return { kind: "tag", id: route.param };
	if (route.name !== "recipes" || !route.param) return null;
	return route.param === "unsorted" ? { kind: "unsorted" } : { kind: "folder", id: route.param };
}

/** the scope in the search page's address: ?folder=<id>, ?tag=<id> or ?unsorted=1 */
export function scopeOfQuery(query: URLSearchParams | undefined): ScopeRef | null {
	const folder = query?.get("folder");
	if (folder) return { kind: "folder", id: folder };
	const tag = query?.get("tag");
	if (tag) return { kind: "tag", id: tag };
	if (query?.get("unsorted") === "1") return { kind: "unsorted" };
	return null;
}

/** the search page's address (#/search?q=…&folder=…) for a text and a scope */
export function searchPath(text: string, scope: ScopeRef | null): string {
	const params = new URLSearchParams();
	const q = text.trim();
	if (q) params.set("q", q);
	if (scope?.kind === "folder") params.set("folder", scope.id);
	else if (scope?.kind === "tag") params.set("tag", scope.id);
	else if (scope?.kind === "unsorted") params.set("unsorted", "1");
	const s = params.toString();
	return s ? `search?${s}` : "search";
}
