import * as React from "react";
import {
	IconAdjustmentsHorizontal,
	IconArrowLeft,
	IconArrowRight,
	IconCheck,
	IconListNumbers,
	IconPlus,
	IconSquareOff,
	IconToolsKitchen2,
	IconX,
} from "@tabler/icons-react";
import {
	Button,
	Checkbox,
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	Dialog,
	DialogClose,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Drawer,
	DrawerBody,
	DrawerContent,
	DrawerHeader,
	DrawerTitle,
	Field,
	NumberStepper,
	Popover,
	PopoverContent,
	PopoverTrigger,
	Progress,
	Section,
	SegmentedChoice,
	Stack,
	Textarea,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
	toast,
} from "@panko/ui/react";
import { isSectionLine, mentionedIngredients, sectionTitle } from "../core";
import { create, useRecords } from "../data/store";
import { coverHash, ingredientLines, servingsOf, stepLines, type Recipe } from "../data/recipes";
import { useBlobUrl } from "../data/blobs";
import { compareText, formatNumber, t } from "../i18n";
import { useSettings } from "../state/settings";
import { isFinished, leftSeconds, revealTimer, startTimer, togglePause, useStepTimerRunning, useTimers } from "../state/timers";
import { useHandsFreeCamera } from "../handsfree/useHandsFree";
import type { HandsFreeCommand } from "../handsfree/gestures";
import { HandsFreeControl, HandsFreeDialogs } from "../parts/HandsFreeControl";
import { addToSession, closeCooking, endSession, removeFromSession, showRecipe, updateEntry, useCook, type CookEntry } from "../state/cook";
import { TimerDock } from "../shell/TimerDock";
import { AdjustableLine, ScaleControls } from "../parts/Scale";
import { IngredientText, StepText, type View } from "./RecipeDetail";

/** steps without their section lines, each with the section it belongs to */
function stepItems(recipe: Recipe) {
	let section: string | null = null;
	const out: { text: string; section: string | null }[] = [];
	for (const s of stepLines(recipe)) {
		if (isSectionLine(s)) section = sectionTitle(s);
		else out.push({ text: s, section });
	}
	return out;
}

function useWide() {
	const query = "(min-width: 1024px)";
	const [wide, setWide] = React.useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
	React.useEffect(() => {
		const mql = window.matchMedia(query);
		const on = () => setWide(mql.matches);
		mql.addEventListener("change", on);
		return () => mql.removeEventListener("change", on);
	}, []);
	return wide;
}

/**
 * Cook mode (CookModeView on iOS), over the whole app: one step at a time (arrows, swipe or the steps list), the
 * ingredients next to it (a column on wide screens, a drawer on phones) with the scaling controls, the timers and,
 * when several recipes are cooked at once, a switcher between them. The session is kept (state/cook.ts) so
 * closing it halfway can be resumed with «Keep cooking».
 */
export function CookMode() {
	const cook = useCook();
	const recipes = useRecords("recipe");
	const byId = React.useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
	const entry = cook.entries[cook.current];
	const recipe = entry ? byId.get(entry.recipeId) : undefined;
	return (
		<Dialog open={cook.open} onOpenChange={(o) => !o && closeCooking()}>
			<CookContent open={cook.open} entries={cook.entries} current={cook.current} entry={entry} recipe={recipe} byId={byId} />
		</Dialog>
	);
}

