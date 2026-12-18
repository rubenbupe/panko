/** pure logic for multi-select and the folders/tags dialog (no React, tested) */

/** the ids between `anchor` and `id` (both included) in visible order; empty if either is no longer visible */
export function rangeBetween(order: readonly string[], anchor: string, id: string): string[] {
	const i = order.indexOf(anchor);
	const j = order.indexOf(id);
	if (i < 0 || j < 0) return [];
	return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

export type Mark = "on" | "off" | "mixed";

/** the state of each folder/tag across the recipes: in all ("on") or in some ("mixed"); the rest are "off" */
export function marksOf(lists: readonly (readonly string[])[]): Record<string, Mark> {
	const count = new Map<string, number>();
	for (const ids of lists) for (const id of new Set(ids)) count.set(id, (count.get(id) ?? 0) + 1);
	const out: Record<string, Mark> = {};
	for (const [id, c] of count) out[id] = c === lists.length ? "on" : "mixed";
	return out;
}

/** mixed → checked → unchecked → (mixed if it started that way; otherwise checked) */
export function cycleMark(current: Mark, initial: Mark | undefined): Mark {
	if (current === "mixed") return "on";
	if (current === "on") return "off";
	return initial === "mixed" ? "mixed" : "on";
}

/** what to add to and remove from all: checked is added, unchecked is removed, "mixed" is left untouched */
export function markDelta(marks: Record<string, Mark>, all: readonly string[]): { add: string[]; remove: string[] } {
	return {
		add: all.filter((id) => marks[id] === "on"),
		remove: all.filter((id) => (marks[id] ?? "off") === "off"),
	};
}

/** applies the delta to a recipe's list (keeps order, no duplicates) */
export function applyDelta(ids: readonly string[], delta: { add: readonly string[]; remove: readonly string[] }): string[] {
	const remove = new Set(delta.remove);
	const next = ids.filter((id) => !remove.has(id));
	for (const id of delta.add) if (!next.includes(id)) next.push(id);
	return next;
}
