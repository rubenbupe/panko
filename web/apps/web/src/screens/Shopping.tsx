import * as React from "react";
import {
	IconBasket,
	IconBottle,
	IconBread,
	IconCarrot,
	IconCopy,
	IconDots,
	IconEraser,
	IconSquareOff,
	IconGlassFull,
	IconMeat,
	IconMilk,
	IconPepper,
	IconPencil,
	IconPlus,
	IconShare,
	IconShoppingCart,
	IconSnowflake,
	IconTrash,
} from "@tabler/icons-react";
import {
	Button,
	Checkbox,
	ActionContextMenu,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupInput,
	Page,
	Section,
	Stack,
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
	toast,
	type MenuActionList,
} from "@panko/ui/react";
import { CATEGORIES, sameShoppingRecipe, shoppingDraft, shoppingItemRecipes, shoppingLine, type ShoppingCategoryId, type ShoppingRecipeRef } from "../core";
import { create, get, remove, restore, update, useRecords, write, type Rec } from "../data/store";
import { usePresence } from "../motion";
import { useSettings } from "../state/settings";
import { ScreenBar } from "../parts/ScreenBar";
import { t } from "../i18n";
import { shareText } from "../parts/RecipeActions";

type ShoppingItem = Rec<"shoppingItem">;
const known = new Set<string>(CATEGORIES.map((c) => c.id));
const categoryOf = (i: ShoppingItem) => (known.has(i.category) ? i.category : "other");
/** the aisle in the app's language (@panko/core's titles are in Spanish) */
const categoryTitle = (id: ShoppingCategoryId) => t(`plan.shopping.category.${id}`);
/** each aisle's icon, so the eye finds the aisle before reading its name */
const CATEGORY_ICONS: Record<string, React.ReactNode> = {
	produce: <IconCarrot />,
	meat: <IconMeat />,
	dairy: <IconMilk />,
	bakery: <IconBread />,
	pantry: <IconBottle />,
	spices: <IconPepper />,
	frozen: <IconSnowflake />,
	drinks: <IconGlassFull />,
	other: <IconBasket />,
};

/** a group's title: its icon, its name and how many are left in it */
function GroupTitle({ icon, title, count }: { icon?: React.ReactNode; title: string; count: number }) {
	return (
		<span className="flex items-center gap-2">
			{icon && <span className="text-accent-ink [&_svg]:size-5">{icon}</span>}
			{title}
			<span className="font-sans text-sm font-semibold text-muted tabular-nums">{count}</span>
		</span>
	);
}

/** like @panko/core's shoppingText, with translated aisle titles: what's pending, grouped by aisle */
function shoppingText(items: ShoppingItem[]): string {
	return CATEGORIES.map((c) => {
		const lines = items.filter((i) => !i.isChecked && categoryOf(i) === c.id).map((i) => shoppingLine(i.name, i.quantity, i.unit));
		return lines.length ? [categoryTitle(c.id), ...lines].join("\n") : null;
	})
		.filter((s): s is string => s !== null)
		.join("\n\n");
}

