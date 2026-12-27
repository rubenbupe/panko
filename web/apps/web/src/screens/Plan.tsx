import * as React from "react";
import {
	IconArrowDown,
	IconArrowUp,
	IconArrowsMove,
	IconBook2,
	IconChevronDown,
	IconCalendarMonth,
	IconChefHat,
	IconDotsVertical,
	IconEraser,
	IconReplace,
	IconSparkles,
	IconChevronLeft,
	IconChevronRight,
	IconDice5,
	IconExternalLink,
	IconNote,
	IconPlus,
	IconShoppingCartPlus,
	IconTrash,
} from "@tabler/icons-react";
import {
	ActionContextMenu,
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	Badge,
	Button,
	ButtonGroup,
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Field,
	Item,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemTitle,
	Page,
	Section,
	Stack,
	Textarea,
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
	Popover,
	PopoverContent,
	PopoverTrigger,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
	toast,
	type MenuActionList,
} from "@panko/ui/react";
import { generateWeek, emptyPlanDays, planPool, type Meal, type PlanPoolFilter } from "../core";
import { remove as removeRecord, restore, useRecords, write, type Change, type Rec } from "../data/store";
import { addNoteToPlan, addRecipeToPlan, dayKey, dayPhrase, dayTitle, today, weekDays, type Day } from "../data/plan";
import { useCollections, useTags } from "../data/library";
import { startCookingMany } from "../state/cook";
import { coverHash, servingsOf, type Recipe } from "../data/recipes";
import { href } from "../router";
import { ScreenBar } from "../parts/ScreenBar";
import { PlanMonth } from "../parts/PlanMonth";
import { PlanEntryDialog, type PlanReplace } from "../parts/PlanEntryDialog";
import { ShoppingPickDialog, type ShoppingPick } from "../parts/ShoppingPickDialog";
import { RecipeCardView, useLibraryCards } from "../parts/DesignCard";
import { useCutoutBusy } from "../data/cutouts";
import { coverCutout } from "@panko/core/domain";
import { totalMinutes } from "../data/recipes";
import { riseIn } from "../motion";
import { useSettings } from "../state/settings";
import { defaultMeal, effectiveMeal, mealArgs, mealName, mealSections, sectionName, useMealSections } from "../data/mealSections";
import { t, weekdayName } from "../i18n";

type Entry = Rec<"mealPlanEntry">;
/** a plan row: a meal or «no section» (null) */
type MealRow = { id: Meal | null; label: string };
const noMeal = (): MealRow => ({ id: null, label: mealName([], null) });
/** a row's name (entries' `meal` is already the section it shows under: see `entries` in Plan) */
const rowLabel = (m: Meal | null) => mealName(mealSections(), m);
const bySort = (a: Entry, b: Entry) => a.sortIndex - b.sortIndex || a.createdAt - b.createdAt;

/* ------------------------------------------------- moving (drag or menu) */

type Spot = { day: string; meal: Meal | null; index: number };

/** move = change day/meal and rewrite the order of the target cell (one edit, one HLC) */
async function moveEntry(entries: Entry[], id: string, to: Spot) {
	const entry = entries.find((e) => e.id === id);
	if (!entry) return;
	const cell = entries.filter((e) => e.id !== id && e.day === to.day && (e.meal ?? null) === to.meal).sort(bySort);
	cell.splice(Math.min(to.index, cell.length), 0, entry);
	const changes: Change[] = [];
	cell.forEach((e, i) => {
		const fields: Partial<Entry> = {};
		if (e.sortIndex !== i) fields.sortIndex = i;
		if (e.id === id) {
			if (e.day !== to.day) fields.day = to.day;
			if ((e.meal ?? null) !== to.meal) fields.meal = to.meal;
		}
		if (Object.keys(fields).length) changes.push({ type: "mealPlanEntry", id: e.id, fields });
	});
	await write(changes);
}

type PlanCtx = {
	entries: Entry[];
	days: Day[];
	meals: MealRow[];
	titleOf: (e: Entry) => string;
	recipeOf: (e: Entry) => Recipe | undefined;
	/** opens the list of ingredients to send to the shopping list (any day, past or future) */
	toShopping: (entries: Entry[]) => void;
	dragging: string | null;
	setDragging: (id: string | null) => void;
	drop: Spot | null;
	setDrop: (s: Spot | null) => void;
	move: (id: string, to: Spot, how?: "drag" | "menu") => void;
	remove: (id: string) => void;
	add: (day: string, meal: Meal | null) => void;
	/** cooks the entries' recipes together (one cook session, in plan order) */
	cook: (entries: Entry[], empty: string) => void;
	/** changes an entry's recipe (keeps its day and meal) */
	replace: (entry: Entry) => void;
	/** removes every entry of a day, with Undo */
	clearDay: (day: string) => void;
	/** opens a day (its recipes or notes, per Settings › Plan) */
	openDay: (day: Day) => void;
	/** the recipe book's card design (the same renderer): square in the week grid, a row in the agenda (§4.8) */
	cards: ReturnType<typeof useLibraryCards>;
};