function CookContent({ open, entries, current, entry, recipe, byId }: { open: boolean; entries: CookEntry[]; current: number; entry?: CookEntry; recipe?: Recipe; byId: Map<string, Recipe> }) {
	const [settings, setSettings] = useSettings();
	const timers = useTimers();
	const stepTimerRunning = useStepTimerRunning(recipe?.id ?? "");
	const wide = useWide();
	const [aside, setAside] = React.useState(true);
	const [drawer, setDrawer] = React.useState(false);
	// which way the last move went: the new step slides in from that side
	const [dir, setDir] = React.useState<"next" | "prev" | null>(null);
	const items = React.useMemo(() => (recipe ? stepItems(recipe) : []), [recipe]);
	const lines = React.useMemo(() => (recipe ? ingredientLines(recipe) : []), [recipe]);
	const step = Math.max(0, Math.min(items.length - 1, entry?.step ?? 0));
	const factor = entry?.factor ?? 1;
	const s = items[step];
	const lastRecipe = current === entries.length - 1;
	const lastStep = step >= items.length - 1;
	const finishing = lastStep && lastRecipe;

	const view: View = { factor, units: settings.units, style: settings.quantityStyle, bold: settings.boldQuantity, equivalent: settings.metricEquivalent, notes: settings.showNotes };
	const setFactor = (f: number) => updateEntry(current, { factor: f });

	const goTo = React.useCallback(
		(to: number) => {
			if (!items.length) return;
			const n = Math.max(0, Math.min(items.length - 1, to));
			if (n === step) return;
			setDir(n > step ? "next" : "prev");
			updateEntry(current, { step: n });
		},
		[items.length, step, current],
	);
	const next = React.useCallback(() => {
		if (!lastStep) return goTo(step + 1);
		if (!lastRecipe) {
			setDir("next");
			showRecipe(current + 1);
		}
	}, [lastStep, lastRecipe, goTo, step, current]);
	const prev = React.useCallback(() => {
		if (step > 0) return goTo(step - 1);
		if (current > 0) {
			setDir("prev");
			showRecipe(current - 1);
		}
	}, [step, current, goTo]);

	// a horizontal swipe on the step moves to the next or the previous one (vertical drags still scroll)
	const swipe = React.useRef<{ x: number; y: number; id: number } | null>(null);
	const onPointerDown = (e: React.PointerEvent) => {
		if (e.pointerType === "mouse" || (e.target as HTMLElement).closest("button, a, input")) return;
		swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
	};
	const onPointerUp = (e: React.PointerEvent) => {
		const start = swipe.current;
		swipe.current = null;
		if (!start || start.id !== e.pointerId) return;
		const dx = e.clientX - start.x;
		const dy = e.clientY - start.y;
		if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
		if (dx < 0) next();
		else prev();
	};
	// Keep screen on: Screen Wake Lock, if the browser supports it
	React.useEffect(() => {
		if (!open || !settings.keepScreenOn || !("wakeLock" in navigator)) return;
		let lock: { release: () => Promise<void> } | undefined;
		(navigator as Navigator & { wakeLock: { request: (t: "screen") => Promise<typeof lock> } }).wakeLock
			.request("screen")
			.then((l) => (lock = l))
			.catch(() => undefined);
		return () => void lock?.release();
	}, [open, settings.keepScreenOn]);
	// keyboard arrows
	React.useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
			if (e.key === "ArrowRight") next();
			if (e.key === "ArrowLeft") prev();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, next, prev]);

	// camera hands-free (as iOS CookModeView.handleHandsFree): the camera only runs while cook mode is open and the
	// tab is visible
	const onHandsFree = (command: HandsFreeCommand) => {
		navigator.vibrate?.(30);
		if (command === "next") {
			if (lastStep && lastRecipe) toast(t("cook.handsFree.lastStep"));
			else next();
		} else if (command === "previous") {
			prev();
		} else if (command === "toggleIngredients") {
			if (lines.length) (wide ? setAside : setDrawer)((v) => !v);
		} else {
			const now = Date.now();
			const nearest = timers.filter((x) => !isFinished(x, now)).sort((a, b) => leftSeconds(a, now) - leftSeconds(b, now))[0];
			if (!nearest) return void toast(t("cook.handsFree.noTimers"));
			// read the state before toggling: togglePause can update the timer object in place
			const wasPaused = nearest.pausedLeft !== null;
			togglePause(nearest.id);
			toast(wasPaused ? t("cook.handsFree.timerResumed") : t("cook.handsFree.timerPaused"));
		}
	};
	const handsFree = useHandsFreeCamera(settings.handsFree, open, settings.handsFreeSensitivity, onHandsFree);
	React.useEffect(() => {
		if (handsFree.status === "unavailable") toast(t("cook.handsFree.unavailable"));
	}, [handsFree.status]);

	// finishing asks how it went (FinishDialog): saving or skipping logs each recipe of the session and ends it
	const [asking, setFinishing] = React.useState(false);
	// this component outlives the session (it sits outside the dialog's content): a new session starts unasked
	React.useEffect(() => {
		if (!open) setFinishing(false);
	}, [open]);

	const textSize = { normal: "text-xl", large: "text-2xl", xlarge: "text-3xl" }[settings.cookTextSize];
	const showAside = wide && aside && lines.length > 0;
	const panelVisible = showAside || (!wide && drawer);
	const mentioned = s ? mentionedIngredients(s.text, lines).filter((i) => !isSectionLine(lines[i]!)) : [];

	const checked = entry?.checked ?? [];
	const setChecked = (next: number[]) => updateEntry(current, { checked: next });
	const panel = recipe ? <IngredientsPanel recipe={recipe} lines={lines} stepText={s?.text ?? ""} factor={factor} setFactor={setFactor} view={view} checked={checked} setChecked={setChecked} /> : null;

	return (
		<DialogContent size="xl" showCloseButton={false} closeLabel={t("recipe.cook.exit")} data-mode={settings.cookDark ? "dark" : undefined} className={cn("cook-dialog", settings.cookDark && "dark")}>
			<DialogHeader>
				<DialogTitle className="sr-only">{t("cook.title")}</DialogTitle>
				{entries.length > 1 && <RecipeSwitcher entries={entries} current={current} byId={byId} />}
				<div className="flex flex-wrap items-center gap-2">
					<DialogDescription className="min-w-0 flex-1 truncate">
						{recipe ? (
							<>
								{recipe.title} · {items.length ? t("recipe.cook.stepOf", { n: step + 1, total: items.length }) : t("recipe.noSteps")}
								{s?.section ? ` · ${s.section}` : ""}
							</>
						) : (
							t("cook.missing")
						)}
					</DialogDescription>
					<AddRecipe entries={entries} />
					{recipe && items.length > 0 && <StepsList recipe={recipe} items={items} current={step} onSelect={goTo} />}
					{lines.length > 0 && (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant={panelVisible ? "primary" : "outline"}
									size="icon-sm"
									round
									aria-pressed={panelVisible}
									aria-label={panelVisible ? t("cook.hideIngredients") : t("cook.showIngredients")}
									onClick={() => (wide ? setAside((v) => !v) : setDrawer((v) => !v))}
								>
									<IconToolsKitchen2 />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{panelVisible ? t("cook.hideIngredients") : t("cook.showIngredients")}</TooltipContent>
						</Tooltip>
					)}
					<HandsFreeControl mode={settings.handsFree} onMode={(m) => setSettings({ handsFree: m })} status={handsFree.status} tracking={handsFree.tracking} pulse={handsFree.pulse} />
					<TimerDock placement="inline" />
					{/* the dialog's own close, in the toolbar's row: same size and centre as the buttons beside it */}
					<Tooltip>
						<TooltipTrigger asChild>
							<DialogClose asChild>
								<Button variant="outline" size="icon-sm" round aria-label={t("recipe.cook.exit")}>
									<IconX />
								</Button>
							</DialogClose>
						</TooltipTrigger>
						<TooltipContent>{t("recipe.cook.exit")}</TooltipContent>
					</Tooltip>
				</div>
			</DialogHeader>

			<div className="cook-main" data-aside={showAside ? "" : undefined}>
				<div className="cook-scroll grid content-start gap-section">
					{recipe && items.length > 0 && s ? (
						<>
							<Progress value={((step + 1) / items.length) * 100} aria-label={t("recipe.cook.stepOf", { n: step + 1, total: items.length })} />
							{/* keyed by recipe and step: each one comes in from the side it was moved to */}
							<Stack
								key={`${entry?.recipeId}:${step}`}
								gap="section"
								className={cn(
									"touch-pan-y duration-300 ease-(--ease-spring) motion-reduce:animate-none",
									dir && "animate-in fade-in-0",
									dir === "next" && "slide-in-from-right-8",
									dir === "prev" && "slide-in-from-left-8",
								)}
								onPointerDown={onPointerDown}
								onPointerUp={onPointerUp}
								onPointerCancel={() => (swipe.current = null)}
							>
								<p className={cn("font-display leading-relaxed text-navy", textSize)} aria-live="polite">
									<StepText
										text={s.text}
										lines={lines}
										smart={settings.smartHighlights}
										onTimer={(seconds) => revealTimer(startTimer(seconds, { recipeId: recipe.id, recipeTitle: recipe.title, cover: coverHash(recipe), step: step + 1 }))}
										running={(seconds) => stepTimerRunning(step + 1, seconds)}
									/>
								</p>
								{/* the ingredients panel shows them already when it is open */}
								{!panelVisible && mentioned.length > 0 && (
									<Stack gap="item">
										<p className="text-xs font-bold tracking-wide text-muted uppercase">{t("recipe.cook.inThisStep")}</p>
										<ul className="grid gap-1 text-body">
											{mentioned.map((i) => (
												<li key={i}>
													<IngredientText line={lines[i]!} view={view} />
												</li>
											))}
										</ul>
									</Stack>
								)}
							</Stack>
						</>
					) : (
						<p className="text-muted">{recipe ? t("recipe.noSteps") : t("cook.missing")}</p>
					)}
				</div>
				{showAside && <aside className="cook-scroll border-l border-line pl-group">{panel}</aside>}
			</div>

			<DialogFooter>
				<Button variant="outline" disabled={step === 0 && current === 0} onClick={prev}>
					<IconArrowLeft />
					{t("common.previous")}
				</Button>
				<Button onClick={() => (finishing ? setFinishing(true) : next())} disabled={!recipe && !finishing}>
					{finishing ? t("recipe.cook.finish") : lastStep ? t("cook.nextRecipe") : t("common.next")}
					{finishing ? <IconCheck /> : <IconArrowRight />}
				</Button>
			</DialogFooter>

			<FinishDialog open={asking} entries={entries} byId={byId} />
			<HandsFreeDialogs status={handsFree.status} onContinue={handsFree.consent} onTurnOff={() => setSettings({ handsFree: "off" })} />

			{/* phones: the ingredients in a drawer, hidden until asked for */}
			{!wide && (
				<Drawer open={drawer} onOpenChange={setDrawer}>
					<DrawerContent>
						<DrawerHeader>
							<DrawerTitle>{t("cook.ingredients")}</DrawerTitle>
						</DrawerHeader>
						<DrawerBody>
							<div className="px-card pb-card">{panel}</div>
						</DrawerBody>
					</DrawerContent>
				</Drawer>
			)}
		</DialogContent>
	);
}

