/** the shopping list: adding recipes (scaled, merged with what is already there) */
import { addLinesToShopping as plan, isSectionLine, shoppingRecipeFields, type ShoppingRecipeRef } from "../core";
import { list, write, type Change } from "./store";
import { upperFirst } from "../i18n";

/**
 * adds the lines (without section titles) scaled by `factor`, attributed to `recipe` (null = added by hand); a line
 * that matches an unchecked item sums into it and adds the recipe to that item's recipes (AR §4.2). Returns how many
 * rows changed.
 */
export async function addLinesToShopping(lines: string[], factor: number, recipe: { id: string | null; title: string } | null): Promise<number> {
	const items = lines.filter((l) => l.trim() && !isSectionLine(l));
	const existing = list("shoppingItem");
	const ref: ShoppingRecipeRef | null = recipe && recipe.title.trim() ? { id: recipe.id, title: recipe.title.trim() } : null;
	const { added, merged } = plan(items, existing, factor, ref);
	const changes: Change[] = [
		...added.map((d) => ({ type: "shoppingItem" as const, fields: { name: upperFirst(d.name), quantity: d.quantity, unit: d.unit, category: d.category, isChecked: false, ...shoppingRecipeFields(d.recipes) } })),
		...merged.map((u) => ({
			type: "shoppingItem" as const,
			id: u.id,
			fields: { ...(u.quantityChanged ? { quantity: u.quantity } : {}), ...(u.recipesChanged ? shoppingRecipeFields(u.recipes) : {}) },
		})),
	];
	await write(changes);
	return changes.length;
}