/** removes entries in one edit; Undo brings them all back */
async function removeEntries(list: Entry[], done: string) {
	if (!list.length) return;
	await write(list.map((e) => ({ type: "mealPlanEntry" as const, id: e.id, fields: { deleted: true } })));
	toast(done, { action: { label: t("common.undo"), onClick: () => void write(list.map((e) => ({ type: "mealPlanEntry" as const, id: e.id, fields: { deleted: false } }))) } });
}
const Ctx = React.createContext<PlanCtx | null>(null);
const usePlan = () => React.useContext(Ctx)!;

export function Plan() {
	const [settings] = useSettings();
	const all = useRecords("mealPlanEntry");
	const recipes = useRecords("recipe");
	const [offset, setOffsetRaw] = React.useState(0);
	// the week slides in from the side it moved to (none on the first render)
	const [weekDir, setWeekDir] = React.useState<"week-next" | "week-prev" | null>(null);
	const setOffset = (n: number) => {
		if (n === offset) return;
		setWeekDir(n > offset ? "week-next" : "week-prev");
		setOffsetRaw(n);
	};
	const [dragging, setDragging] = React.useState<string | null>(null);
	const [drop, setDrop] = React.useState<Spot | null>(null);
	const [openDay, setOpenDay] = React.useState<Day | null>(null);
	const [adding, setAdding] = React.useState<{ day?: string; meal?: Meal | null; recipe?: { id: string; title: string; servings: number }; replace?: PlanReplace } | null>(null);
	const [generating, setGenerating] = React.useState(false);
	const [clearingWeek, setClearingWeek] = React.useState(false);
	const [shopping, setShopping] = React.useState<ShoppingPick[] | null>(null);
	// the month calendar, in a popover from the button next to the week
	const [monthOpen, setMonthOpen] = React.useState(false);
	const cards = useLibraryCards();

	const days = React.useMemo(() => weekDays(settings.weekStart, offset), [settings.weekStart, offset]);
	const keys = React.useMemo(() => new Set(days.map((d) => d.key)), [days]);
	const sections = useMealSections();
	// an entry shows under its section, or under «No section» if that one is missing or deleted (ARCHITECTURE §4.5)
	const entries = React.useMemo(
		() => all.filter((e) => keys.has(e.day)).map((e) => ({ ...e, meal: effectiveMeal(sections, e.meal) })).sort(bySort),
		[all, keys, sections],
	);
	const recipeById = React.useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
	const meals: MealRow[] = [...sections.map((m) => ({ id: m.ref, label: sectionName(m) })), noMeal()];
	const first = days[0]!;
	const last = days[6]!;
	const titleOf = (e: Entry) => (e.recipeId && recipeById.get(e.recipeId)?.title) || e.title || t("plan.recipeFallback");
	const recipeOf = (e: Entry) => (e.recipeId ? recipeById.get(e.recipeId) : undefined);
	const recipeEntries = entries.filter((e) => e.kind === "recipe" && recipeOf(e));
	const toShopping = (list: Entry[]) =>
		setShopping(
			list.flatMap((e) => {
				const r = recipeOf(e);
				if (e.kind !== "recipe" || !r) return [];
				const base = servingsOf(r);
				const detail = t("plan.toShopping.recipe", { day: dayTitle(e.day), servings: e.servings ? t("plan.servings", { count: e.servings }) : rowLabel(e.meal ?? null) });
				return [{ key: e.id, recipe: r, factor: e.servings && base ? e.servings / base : 1, detail }];
			}),
		);

	const ctx: PlanCtx = {
		entries,
		days,
		meals,
		titleOf,
		recipeOf,
		toShopping,
		dragging,
		setDragging,
		drop,
		setDrop,
		move: (id, to, how = "drag") => {
			const e = entries.find((x) => x.id === id);
			void moveEntry(entries, id, to);
			if (e && how === "menu" && (e.day !== to.day || (e.meal ?? null) !== to.meal)) toast(t("plan.movedTo", { title: titleOf(e), day: dayPhrase(to.day), ...mealArgs(sections, to.meal) }));
		},
		remove: (id) => {
			const e = entries.find((x) => x.id === id);
			void removeRecord("mealPlanEntry", id);
			toast(t("plan.removed", { title: e ? titleOf(e) : "" }), { action: { label: t("common.undo"), onClick: () => void restore("mealPlanEntry", id) } });
		},
		add: (day, meal) => setAdding({ day, meal }),
		cook: (list, empty) => {
			const meal = (m: Meal | null | undefined) => {
				const i = sections.findIndex((o) => o.ref === m);
				return i < 0 ? sections.length : i;
			};
			const picks = [...list]
				.sort((a, b) => a.day.localeCompare(b.day) || meal(a.meal) - meal(b.meal) || bySort(a, b))
				.flatMap((e) => {
					const r = recipeOf(e);
					if (e.kind !== "recipe" || !r) return [];
					const base = servingsOf(r);
					return [{ recipeId: r.id, factor: e.servings && base ? e.servings / base : 1 }];
				});
			if (!picks.length) return void toast(empty);
			startCookingMany(picks);
		},
		replace: (e) => setAdding({ replace: { id: e.id, recipeId: e.recipeId ?? null, title: titleOf(e), servings: e.servings } }),
		clearDay: (day) => void removeEntries(entries.filter((e) => e.day === day), t("plan.dayCleared")),
		openDay: setOpenDay,
		cards,
	};

	const randomRecipe = () => {
		if (!recipes.length) return toast(t("plan.noRecipesYet"));
		const planned = new Set(entries.map((e) => e.recipeId));
		const pool = recipes.filter((r) => !planned.has(r.id));
		const r = (pool.length ? pool : recipes)[Math.floor(Math.random() * (pool.length || recipes.length))]!;
		const now = days.find((d) => d.today);
		const ahead = days.filter((d) => !now || d.date >= now.date);
		const day = ahead.find((d) => !entries.some((e) => e.day === d.key)) ?? ahead[0] ?? first;
		setAdding({ day: day.key, meal: defaultMeal(sections), recipe: { id: r.id, title: r.title, servings: servingsOf(r) } });
	};

	return (
		<Ctx.Provider value={ctx}>
			<ScreenBar>{t("plan.title")}</ScreenBar>
			<Page>
				<Stack direction="row" align="center" justify="between" wrap>
					<Stack direction="row" align="center" gap="group">
						<ButtonGroup aria-label={t("plan.week")}>
							<Tooltip>
								<TooltipTrigger asChild>
									<Button variant="outline" size="icon" aria-label={t("plan.prevWeek")} onClick={() => setOffset(offset - 1)}>
										<IconChevronLeft />
									</Button>
								</TooltipTrigger>
								<TooltipContent>{t("plan.prevWeek")}</TooltipContent>
							</Tooltip>
							<Button variant="outline" disabled={offset === 0} onClick={() => setOffset(0)}>
								{t("plan.thisWeek")}
							</Button>
							<Tooltip>
								<TooltipTrigger asChild>
									<Button variant="outline" size="icon" aria-label={t("plan.nextWeek")} onClick={() => setOffset(offset + 1)}>
										<IconChevronRight />
									</Button>
								</TooltipTrigger>
								<TooltipContent>{t("plan.nextWeek")}</TooltipContent>
							</Tooltip>
						</ButtonGroup>
						<h2 className="font-display text-xl font-extrabold text-navy">
							{first.label} – {last.label}
						</h2>
						<Popover open={monthOpen} onOpenChange={setMonthOpen}>
							<Tooltip>
								<TooltipTrigger asChild>
									<PopoverTrigger asChild>
										<Button variant="outline" size="icon" aria-label={t("plan.month")}>
											<IconCalendarMonth />
										</Button>
									</PopoverTrigger>
								</TooltipTrigger>
								<TooltipContent>{t("plan.month")}</TooltipContent>
							</Tooltip>
							<PopoverContent align="start">
								<PlanMonth
									days={days}
									start={settings.weekStart}
									onPick={(o) => {
										setOffset(o);
										setMonthOpen(false);
									}}
								/>
							</PopoverContent>
						</Popover>
					</Stack>
					<Stack direction="row" align="center" gap="item" wrap>
						{/* add, manually or a random recipe: a button with its dropdown */}
						<ButtonGroup aria-label={t("plan.addToPlan")}>
							<Button variant="outline" onClick={() => setAdding({})}>
								<IconPlus />
								{t("common.add")}
							</Button>
							<DropdownMenu>
								<Tooltip>
									<TooltipTrigger asChild>
										<DropdownMenuTrigger asChild>
											<Button variant="outline" size="icon" aria-label={t("plan.moreWaysToAdd")}>
												<IconChevronDown />
											</Button>
										</DropdownMenuTrigger>
									</TooltipTrigger>
									<TooltipContent>{t("plan.moreWaysToAdd")}</TooltipContent>
								</Tooltip>
								<DropdownMenuContent align="end">
									<DropdownMenuItem onSelect={randomRecipe}>
										<IconDice5 />
										{t("plan.randomRecipe")}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</ButtonGroup>
						<Button onClick={() => toShopping(recipeEntries)} disabled={!recipeEntries.length}>
							<IconShoppingCartPlus />
							{t("plan.weekToShopping")}
						</Button>
						<DropdownMenu>
							<Tooltip>
								<TooltipTrigger asChild>
									<DropdownMenuTrigger asChild>
										<Button variant="outline" size="icon" aria-label={t("plan.weekOptions")}>
											<IconDotsVertical />
										</Button>
									</DropdownMenuTrigger>
								</TooltipTrigger>
								<TooltipContent>{t("plan.weekOptions")}</TooltipContent>
							</Tooltip>
							<DropdownMenuContent align="end">
								<DropdownMenuLabel>{t("plan.weekOf", { date: first.label })}</DropdownMenuLabel>
								<DropdownMenuItem onSelect={() => ctx.cook(entries, t("plan.weekNoRecipes"))}>
									<IconChefHat />
									{t("plan.cookWeek")}
								</DropdownMenuItem>
								<DropdownMenuItem onSelect={() => setGenerating(true)}>
									<IconSparkles />
									{t("plan.generate.menu")}
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem variant="destructive" onSelect={() => setClearingWeek(true)}>
									<IconEraser />
									{t("plan.clearWeek")}
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</Stack>
				</Stack>

				<div key={offset} className={cn("plan-week grid", weekDir)}>
				{/* wide plans (each day column at least 130 px, as in the apps): the week as a grid, days across and each
				    section a row with its name above the cells; narrower, the agenda below (features.css › .plan-week) */}
				<div className={cn("plan-week-grid", !weekDir && riseIn(0).className)}>
					<div role="table" aria-label={t("plan.weekTable")} className="relative grid grid-cols-[repeat(7,minmax(0,1fr))] gap-x-item gap-y-1.5">
						<div role="row" className="contents">
							<span role="columnheader" className="sr-only">
								{t("plan.meal")}
							</span>
							{days.map((d) => (
								<div key={d.key} role="columnheader" aria-current={d.today ? "date" : undefined}>
									<button type="button" onClick={() => setOpenDay(d)} className="flex w-full items-baseline gap-1.5 rounded-lg px-1 pb-1 text-left hover:bg-tint">
										<span className={cn("text-sm font-semibold", d.today ? "text-accent-ink" : "text-muted")}>{d.short}</span>
										<span className={cn("font-display text-xl font-extrabold tabular-nums", d.today ? "text-navy" : "text-body")}>{d.date.getDate()}</span>
										{d.today && (
											<Badge size="sm" variant="primary" className="ml-auto">
												{t("plan.today")}
											</Badge>
										)}
									</button>
								</div>
							))}
						</div>
						{meals.map((meal) => (
							<div role="row" key={meal.id ?? "none"} className="contents">
								<span role="rowheader" className="col-span-full px-1 pt-item text-xs font-bold tracking-wide text-muted uppercase">
									{meal.label}
								</span>
								{days.map((d) => (
									<Cell key={d.key} day={d} meal={meal.id} />
								))}
							</div>
						))}
					</div>
				</div>

				{/* mobile and tablet: one day below another, with its meals inside */}
				<Stack gap="section" className="plan-week-agenda">
					{days.map((d, i) => (
						<Section
							key={d.key}
							{...(weekDir ? {} : riseIn(i, false, 40))}
							aria-current={d.today ? "date" : undefined}
							actions={<DayMenu day={d} />}
							title={
								<button type="button" className="flex items-center gap-2 text-left" onClick={() => setOpenDay(d)}>
									{d.long} {d.date.getDate()}
									{d.today && <Badge variant="primary">{t("plan.today")}</Badge>}
								</button>
							}
						>
							{/* each section: its name with a + on the right, then its entries as full-width rows */}
							<div className="grid gap-group md:grid-cols-2">
								{meals.map((m) => (
									<div key={m.id ?? "none"} className="grid content-start gap-1">
										<div className="flex items-center justify-between gap-2">
											<p className="text-xs font-bold tracking-wide text-muted uppercase">{m.label}</p>
											<AddButton day={d} meal={m.id} subtle={false} />
										</div>
										<Cell day={d} meal={m.id} agenda />
									</div>
								))}
							</div>
						</Section>
					))}
				</Stack>
				</div>
			</Page>
			<DayDialog day={openDay} onClose={() => setOpenDay(null)} mode={settings.dayTap} />
			<ShoppingPickDialog picks={shopping} onClose={() => setShopping(null)} />
			<PlanEntryDialog open={!!adding} onOpenChange={(o) => !o && setAdding(null)} day={adding?.day} meal={adding?.meal} recipe={adding?.recipe} replace={adding?.replace} />
			<GenerateWeekDialog open={generating} onClose={() => setGenerating(false)} days={days} entries={entries} />
			<AlertDialog open={clearingWeek} onOpenChange={setClearingWeek}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("plan.clearWeek.title")}</AlertDialogTitle>
						<AlertDialogDescription>
							{entries.length ? t("plan.clearWeek.message", { count: entries.length, date: first.label }) : t("plan.clearWeek.empty", { date: first.label })}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction variant="destructive" disabled={!entries.length} onClick={() => void removeEntries(entries, t("plan.weekCleared"))}>
							{t("plan.clear")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Ctx.Provider>
	);
}