export function Shopping() {
	const [settings] = useSettings();
	const items = useRecords("shoppingItem");
	const [draft, setDraft] = React.useState("");
	const [hidden, setHidden] = React.useState<Set<string>>(new Set());
	const [showHidden, setShowHidden] = React.useState(false);

	const sorted = React.useMemo(() => [...items].sort((a, b) => a.createdAt - b.createdAt), [items]);
	const hideMode = settings.hideChecked;
	// «Hide bought items» (Settings): never → they move to «Bought»; immediately; or after a few seconds (unchecking before then keeps it)
	const inMain = (i: ShoppingItem) => !i.isChecked || (hideMode === "delayed" && !hidden.has(i.id));
	const pending = sorted.filter((i) => !i.isChecked);
	const bought = sorted.filter((i) => i.isChecked);
	const boughtShown = hideMode === "never" || showHidden ? bought.filter((i) => !inMain(i)) : [];

	const toggle = (i: ShoppingItem) => {
		void update("shoppingItem", i.id, { isChecked: !i.isChecked });
		if (!i.isChecked && hideMode === "delayed")
			window.setTimeout(() => setHidden((h) => new Set(h).add(i.id)), 3000);
		if (i.isChecked) setHidden((h) => {
			const n = new Set(h);
			n.delete(i.id);
			return n;
		});
	};
	const add = async (e: React.FormEvent) => {
		e.preventDefault();
		const d = shoppingDraft(draft.trim());
		if (!d) return;
		await create("shoppingItem", { name: d.name.slice(0, 300), quantity: d.quantity, unit: d.unit, category: d.category, isChecked: false, recipeId: null, recipeTitle: null, recipes: [] });
		setDraft("");
	};
	const clearBought = async () => {
		const ids = bought.map((i) => i.id);
		if (!ids.length) return;
		await write(ids.map((id) => ({ type: "shoppingItem" as const, id, fields: { deleted: true } })));
		toast(t("plan.shopping.boughtRemoved", { count: ids.length }), {
			action: { label: t("common.undo"), onClick: () => void write(ids.map((id) => ({ type: "shoppingItem" as const, id, fields: { deleted: false } }))) },
		});
	};
	/** every bought item back to the list (Undo ticks them again) */
	const uncheckAll = async () => {
		const ids = bought.map((i) => i.id);
		if (!ids.length) return;
		await write(ids.map((id) => ({ type: "shoppingItem" as const, id, fields: { isChecked: false } })));
		setHidden(new Set());
		toast(t("plan.shopping.uncheckedAll", { count: ids.length }), {
			action: { label: t("common.undo"), onClick: () => void write(ids.map((id) => ({ type: "shoppingItem" as const, id, fields: { isChecked: true } }))) },
		});
	};
	const clearAll = async () => {
		const ids = sorted.map((i) => i.id);
		await write(ids.map((id) => ({ type: "shoppingItem" as const, id, fields: { deleted: true } })));
		toast(t("plan.shopping.cleared"), { action: { label: t("common.undo"), onClick: () => void write(ids.map((id) => ({ type: "shoppingItem" as const, id, fields: { deleted: false } }))) } });
	};
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(shoppingText(sorted));
			toast(t("plan.shopping.copied"));
		} catch {
			toast(t("common.copyFailed"));
		}
	};

	const visible = sorted.filter(inMain);
	const manual = t("plan.shopping.manual");
	// by recipe: an item for several recipes is under each of them; the ones added by hand last
	const recipeGroups = React.useMemo(() => {
		const refs: ShoppingRecipeRef[] = [];
		for (const i of sorted) for (const r of shoppingItemRecipes(i)) if (!refs.some((x) => sameShoppingRecipe(x, r))) refs.push(r);
		return refs.map((r) => ({ id: r.id ?? `title:${r.title}`, title: r.title, ref: r as ShoppingRecipeRef | null })).concat([{ id: "manual", title: manual, ref: null }]);
	}, [sorted, manual]);

	return (
		<>
			<ScreenBar>{t("plan.shopping.title")}</ScreenBar>
			<Page>
				<Stack gap="section" className="mx-auto w-full max-w-3xl">
					{/* the list and whole-list actions: add and, in the «⋯», copy or clear */}
					<Stack direction="row" align="center" gap="item">
						<form onSubmit={(e) => void add(e)} className="flex-1">
							<InputGroup round>
								<InputGroupAddon>
									<IconPlus />
								</InputGroupAddon>
								<InputGroupInput
									aria-label={t("plan.shopping.addLabel")}
									placeholder={t("plan.shopping.addPlaceholder")}
									value={draft}
									onChange={(e) => setDraft(e.target.value)}
									data-testid="shopping-add"
								/>
								<InputGroupAddon align="inline-end">
									<InputGroupButton type="submit" variant="outline" size="sm" disabled={!draft.trim()}>
										{t("common.add")}
									</InputGroupButton>
								</InputGroupAddon>
							</InputGroup>
						</form>
						<DropdownMenu>
							<Tooltip>
								<TooltipTrigger asChild>
									<DropdownMenuTrigger asChild>
										<Button variant="outline" size="icon" aria-label={t("common.more")} disabled={sorted.length === 0}>
											<IconDots />
										</Button>
									</DropdownMenuTrigger>
								</TooltipTrigger>
								<TooltipContent>{t("common.more")}</TooltipContent>
							</Tooltip>
							<DropdownMenuContent align="end">
								<DropdownMenuItem onSelect={() => void shareText(t("plan.shopping.title"), shoppingText(sorted), undefined, t("plan.shopping.copied"))} disabled={pending.length === 0}>
									<IconShare />
									{t("common.share")}
								</DropdownMenuItem>
								<DropdownMenuItem onSelect={() => void copy()} disabled={pending.length === 0}>
									<IconCopy />
									{t("plan.shopping.copyList")}
								</DropdownMenuItem>
								<DropdownMenuItem onSelect={() => void uncheckAll()} disabled={bought.length === 0}>
									<IconSquareOff />
									{t("plan.shopping.uncheckAll")}
								</DropdownMenuItem>
								{boughtShown.length === 0 && (
									<DropdownMenuItem onSelect={() => void clearBought()} disabled={bought.length === 0}>
										<IconEraser />
										{t("plan.shopping.clearBought")}
									</DropdownMenuItem>
								)}
								<DropdownMenuSeparator />
								<DropdownMenuItem variant="destructive" onSelect={() => void clearAll()}>
									<IconTrash />
									{t("plan.shopping.clearAll")}
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</Stack>

					{sorted.length === 0 ? (
						<Empty>
							<EmptyHeader>
								<EmptyMedia variant="icon">
									<IconShoppingCart />
								</EmptyMedia>
								<EmptyTitle>{t("plan.shopping.emptyTitle")}</EmptyTitle>
								<EmptyDescription>{t("plan.shopping.emptyBody")}</EmptyDescription>
							</EmptyHeader>
						</Empty>
					) : (
						<>
							<Tabs defaultValue="aisle">
								<Stack>
									<Stack direction="row" align="center" justify="between" gap="item" wrap>
							<p className="flex items-center gap-2 text-sm text-muted">
								{pending.length ? t("plan.shopping.pending", { count: pending.length }) : t("plan.shopping.allBought")}
								{bought.length > 0 && ` · ${t("plan.shopping.boughtCount", { count: bought.length })}`}
								{hideMode !== "never" && bought.length > 0 && (
									<Button variant="link" size="sm" onClick={() => setShowHidden(!showHidden)}>
										{showHidden ? t("plan.shopping.hideBought") : t("plan.shopping.showBought")}
									</Button>
								)}
							</p>
									<TabsList variant="segmented">
										<TabsTrigger value="aisle">{t("plan.shopping.byAisle")}</TabsTrigger>
										<TabsTrigger value="recipe">{t("plan.shopping.byRecipe")}</TabsTrigger>
									</TabsList>
									</Stack>
									<TabsContent value="aisle">
										<ShoppingGroups
											onToggle={toggle}
											groups={CATEGORIES.map((c) => ({ id: c.id, icon: CATEGORY_ICONS[c.id], title: categoryTitle(c.id), items: visible.filter((i) => categoryOf(i) === c.id) }))}
										/>
									</TabsContent>
									<TabsContent value="recipe">
										<ShoppingGroups
											onToggle={toggle}
											showSource={false}
											groups={recipeGroups.map((g) => ({
												id: g.id,
												title: g.title,
												items: visible.filter((i) => {
													const refs = shoppingItemRecipes(i);
													return g.ref ? refs.some((r) => sameShoppingRecipe(r, g.ref!)) : refs.length === 0;
												}),
											}))}
										/>
									</TabsContent>
								</Stack>
							</Tabs>
							{boughtShown.length > 0 && (
								<Section
									divided
									title={<GroupTitle title={t("plan.shopping.bought")} count={boughtShown.length} />}
									actions={
										<Button variant="ghost" onClick={() => void clearBought()}>
											<IconEraser />
											{t("plan.shopping.clearBought")}
										</Button>
									}
								>
									<ShoppingList items={boughtShown} onToggle={toggle} />
								</Section>
							)}
						</>
					)}
				</Stack>
			</Page>
		</>
	);
}

