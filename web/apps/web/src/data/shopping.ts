/** the shopping list: adding recipes (scaled, merged with what is already there) */
import { addLinesToShopping as plan, isSectionLine } from "../core";
import { list, write, type Change } from "./store";
import { upperFirst } from "../i18n";

/** adds the lines (without section titles) scaled by `factor`; returns how many rows changed */
export async function addLinesToShopping(lines: string[], factor: number, recipe: { id: string; title: string } | null): Promise<number> {
	const items = lines.filter((l) => l.trim() && !isSectionLine(l));
	const existing = list("shoppingItem");
	const { added, merged } = plan(items, existing, factor);
	const changes: Change[] = [
		...added.map((d) => ({ type: "shoppingItem" as const, fields: { name: upperFirst(d.name), quantity: d.quantity, unit: d.unit, category: d.category, isChecked: false, recipeId: recipe?.id ?? null, recipeTitle: recipe?.title ?? null } })),
		...merged.map((u) => ({ type: "shoppingItem" as const, id: u.id, fields: { quantity: u.quantity } })),
	];
	await write(changes);
	return changes.length;
}