/* ------------------------------------------------------------- a cell */

/** a day's meal: a drop target; the line shows where the dragged item would land. Empty, a dashed slot with its +. */
function Cell({ day, meal, agenda = false }: { day: Day; meal: Meal | null; agenda?: boolean }) {
	const { entries, dragging, drop, setDrop, move, setDragging, add } = usePlan();
	const here = entries.filter((e) => e.day === day.key && (e.meal ?? null) === meal);
	const isTarget = drop && drop.day === day.key && drop.meal === meal;
	const ref = React.useRef<HTMLDivElement>(null);

	const indexAt = (y: number) => {
		const items = [...(ref.current?.querySelectorAll<HTMLElement>("[data-entry]") ?? [])].filter((el) => el.dataset.entry !== dragging);
		const i = items.findIndex((el) => {
			const r = el.getBoundingClientRect();
			return y < r.top + r.height / 2;
		});
		return i === -1 ? items.length : i;
	};
	const shown = here.filter((e) => e.id !== dragging);
	const size = agenda ? "small" : "square";

	return (
		<div
			ref={ref}
			role="cell"
			aria-label={t("plan.cellLabel", { day: day.long, ...mealArgs(mealSections(), meal) })}
			onDragOver={(e) => {
				if (!dragging) return;
				e.preventDefault();
				e.dataTransfer.dropEffect = "move";
				const index = indexAt(e.clientY);
				if (!isTarget || drop!.index !== index) setDrop({ day: day.key, meal, index });
			}}
			onDragLeave={(e) => {
				if (!ref.current?.contains(e.relatedTarget as Node)) setDrop(null);
			}}
			onDrop={(e) => {
				e.preventDefault();
				const id = e.dataTransfer.getData("text/plain") || dragging;
				if (id) move(id, { day: day.key, meal, index: indexAt(e.clientY) });
				setDrop(null);
				setDragging(null);
			}}
			// the whole cell adds to it, not just its +: a click on its empty space (an entry, a button or a link
			// inside keeps its own action). The + stays for the keyboard and screen readers.
			onClick={(e) => {
				if (dragging || (e.target as HTMLElement).closest("[data-entry], button, a, [role='menu']")) return;
				add(day.key, meal);
			}}
			className={cn(
				"plan-cell group/cell grid cursor-pointer content-start gap-1.5 rounded-xl transition-[background-color,box-shadow]",
				!agenda && "p-1",
				!agenda && day.today && "bg-accent-soft",
				isTarget && "bg-accent-pale outline-2 outline-offset-1 outline-accent outline-dashed",
			)}
		>
			{shown.map((e, i) => (
				<React.Fragment key={e.id}>
					{isTarget && drop!.index === i && <DropLine />}
					<EntryItem entry={e} size={size} />
				</React.Fragment>
			))}
			{isTarget && drop!.index >= shown.length && <DropLine />}
			{!isTarget && shown.length === 0 && (
				// the agenda's section already has its + (next to its name): its slot is only a target to tap
				<span className="plan-empty" data-today={day.today ? "" : undefined}>
					{agenda ? <IconPlus className="size-4" aria-hidden="true" /> : <AddButton day={day} meal={meal} subtle={false} />}
				</span>
			)}
			{!isTarget && shown.length > 0 && !agenda && <AddButton day={day} meal={meal} subtle />}
		</div>
	);
}