type Group = { id: string; icon?: React.ReactNode; title: string; items: ShoppingItem[] };

/** the list's groups (aisles or recipes); one that empties closes up like its last row instead of vanishing */
function ShoppingGroups({ groups, onToggle, showSource = true }: { groups: Group[]; onToggle: (i: ShoppingItem) => void; showSource?: boolean }) {
	const shown = usePresence(
		groups.filter((g) => g.items.length > 0),
		(g) => g.id,
	);
	return (
		<Stack gap="section">
			{shown.map(({ item: g, state }) => (
				<div key={g.id} className="row-presence" data-state={state}>
					<div>
						<Section title={<GroupTitle icon={g.icon} title={g.title} count={g.items.filter((i) => !i.isChecked).length} />}>
							<ShoppingList items={g.items} onToggle={onToggle} showSource={showSource} leaving={state === "leave"} />
						</Section>
					</div>
				</div>
			))}
		</Stack>
	);
}

function ShoppingList({ items, onToggle, showSource = true, leaving = false }: { items: ShoppingItem[]; onToggle: (i: ShoppingItem) => void; showSource?: boolean; leaving?: boolean }) {
	// a row that leaves (bought and hidden, moved to «Bought», removed) is struck through, holds a moment and
	// closes up; a new one opens in
	const rows = usePresence(items, (i) => i.id);
	// the row being edited in place (its line: «2 kg potatoes»)
	const [editing, setEditing] = React.useState<string | null>(null);
	return (
		<ul className="grid">
			{rows.map(({ item, state: own }) => {
				const state = leaving ? "leave" : own;
				// a leaving row shows what it is now (just checked), not the copy it had while it was in the list
				const i = state === "leave" ? (get("shoppingItem", item.id) ?? item) : item;
				return (
					<ActionContextMenu key={i.id} actions={() => itemActions(i, () => setEditing(i.id))} disabled={state === "leave" || editing === i.id}>
						<li className="row-presence group/item border-b border-line-soft last:border-b-0" data-state={state} aria-hidden={state === "leave" || undefined}>
							<div className="flex items-center gap-2">
								{editing === i.id && state !== "leave" ? (
									<ItemEditor item={i} onDone={() => setEditing(null)} />
								) : (
								<>
								{/* the check is its own target (a little wider than the box, the row's full height) */}
								<label className="flex shrink-0 cursor-pointer items-center self-stretch pr-item">
									<Checkbox
										checked={i.isChecked}
										onCheckedChange={() => state !== "leave" && onToggle(i)}
										tabIndex={state === "leave" ? -1 : undefined}
										aria-label={t("plan.shopping.markBought", { name: i.name })}
									/>
								</label>
								{/* the rest of the row edits the item (like the apps): checking it off is only the box's */}
								<button
									type="button"
									className="flex min-w-0 flex-1 cursor-pointer items-center gap-group py-2 text-left"
									aria-label={t("plan.shopping.editItem", { name: i.name })}
									tabIndex={state === "leave" ? -1 : undefined}
									onClick={() => state !== "leave" && setEditing(i.id)}
								>
									<span className="grid min-w-0 flex-1">
										<span className={cn("strike justify-self-start max-w-full truncate font-medium", i.isChecked ? "text-muted" : "text-navy")} data-on={i.isChecked ? "" : undefined}>
											{i.name}
										</span>
										<RecipeNames item={i} all={showSource} />
									</span>
									{i.quantity !== null && (
										<span className="text-sm whitespace-nowrap text-body tabular-nums">{shoppingLine("", i.quantity, i.unit).trim()}</span>
									)}
								</button>
								</>
								)}
							</div>
						</li>
					</ActionContextMenu>
				);
			})}
		</ul>
	);
}