/* ------------------------------------------------------------------ finishing */

type FinishDraft = { recipe: Recipe; servings: number | null; note: string };

/** the servings cooked: the recipe's own times the session's factor, rounded (at least 1); none if the recipe has none */
const cookedServings = (r: Recipe, factor: number) => {
	const base = servingsOf(r);
	return base ? Math.max(1, Math.round(base * factor)) : null;
};

/**
 * «How did it go?»: after the last step, an optional note for next time and the servings cooked, per recipe of the
 * session. Save and Skip (or closing it) both log the cook, one cookLog per recipe (Skip with no note), and end cook
 * mode. Leaving cook mode without finishing logs nothing.
 */
function FinishDialog({ open, entries, byId }: { open: boolean; entries: CookEntry[]; byId: Map<string, Recipe> }) {
	const [drafts, setDrafts] = React.useState<FinishDraft[]>([]);
	const done = React.useRef(false);
	React.useEffect(() => {
		if (!open) return;
		done.current = false;
		setDrafts(entries.flatMap((e) => {
			const r = byId.get(e.recipeId);
			return r ? [{ recipe: r, servings: cookedServings(r, e.factor), note: "" }] : [];
		}));
		// only when it opens: later edits to the session don't reset what was typed
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);
	const edit = (i: number, patch: Partial<FinishDraft>) => setDrafts((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));

	const log = async (withNotes: boolean) => {
		if (done.current) return;
		done.current = true;
		const now = Date.now();
		for (const d of drafts)
			await create("cookLog", { recipeId: d.recipe.id, cookedAt: now, servings: d.servings, note: withNotes ? d.note.trim().slice(0, 2000) : "" });
		endSession();
		toast(t("recipe.cook.done"));
	};

	const many = drafts.length > 1;
	return (
		<Dialog open={open} onOpenChange={(o) => !o && void log(false)}>
			<DialogContent size="sm" closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{t("recipe.cook.finishTitle")}</DialogTitle>
					<DialogDescription>{many ? t("recipe.cook.finishDescriptionMany") : t("recipe.cook.finishDescription")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<Stack gap="section">
						{drafts.map((d, i) => {
							const fields = (
								<Stack gap="group">
									<Field label={t("recipe.cook.noteLabel")} htmlFor={`cook-note-${i}`}>
										<Textarea
											id={`cook-note-${i}`}
											rows={4}
											maxLength={2000}
											autoFocus={i === 0}
											placeholder={t("recipe.cook.notePlaceholder")}
											value={d.note}
											onChange={(e) => edit(i, { note: e.target.value })}
										/>
									</Field>
									{d.servings !== null && (
										<Field label={t("recipe.cook.servingsCooked")} htmlFor={`cook-servings-${i}`}>
											<NumberStepper
												aria-label={t("recipe.cook.servingsCooked")}
												value={d.servings}
												min={1}
												max={99}
												onValueChange={(n) => edit(i, { servings: n })}
												format={(n) => t("recipe.servingsCount", { count: n })}
												labels={{ decrease: t("recipe.fewerServings"), increase: t("recipe.moreServings") }}
												className="self-start"
											/>
										</Field>
									)}
								</Stack>
							);
							return many ? (
								<Section key={d.recipe.id} title={d.recipe.title || t("common.untitled")}>
									{fields}
								</Section>
							) : (
								<React.Fragment key={d.recipe.id}>{fields}</React.Fragment>
							);
						})}
					</Stack>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={() => void log(false)}>
						{t("recipe.cook.skip")}
					</Button>
					<Button onClick={() => void log(true)}>
						<IconCheck />
						{t("common.save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/* ------------------------------------------------------------------ several recipes */

function RecipeSwitcher({ entries, current, byId }: { entries: CookEntry[]; current: number; byId: Map<string, Recipe> }) {
	return (
		<div role="tablist" aria-label={t("cook.recipes")} className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1">
			{entries.map((e, i) => {
				const r = byId.get(e.recipeId);
				const total = r ? stepItems(r).length : 0;
				const on = i === current;
				return (
					<span key={e.recipeId} className={cn("flex shrink-0 items-center rounded-full", on ? "bg-paper ring-2 ring-accent" : "bg-tint")}>
						<button type="button" role="tab" aria-selected={on} onClick={() => showRecipe(i)} className="flex h-9 items-center gap-2 rounded-full pr-item pl-1 text-sm font-semibold text-navy">
							<ChipThumb hash={r ? coverHash(r) : null} />
							<span className="max-w-44 truncate">{r?.title ?? t("cook.missing")}</span>
							{total > 0 && <span className="text-muted tabular-nums">{`${Math.min(e.step + 1, total)}/${total}`}</span>}
						</button>
						{on && (
							<button
								type="button"
								onClick={() => removeFromSession(e.recipeId)}
								aria-label={t("cook.removeRecipe", { title: r?.title ?? "" })}
								title={t("cook.removeRecipe", { title: r?.title ?? "" })}
								className="mr-1 grid size-7 place-items-center rounded-full text-muted hover:bg-tint hover:text-navy"
							>
								<IconX className="size-4" />
							</button>
						)}
					</span>
				);
			})}
		</div>
	);
}

function ChipThumb({ hash }: { hash: string | null }) {
	const url = useBlobUrl(hash, "thumb");
	return url ? (
		<img src={url} alt="" className="size-7 rounded-full object-cover" />
	) : (
		<span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-paper text-navy">
			<IconToolsKitchen2 className="size-4" />
		</span>
	);
}

/** «+»: picks another recipe to cook at the same time */
function AddRecipe({ entries }: { entries: CookEntry[] }) {
	const recipes = useRecords("recipe");
	const [open, setOpen] = React.useState(false);
	const inSession = new Set(entries.map((e) => e.recipeId));
	const options = React.useMemo(
		() => recipes.filter((r) => !inSession.has(r.id) && stepItems(r).length > 0).sort((a, b) => compareText(a.title, b.title)),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[recipes, entries],
	);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>
						<Button variant="outline" size="icon-sm" round aria-label={t("cook.addRecipe")}>
							<IconPlus />
						</Button>
					</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent>{t("cook.addRecipeTitle")}</TooltipContent>
			</Tooltip>
			<PopoverContent align="end" className="w-80">
				<Command>
					<CommandInput placeholder={t("cook.searchRecipes")} />
					<CommandList>
						<CommandEmpty>{t("cook.noRecipes")}</CommandEmpty>
						<CommandGroup>
						{options.map((r) => (
							<CommandItem
								key={r.id}
								value={`${r.title} ${r.id}`}
								onSelect={() => {
									addToSession(r.id);
									setOpen(false);
								}}
							>
								<ChipThumb hash={coverHash(r)} />
								<span className="truncate">{r.title || t("common.untitled")}</span>
							</CommandItem>
						))}
						</CommandGroup>
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}

/* ------------------------------------------------------------------ steps list */

function StepsList({ recipe, items, current, onSelect }: { recipe: Recipe; items: { text: string; section: string | null }[]; current: number; onSelect: (n: number) => void }) {
	const [open, setOpen] = React.useState(false);
	const currentRef = React.useRef<HTMLButtonElement>(null);
	React.useEffect(() => {
		if (open) window.requestAnimationFrame(() => currentRef.current?.scrollIntoView({ block: "center" }));
	}, [open]);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>
						<Button variant="outline" size="icon-sm" round aria-label={t("cook.steps")}>
							<IconListNumbers />
						</Button>
					</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent>{t("cook.steps")}</TooltipContent>
			</Tooltip>
			<PopoverContent align="end" className="grid max-h-[60vh] w-96 max-w-[calc(100vw-2rem)] gap-1 overflow-y-auto" aria-label={t("cook.stepsOf", { title: recipe.title })}>
				<ol className="grid gap-1">
					{items.map((it, i) => {
						const header = it.section && (i === 0 || items[i - 1]!.section !== it.section);
						const on = i === current;
						return (
							<li key={i} className="grid gap-1">
								{header && <p className="px-2 pt-2 text-xs font-bold tracking-wide text-muted uppercase">{it.section}</p>}
								<button
									ref={on ? currentRef : undefined}
									type="button"
									aria-current={on ? "step" : undefined}
									onClick={() => {
										onSelect(i);
										setOpen(false);
									}}
									className={cn("flex items-start gap-item rounded-xl p-2 text-left hover:bg-tint", on && "bg-tint")}
								>
									<span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums", on ? "bg-accent text-on-accent" : "bg-tint text-navy")}>{i + 1}</span>
									<span className="text-clamp-3 text-sm text-body">{it.text}</span>
								</button>
							</li>
						);
					})}
				</ol>
			</PopoverContent>
		</Popover>
	);
}

/* ------------------------------------------------------------------ ingredients panel */

/**
 * The ingredients while cooking: this step's or all of them, each with a box to tick it off once it is used (kept
 * with the session), and «Uncheck all» to start over.
 */
function IngredientsPanel({
	recipe,
	lines,
	stepText,
	factor,
	setFactor,
	view,
	checked,
	setChecked,
}: {
	recipe: Recipe;
	lines: string[];
	stepText: string;
	factor: number;
	setFactor: (f: number) => void;
	view: View;
	checked: number[];
	setChecked: (next: number[]) => void;
}) {
	const done = new Set(checked);
	const toggle = (i: number, on: boolean) => setChecked(on ? [...checked.filter((x) => x !== i), i] : checked.filter((x) => x !== i));
	const [scope, setScope] = React.useState<"step" | "all">("step");
	const [scaling, setScaling] = React.useState(false);
	const inStep = React.useMemo(() => new Set(mentionedIngredients(stepText, lines)), [stepText, lines]);
	const visible = lines.map((l, i) => ({ l, i })).filter(({ l, i }) => (scope === "all" ? true : !isSectionLine(l) && inStep.has(i)));
	return (
		<Stack gap="group">
			<div className="flex items-center gap-2">
				<SegmentedChoice
					size="sm"
					aria-label={t("cook.scopeLabel")}
					value={scope}
					onValueChange={(v) => setScope(v as typeof scope)}
					options={[
						{ value: "step", label: t("cook.scopeStep") },
						{ value: "all", label: t("cook.scopeAll") },
					]}
				/>
				<span className="flex-1" />
				{factor !== 1 && <span className="text-sm font-semibold text-muted tabular-nums">×{formatNumber(factor, { maximumFractionDigits: 2 })}</span>}
				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant={scaling ? "primary" : "outline"} size="icon-sm" round aria-pressed={scaling} aria-label={scaling ? t("cook.hideScale") : t("cook.scale")} onClick={() => setScaling((v) => !v)}>
							<IconAdjustmentsHorizontal />
						</Button>
					</TooltipTrigger>
					<TooltipContent>{scaling ? t("cook.hideScale") : t("cook.scale")}</TooltipContent>
				</Tooltip>
			</div>
			{scaling && <ScaleControls base={servingsOf(recipe)} factor={factor} setFactor={setFactor} />}
			{checked.length > 0 && (
				<Button variant="ghost" size="sm" className="self-start" onClick={() => setChecked([])}>
					<IconSquareOff />
					{t("cook.uncheckAll")}
				</Button>
			)}
			{visible.length === 0 ? (
				<p className="text-sm text-muted">{lines.length ? t("cook.noneInStep") : t("cook.noIngredients")}</p>
			) : (
				<ul className="grid">
					{visible.map(({ l, i }) =>
						isSectionLine(l) ? (
							<li key={i} className="pt-group pb-1 text-xs font-bold tracking-wide text-muted uppercase first:pt-0">
								{sectionTitle(l)}
							</li>
						) : (
							<li key={i} className="flex items-center gap-group border-b border-line-soft last:border-0">
								<Checkbox
									checked={done.has(i)}
									onCheckedChange={(on) => toggle(i, on === true)}
									aria-label={done.has(i) ? t("cook.uncheckIngredient", { name: l }) : t("cook.checkIngredient", { name: l })}
								/>
								<span className={cn("min-w-0 flex-1 transition-opacity", done.has(i) && "line-through opacity-50")}>
									<AdjustableLine line={l} factor={view.factor} setFactor={setFactor} highlighted={scope === "all" && inStep.has(i)}>
										<IngredientText line={l} view={view} />
									</AdjustableLine>
								</span>
							</li>
						),
					)}
				</ul>
			)}
		</Stack>
	);
}