const DropLine = () => <span aria-hidden="true" className="mx-1 h-1 rounded-full bg-accent" />;

/** drag and drop needs a mouse: on touch a long press opens the entry's menu (with «Move to») instead */
function useFinePointer() {
	const query = "(pointer: fine)";
	const [fine, setFine] = React.useState(() => typeof window === "undefined" || window.matchMedia(query).matches);
	React.useEffect(() => {
		const m = window.matchMedia(query);
		const on = () => setFine(m.matches);
		m.addEventListener("change", on);
		return () => m.removeEventListener("change", on);
	}, []);
	return fine;
}

/**
 * an entry in a cell: the recipe's card (the recipe book's design, square in the week grid and a row in the agenda)
 * or a note. Its
 * actions (open, add to the shopping list, move, remove) are in its context menu: right click, long press, or
 * Shift+F10 / the menu key once focused. With a mouse it can also be dragged to another cell (lifted while held).
 */
function EntryItem({ entry, size }: { entry: Entry; size: "square" | "small" }) {
	const { setDragging, setDrop, dragging, titleOf, recipeOf, cards } = usePlan();
	const actions = useEntryActions(entry);
	const fine = useFinePointer();
	const [lifted, setLifted] = React.useState(false);
	const note = entry.kind === "note";
	const recipe = recipeOf(entry);
	const title = titleOf(entry);
	const dragTimer = React.useRef<number | undefined>(undefined);
	const cover = recipe ? coverHash(recipe) : null;
	const busy = useCutoutBusy(recipe?.id ?? "");
	// the planned servings, not the recipe's; never makes a cutout, only shows a ready one
	const card = {
		title,
		cover,
		cut: cards.design.kind !== "photo" && recipe && cover ? coverCutout(recipe) : null,
		busy,
		servings: entry.servings,
		minutes: recipe ? (totalMinutes(recipe) ?? 0) : 0,
	};
	const face = note ? (
		<PlanNote text={entry.title ?? ""} />
	) : (
		<RecipeCardView recipe={card} design={cards.design} dark={cards.dark} size={size} />
	);
	const props = {
		"data-entry": entry.id,
		"data-lifted": lifted ? "" : undefined,
		draggable: fine,
		onPointerDown: () => fine && setLifted(true),
		onPointerUp: () => setLifted(false),
		onPointerLeave: () => setLifted(false),
		onDragStart: (e: React.DragEvent) => {
			e.dataTransfer.setData("text/plain", entry.id);
			e.dataTransfer.effectAllowed = "move";
			// let the browser capture the drag image (lifted) before hiding the entry
			dragTimer.current = window.setTimeout(() => setDragging(entry.id), 0);
		},
		onDragEnd: () => {
			window.clearTimeout(dragTimer.current);
			setLifted(false);
			setDragging(null);
			setDrop(null);
		},
		className: cn("plan-entry", fine && "cursor-grab active:cursor-grabbing", dragging === entry.id && "opacity-40"),
	};
	return (
		<ActionContextMenu actions={actions}>
			{entry.recipeId ? (
				<a href={href(`recipe/${entry.recipeId}`)} {...props}>
					{face}
				</a>
			) : (
				// focusable so the keyboard can open its menu (Shift+F10, the menu key); a recipe's link already is
				<div tabIndex={0} {...props}>
					{face}
				</div>
			)}
		</ActionContextMenu>
	);
}