/** the recipes an item is for, under its name (AR §4.2); listed under one of its recipes (`all` false), only when it has several */
function RecipeNames({ item, all }: { item: ShoppingItem; all: boolean }) {
	const titles = shoppingItemRecipes(item).map((r) => r.title);
	if (!titles.length || (!all && titles.length < 2)) return null;
	// one comma-separated list, up to two lines: a long first title doesn't hide the others
	return <span className="line-clamp-2 text-xs text-muted">{t("plan.shopping.from", { recipe: titles.join(", ") })}</span>;
}

/** what an item offers, in its «⋯» and its context menu (right click, long press): its aisle and remove */
function itemActions(item: ShoppingItem, onEdit: () => void): MenuActionList {
	return [
		{ type: "label", label: item.name },
		{ label: t("common.edit"), icon: <IconPencil />, onSelect: onEdit },
		{
			type: "sub",
			label: t("plan.shopping.aisle"),
			actions: [
				{
					type: "radio",
					value: categoryOf(item),
					onValueChange: (v) => void update("shoppingItem", item.id, { category: v as ShoppingCategoryId }),
					options: CATEGORIES.map((c) => ({ value: c.id, label: categoryTitle(c.id) })),
				},
			],
		},
		{ type: "separator" },
		{
			label: t("common.remove"),
			icon: <IconTrash />,
			variant: "destructive",
			onSelect: async () => {
				await remove("shoppingItem", item.id);
				toast(t("plan.shopping.itemRemoved", { name: item.name }), { action: { label: t("common.undo"), onClick: () => void restore("shoppingItem", item.id) } });
			},
		},
	];
}

/** an item edited in place: its whole line («2 kg potatoes»), read again like a new one; Enter or leaving saves, Esc cancels */
function ItemEditor({ item, onDone }: { item: ShoppingItem; onDone: () => void }) {
	const [text, setText] = React.useState(() => shoppingLine(item.name, item.quantity, item.unit).trim());
	const done = React.useRef(false);
	const save = () => {
		if (done.current) return;
		done.current = true;
		const d = shoppingDraft(text.trim());
		if (d && (d.name !== item.name || d.quantity !== item.quantity || d.unit !== item.unit))
			void update("shoppingItem", item.id, { name: d.name.slice(0, 300), quantity: d.quantity, unit: d.unit });
		onDone();
	};
	return (
		<form
			className="flex min-w-0 flex-1 items-center gap-2 py-1.5"
			onSubmit={(e) => {
				e.preventDefault();
				save();
			}}
		>
			<InputGroup size="sm" className="flex-1">
				<InputGroupInput
					autoFocus
					aria-label={t("plan.shopping.editItem", { name: item.name })}
					value={text}
					onChange={(e) => setText(e.target.value)}
					onBlur={save}
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							e.preventDefault();
							done.current = true;
							onDone();
						}
					}}
				/>
			</InputGroup>
		</form>
	);
}
