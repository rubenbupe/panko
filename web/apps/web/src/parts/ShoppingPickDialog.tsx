import * as React from "react";
import {
	Button,
	Checkbox,
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Section,
	Stack,
	toast,
} from "@panko/ui/react";
import { addLinesToShopping as planShopping, isSectionLine, shoppingLine } from "../core";
import { ingredientLines, type Recipe } from "../data/recipes";
import { addLinesToShopping } from "../data/shopping";
import { go } from "../router";
import { t, upperFirst } from "../i18n";

/** one recipe to send to the shopping list, scaled by `factor` (its plan entry's servings over the recipe's) */
export type ShoppingPick = { key: string; recipe: Recipe; factor: number; detail?: string };

type Line = { id: string; text: string; label: string };

/** a line as it will read in the list: «200 g Flour» (scaled; ranges buy the maximum, like the list itself) */
function preview(line: string, factor: number): string {
	const item = planShopping([line], [], factor).added[0];
	if (!item) return line;
	return shoppingLine(upperFirst(item.name), item.quantity, item.unit);
}

/**
 * Before recipes go to the shopping list: every ingredient they would add, grouped by recipe and scaled, all ticked;
 * untick what you already have. Adding goes through the list's own merge (same name and unit add up).
 */
export function ShoppingPickDialog({ picks, onClose }: { picks: ShoppingPick[] | null; onClose: () => void }) {
	const groups = React.useMemo(
		() =>
			(picks ?? []).map((p) => ({
				...p,
				lines: ingredientLines(p.recipe)
					.filter((l) => l.trim() && !isSectionLine(l))
					.map((text, i): Line => ({ id: `${p.key}:${i}`, text, label: preview(text, p.factor) })),
			})),
		[picks],
	);
	const all = React.useMemo(() => groups.flatMap((g) => g.lines.map((l) => l.id)), [groups]);
	const [checked, setChecked] = React.useState<Set<string>>(() => new Set());
	const [busy, setBusy] = React.useState(false);
	// everything ticked each time it opens
	React.useEffect(() => {
		if (picks) setChecked(new Set(all));
	}, [picks, all]);

	const toggle = (id: string, on: boolean) =>
		setChecked((prev) => {
			const next = new Set(prev);
			if (on) next.add(id);
			else next.delete(id);
			return next;
		});

	const confirm = async () => {
		setBusy(true);
		let n = 0;
		try {
			for (const g of groups) {
				const lines = g.lines.filter((l) => checked.has(l.id)).map((l) => l.text);
				if (lines.length) n += await addLinesToShopping(lines, g.factor, g.recipe);
			}
		} finally {
			setBusy(false);
		}
		onClose();
		toast(n ? t("plan.ingredientsAdded", { count: n }) : t("plan.nothingToAdd"), {
			action: n ? { label: t("recipe.viewList"), onClick: () => go("shopping") } : undefined,
		});
	};

	const allOn = all.length > 0 && checked.size === all.length;
	return (
		<Dialog open={!!picks} onOpenChange={(open) => !open && onClose()}>
			<DialogContent closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{t("plan.toShopping.title")}</DialogTitle>
					<DialogDescription>{all.length ? t("plan.toShopping.description") : t("plan.toShopping.empty")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<Stack gap="section">
						{groups
							.filter((g) => g.lines.length > 0)
							.map((g) => (
								<Section key={g.key} title={g.recipe.title || t("common.untitled")} description={g.detail}>
									<ul className="grid">
										{g.lines.map((l) => (
											<li key={l.id} className="border-b border-line-soft last:border-b-0">
												<label className="flex cursor-pointer items-center gap-group py-2 text-sm">
													<Checkbox checked={checked.has(l.id)} onCheckedChange={(on) => toggle(l.id, on === true)} />
													<span className={checked.has(l.id) ? "text-navy" : "text-muted line-through"}>{l.label}</span>
												</label>
											</li>
										))}
									</ul>
								</Section>
							))}
					</Stack>
				</DialogBody>
				<DialogFooter>
					{all.length > 0 && (
						<Button variant="ghost" onClick={() => setChecked(allOn ? new Set() : new Set(all))}>
							{allOn ? t("plan.toShopping.none") : t("plan.toShopping.all")}
						</Button>
					)}
					<Button variant="outline" onClick={onClose}>
						{t("common.cancel")}
					</Button>
					<Button onClick={() => void confirm()} disabled={busy || checked.size === 0}>
						{t("plan.toShopping.confirm", { count: checked.size })}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