/** a note in the plan: a neutral card with the note icon */
function PlanNote({ text }: { text: string }) {
	return (
		<span className="plan-note">
			<IconNote className="size-4 shrink-0" aria-hidden="true" />
			<span className="min-w-0 break-words">{text}</span>
		</span>
	);
}

/** the agenda's day menu: open the day, cook it, send it to the shopping list, clear it */
function DayMenu({ day }: { day: Day }) {
	const { entries, recipeOf, cook, toShopping, clearDay, openDay } = usePlan();
	const here = entries.filter((e) => e.day === day.key);
	const recipes = here.filter((e) => e.kind === "recipe" && recipeOf(e));
	const label = t("plan.dayOptions", { day: `${day.long} ${day.date.getDate()}` });
	return (
		<DropdownMenu>
			<Tooltip>
				<TooltipTrigger asChild>
					<DropdownMenuTrigger asChild>
						<Button variant="ghost" size="icon-sm" aria-label={label}>
							<IconDotsVertical />
						</Button>
					</DropdownMenuTrigger>
				</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</Tooltip>
			<DropdownMenuContent align="end">
				<DropdownMenuItem onSelect={() => openDay(day)}>
					<IconCalendarMonth />
					{t("plan.openDay")}
				</DropdownMenuItem>
				<DropdownMenuItem disabled={!recipes.length} onSelect={() => cook(recipes, t("plan.dayNoRecipes"))}>
					<IconChefHat />
					{t("plan.cookDay")}
				</DropdownMenuItem>
				<DropdownMenuItem disabled={!recipes.length} onSelect={() => toShopping(recipes)}>
					<IconShoppingCartPlus />
					{t("plan.toShopping.dayAction")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem variant="destructive" disabled={!here.length} onSelect={() => clearDay(day.key)}>
					<IconEraser />
					{t("plan.clearDay")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** what an entry's context menu offers: open the recipe, add it to the shopping list, move it (what dragging does), remove it */
function useEntryActions(entry: Entry): () => MenuActionList {
	const { entries, days, meals, move, remove, titleOf, recipeOf, toShopping, cook, replace } = usePlan();
	return () => {
		const cell = entries.filter((e) => e.day === entry.day && (e.meal ?? null) === (entry.meal ?? null));
		const i = cell.findIndex((e) => e.id === entry.id);
		const link = entry.recipeId ? href(`recipe/${entry.recipeId}`) : null;
		return [
			{ type: "label", label: titleOf(entry) },
			!!link && { label: t("plan.viewRecipe"), icon: <IconBook2 />, href: link },
			!!link && { label: t("common.openInNewTab"), icon: <IconExternalLink />, href: link, newTab: true },
			entry.kind === "recipe" && !!recipeOf(entry) && { label: t("plan.cook"), icon: <IconChefHat />, onSelect: () => cook([entry], t("plan.recipeMissing")) },
			entry.kind === "recipe" && !!recipeOf(entry) && { label: t("recipe.addToShopping"), icon: <IconShoppingCartPlus />, onSelect: () => toShopping([entry]) },
			entry.kind === "recipe" && { label: t("plan.changeRecipe"), icon: <IconReplace />, onSelect: () => replace(entry) },
			{ type: "separator" },
			{
				type: "sub",
				label: t("plan.moveTo"),
				icon: <IconArrowsMove />,
				actions: days.map((d) => ({
					type: "sub" as const,
					label: (
						<>
							{d.long} {d.date.getDate()}
							{d.today && <span className="ml-auto text-xs text-muted">{t("plan.todayLower")}</span>}
						</>
					),
					actions: [
						{
							type: "radio" as const,
							value: entry.day === d.key ? (entry.meal ?? "none") : "",
							onValueChange: (v: string) => {
								const m = v === "none" ? null : (v as Meal);
								const n = entries.filter((e) => e.day === d.key && (e.meal ?? null) === m && e.id !== entry.id).length;
								move(entry.id, { day: d.key, meal: m, index: n }, "menu");
							},
							options: meals.map((m) => ({ value: m.id ?? "none", label: m.label })),
						},
					],
				})),
			},
			{ label: t("plan.moveUp"), icon: <IconArrowUp />, disabled: i <= 0, onSelect: () => move(entry.id, { day: entry.day, meal: entry.meal ?? null, index: i - 1 }) },
			{ label: t("plan.moveDown"), icon: <IconArrowDown />, disabled: i >= cell.length - 1, onSelect: () => move(entry.id, { day: entry.day, meal: entry.meal ?? null, index: i + 1 }) },
			{ type: "separator" },
			{ label: t("plan.removeFromPlan"), icon: <IconTrash />, variant: "destructive", onSelect: () => remove(entry.id) },
		];
	};
}

function AddButton({ day, meal, subtle }: { day: Day; meal: Meal | null; subtle: boolean }) {
	const { add } = usePlan();
	const label = t("plan.addToCell", { ...mealArgs(mealSections(), meal), day: weekdayName(day.date.getDay()) });
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={label}
					className={cn("justify-self-center", subtle && "opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 max-lg:hidden")}
					onClick={() => add(day.key, meal)}
				>
					<IconPlus />
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}

/** tapping a day: its recipes or its notes, per Settings › Plan › When tapping a day */
function DayDialog({ day, onClose, mode }: { day: Day | null; onClose: () => void; mode: "recipes" | "notes" }) {
	const { entries, titleOf, recipeOf, toShopping, cook, clearDay } = usePlan();
	const [note, setNote] = React.useState("");
	const here = day ? entries.filter((e) => e.day === day.key) : [];
	const notes = here.filter((e) => e.kind === "note");
	const recipes = here.filter((e) => e.kind === "recipe" && recipeOf(e));
	React.useEffect(() => setNote(""), [day]);
	const rows: (Meal | null)[] = [...useMealSections().map((m) => m.ref), null];
	return (
		<Dialog open={!!day} onOpenChange={(open) => !open && onClose()}>
			<DialogContent closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{day && dayTitle(day.key)}</DialogTitle>
					<DialogDescription>{mode === "notes" ? t("plan.dayNotes") : here.length ? t("plan.plannedCount", { count: here.length }) : t("plan.nothingPlanned")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					{mode === "notes" ? (
						<Stack>
							{notes.length > 0 && (
								<ItemGroup>
									{notes.map((n) => (
										<Item key={n.id} size="sm" variant="muted">
											<ItemContent>
												<ItemTitle className="font-normal whitespace-pre-line italic">{n.title}</ItemTitle>
											</ItemContent>
										</Item>
									))}
								</ItemGroup>
							)}
							<Field label={t("plan.newNote")} htmlFor="day-note">
								<Textarea id="day-note" rows={4} placeholder={t("plan.newNotePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} />
							</Field>
						</Stack>
					) : (
						<ItemGroup>
							{rows.map((m) =>
								here
									.filter((e) => (e.meal ?? null) === m)
									.map((e) => (
										<Item key={e.id} size="sm" asChild={!!e.recipeId}>
											{e.recipeId ? (
												<a href={href(`recipe/${e.recipeId}`)} onClick={onClose}>
													<ItemContent>
														<ItemTitle>{titleOf(e)}</ItemTitle>
														<ItemDescription>{rowLabel(m)}</ItemDescription>
													</ItemContent>
												</a>
											) : (
												<ItemContent>
													<ItemTitle className="font-normal whitespace-pre-line italic">{e.title}</ItemTitle>
													<ItemDescription>{rowLabel(m)}</ItemDescription>
												</ItemContent>
											)}
										</Item>
									)),
							)}
						</ItemGroup>
					)}
				</DialogBody>
				<DialogFooter>
					{here.length > 0 && (
						<Button
							variant="ghost"
							className="text-destructive sm:mr-auto"
							onClick={() => {
								if (day) clearDay(day.key);
								onClose();
							}}
						>
							<IconEraser />
							{t("plan.clearDay")}
						</Button>
					)}
					{recipes.length > 0 && (
						<Button
							variant="outline"
							onClick={() => {
								onClose();
								cook(recipes, t("plan.dayNoRecipes"));
							}}
						>
							<IconChefHat />
							{t("plan.cookDay")}
						</Button>
					)}
					{/* the day's recipes to the shopping list, whichever way the day opens */}
					{recipes.length > 0 && (
						<Button
							variant="outline"
							onClick={() => {
								onClose();
								toShopping(recipes);
							}}
						>
							<IconShoppingCartPlus />
							{t("plan.toShopping.dayAction")}
						</Button>
					)}
					{mode === "notes" ? (
						<Button
							disabled={!note.trim()}
							onClick={async () => {
								if (!day) return;
								await addNoteToPlan(day.key, null, note);
								setNote("");
								toast(t("plan.noteSaved"));
							}}
						>
							{t("plan.saveNote")}
						</Button>
					) : (
						<Button variant="outline" onClick={onClose}>
							{t("common.close")}
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/* ------------------------------------------------------------- generate week */

/**
 * Generate week: a random dinner on each empty day of the week, from today on (past days and days with anything
 * planned are left alone), picked from every recipe or from one folder or tag. The logic is shared (core `generateWeek`).
 */
function GenerateWeekDialog({ open, onClose, days, entries }: { open: boolean; onClose: () => void; days: Day[]; entries: Entry[] }) {
	const recipes = useRecords("recipe");
	const folders = useCollections();
	const tags = useTags();
	const [from, setFrom] = React.useState("all");
	React.useEffect(() => {
		if (open) setFrom("all");
	}, [open]);
	const filter: PlanPoolFilter = from.startsWith("c:") ? { kind: "collection", id: from.slice(2) } : from.startsWith("t:") ? { kind: "tag", id: from.slice(2) } : { kind: "all" };
	const pool = planPool(recipes, filter);

	const run = async () => {
		const keys = days.map((d) => d.key);
		const now = dayKey(today());
		onClose();
		if (!emptyPlanDays(keys, now, entries).length) return void toast(t("plan.generate.weekFull"));
		const picks = generateWeek({ days: keys, today: now, existing: entries, pool });
		// dinner, or no section when dinner was deleted (like Random recipe)
		const meal: Meal | null = defaultMeal(mealSections());
		const ids: string[] = [];
		for (const p of picks) ids.push(await addRecipeToPlan(p.recipe, p.day, meal, servingsOf(p.recipe)));
		toast(t("plan.generate.added", { count: picks.length }), {
			action: ids.length ? { label: t("common.undo"), onClick: () => void write(ids.map((id) => ({ type: "mealPlanEntry" as const, id, fields: { deleted: true } }))) } : undefined,
		});
	};

	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{t("plan.generate.title")}</DialogTitle>
					<DialogDescription>{t("plan.generate.description", { date: days[0]!.label })}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<Field label={t("plan.generate.from")} htmlFor="generate-from" hint={t("plan.generate.available", { count: pool.length })}>
						<Select value={from} onValueChange={setFrom}>
							<SelectTrigger id="generate-from">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">{t("plan.generate.all")}</SelectItem>
								{folders.length > 0 && (
									<>
										<SelectSeparator />
										<SelectGroup>
											<SelectLabel>{t("library.nav.folders")}</SelectLabel>
											{folders.map((f) => (
												<SelectItem key={f.id} value={`c:${f.id}`}>
													{f.name}
												</SelectItem>
											))}
										</SelectGroup>
									</>
								)}
								{tags.length > 0 && (
									<>
										<SelectSeparator />
										<SelectGroup>
											<SelectLabel>{t("library.nav.tags")}</SelectLabel>
											{tags.map((x) => (
												<SelectItem key={x.id} value={`t:${x.id}`}>
													#{x.name}
												</SelectItem>
											))}
										</SelectGroup>
									</>
								)}
							</SelectContent>
						</Select>
					</Field>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						{t("common.cancel")}
					</Button>
					<Button disabled={!pool.length} onClick={() => void run()}>
						<IconSparkles />
						{t("plan.generate.action")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
