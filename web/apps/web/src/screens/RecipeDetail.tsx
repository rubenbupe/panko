import * as React from "react";
import {
	IconAdjustmentsHorizontal,
	IconChefHat,
	IconClock,
	IconAlarm,
	IconCopy,
	IconDots,
	IconExternalLink,
	IconFlame,
	IconListDetails,
	IconNote,
	IconPencil,
	IconPlayerPlay,
	IconPlus,
	IconStarFilled,
	IconTable,
	IconTemperature,
	IconToolsKitchen2,
	IconUsers,
} from "@tabler/icons-react";
import {
	Badge,
	Button,
	DropdownMenu,
	DropdownMenuActions,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Empty,
	EmptyContent,
	EmptyHeader,
	EmptyTitle,
	Fact,
	Facts,
	Grid,
	Note,
	Page,
	Section,
	SegmentedChoice,
	Split,
	SplitAside,
	Stack,
	Timeline,
	TimelineItem,
	TimelineMarker,
	TimelineTime,
	TimelineTitle,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
} from "@panko/ui/react";
import {
	buildTabular,
	convert,
	displayUnit,
	highlights,
	isSectionLine,
	metricEquivalent,
	minutesLabel,
	parseIngredient,
	parseMinutes,
	scaled,
	sectionTitle,
	timerLabel,
	type QuantityStyle,
	type UnitSystem,
} from "../core";
import { touchViewed, useRecord, useRecords } from "../data/store";
import { useTags } from "../data/library";
import { coverHash, ingredientLines, nutritionToText, servingsOf, sourceHost, stepLines, totalMinutes, type Recipe } from "../data/recipes";
import { href } from "../router";
import { PhotoViewer, RecipeImage, relativeDay, type ViewerPage } from "../parts/common";
import { heroStyle } from "../motion";
import { DetailCutoutCover, useDetailCutout } from "../parts/DetailCutoutCover";
import { formatNumber, t } from "../i18n";
import { TagIcon } from "../parts/tags";
import { AdjustableLine, ScaleControls } from "../parts/Scale";
import { ScreenBar } from "../parts/ScreenBar";
import { copyText, takePendingPrint, useRecipeActions } from "../parts/RecipeActions";
import { TEXT_SIZES, unitOptions, useSettings, type TextSize } from "../state/settings";
import { useWakeLock, wakeLockSupported } from "../state/wakeLock";
import { revealTimer, startTimer, useStepTimerRunning } from "../state/timers";
import { requestNewTimer } from "../shell/TimerDock";
import { startCooking, useResume } from "../state/cook";
import { CookHistorySection, LastCookNote, lastNoted } from "../parts/CookHistory";
import { RecipePrintSheet } from "../parts/RecipePrint";

/* ------------------------------------------------------- how lines show */

export type View = { factor: number; units: UnitSystem; style: QuantityStyle; bold: boolean; equivalent: boolean; notes: boolean };

export function displayLine(line: string, v: View) {
	return convert(scaled(line, v.factor, v.style), v.units, v.style);
}

/** an ingredient line with the quantity highlighted and the metric equivalent */
export function IngredientText({ line, view, muted }: { line: string; view: View; muted?: boolean }) {
	let text = displayLine(line, view);
	if (!view.notes) text = text.replace(/\s*\([^)]*\)/g, "");
	const p = parseIngredient(text);
	const eq = view.equivalent && view.units !== "imperial" ? metricEquivalent(text) : null;
	if (!p.quantityRange) return <>{text}</>;
	const [a, b] = p.quantityRange;
	// the unit goes with the quantity
	const rest = text.slice(b);
	const unitMatch = p.unit ? /^\s*\S+/.exec(rest) : null;
	const qtyEnd = unitMatch && p.unit && displayUnit(p.unit, p.quantity) !== null ? b + unitMatch[0].length : b;
	return (
		<>
			{text.slice(0, a)}
			<span className={cn(view.bold && "font-semibold", !muted && "text-accent-ink")}>{text.slice(a, qtyEnd)}</span>
			{eq && <span className="text-muted"> ({eq})</span>}
			{text.slice(qtyEnd)}
		</>
	);
}

/** a step with ingredients, times and temperatures highlighted (times start a timer) */
export function StepText({
	text,
	lines,
	smart,
	onTimer,
	running,
}: {
	text: string;
	lines: string[];
	smart: boolean;
	onTimer: (seconds: number) => void;
	/** whether the timer of that time is running (the chip then shows it, and pressing it again only reveals it) */
	running?: (seconds: number) => boolean;
}) {
	if (!smart) return <>{text}</>;
	const parts: React.ReactNode[] = [];
	let at = 0;
	for (const [i, h] of highlights(text, lines).entries()) {
		if (h.start < at) continue;
		parts.push(text.slice(at, h.start));
		const value = text.slice(h.start, h.end);
		if (h.kind === "ingredient")
			parts.push(
				// the ingredient's whole line (how much of it) in a tooltip; focusable so the keyboard reaches it too
				<Tooltip key={i}>
					<TooltipTrigger asChild>
						<strong tabIndex={0} className="cursor-help rounded-sm font-semibold text-accent-ink outline-none focus-visible:ring-2 focus-visible:ring-accent">
							{value}
						</strong>
					</TooltipTrigger>
					<TooltipContent>{lines[h.index]}</TooltipContent>
				</Tooltip>,
			);
		else if (h.kind === "duration")
			parts.push(
				<Badge key={i} asChild variant="outline" className={cn("step-timer", running?.(h.seconds) && "step-timer-on")}>
					<button
						type="button"
						data-print="keep"
						onClick={() => onTimer(h.seconds)}
						aria-pressed={running ? running(h.seconds) : undefined}
						aria-label={t("recipe.timerFor", { duration: timerLabel(h.seconds) })}
					>
						<IconClock />
						{value}
					</button>
				</Badge>,
			);
		else
			parts.push(
				<Badge key={i} variant="outline">
					<IconTemperature />
					{value}
				</Badge>,
			);
		at = h.end;
	}
	parts.push(text.slice(at));
	return <>{parts}</>;
}

/* ------------------------------------------------------------- the page */

export function RecipeDetail({ id, cook = false }: { id: string; cook?: boolean }) {
	const recipe = useRecord("recipe", id);
	React.useEffect(() => {
		if (recipe) void touchViewed("recipe", id);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [id, !!recipe]);
	if (!recipe)
		return (
			<>
				<ScreenBar>{t("recipe.title")}</ScreenBar>
				<Page>
					<Empty>
						<EmptyHeader>
							<EmptyTitle>{t("recipe.notFound")}</EmptyTitle>
						</EmptyHeader>
						<EmptyContent>
							<Button variant="outline" asChild>
								<a href={href("recipes")}>{t("recipe.backToRecipes")}</a>
							</Button>
						</EmptyContent>
					</Empty>
				</Page>
			</>
		);
	return <RecipePage recipe={recipe} startCooking={cook} />;
}

function RecipePage({ recipe, startCooking: cookOnOpen }: { recipe: Recipe; startCooking: boolean }) {
	const [settings, setSettings] = useSettings();
	const tags = useTags();
	const cookLog = useRecords("cookLog");
	// Keep screen on (ingredient options): only while this recipe is open
	const [awake, setAwake] = React.useState(false);
	useWakeLock(awake);
	const base = servingsOf(recipe);
	const [factor, setFactor] = React.useState(1);
	const [scaling, setScaling] = React.useState(false);
	const [units, setUnits] = React.useState<UnitSystem>(settings.units);
	const [tabular, setTabular] = React.useState(false);
	const resume = useResume();
	const resumable = !!resume?.entries.some((e) => e.recipeId === recipe.id);
	const recipeActions = useRecipeActions();
	const [photo, setPhoto] = React.useState(0);
	/** the photo viewer's page (null = closed) */
	const [viewing, setViewing] = React.useState<number | null>(null);
	const cutout = useDetailCutout(recipe);
	/** the cut-out cover's dish, the viewer's first page */
	const [dish, setDish] = React.useState<string | null>(null);

	React.useEffect(() => setUnits(settings.units), [settings.units]);

	const view: View = { factor, units, style: settings.quantityStyle, bold: settings.boldQuantity, equivalent: settings.metricEquivalent, notes: settings.showNotes };
	const ingLines = React.useMemo(() => ingredientLines(recipe), [recipe]);
	const steps = React.useMemo(() => stepLines(recipe), [recipe]);
	const itemIdx = ingLines.map((l, i) => (isSectionLine(l) ? -1 : i)).filter((i) => i >= 0);
	const stepCount = steps.filter((l) => !isSectionLine(l)).length;
	const servings = base ? Math.max(1, Math.round(base * factor)) : 0;
	const ownTags = tags.filter((t) => recipe.tagIds.includes(t.id));
	const cooked = cookLog.filter((c) => c.recipeId === recipe.id).sort((a, b) => b.cookedAt - a.cookedAt);
	const lastNote = lastNoted(cooked);
	// a step's timer: started once (pressing its time again shows the running one), and the dock points at it
	const timer = (seconds: number, step: number) => revealTimer(startTimer(seconds, { recipeId: recipe.id, recipeTitle: recipe.title, cover: coverHash(recipe), step }));
	const prep = parseMinutes(recipe.prepTime);
	const cook = parseMinutes(recipe.cookTime);
	const total = totalMinutes(recipe);
	const host = sourceHost(recipe.source);
	const images = recipe.images ?? [];
	const photoHashes = images.length ? images.map((i) => i.hash) : [coverHash(recipe)].filter((h): h is string => !!h);
	const viewerDish = cutout ? dish : null;
	const viewerPages: ViewerPage[] = [...(viewerDish ? [{ dish: viewerDish }] : []), ...photoHashes.map((hash) => ({ hash }))];
	const openViewer = (hash: string, onDish: boolean) =>
		setViewing(onDish && viewerDish ? 0 : Math.max(0, photoHashes.indexOf(hash)) + (viewerDish ? 1 : 0));
	const nutrition = nutritionToText(recipe.nutrition);

	// #/recipe/<id>/cook (Cook from a card's menu) opens cook mode; the address goes back to the recipe's
	React.useEffect(() => {
		if (!cookOnOpen) return;
		if (stepCount) startCooking(recipe.id, factor);
		window.history.replaceState(null, "", href(`recipe/${recipe.id}`));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [cookOnOpen]);

	// opened from a card's Print / PDF: print once the page and its photos are in
	React.useEffect(() => {
		let cancelled = false;
		const timer = window.setTimeout(() => {
			// taken here, not when the effect runs: a re-run effect (strict mode) mustn't lose it
			if (!takePendingPrint(recipe.id)) return;
			const photos = Array.from(document.querySelectorAll<HTMLImageElement>(".print-recipe img, .recipe-sheet img"));
			const loaded = Promise.all(photos.map((img) => img.decode().catch(() => undefined)));
			void Promise.race([loaded, new Promise((r) => window.setTimeout(r, 2000))]).then(() => !cancelled && window.print());
		}, 150);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [recipe.id]);

	return (
		<>
			<ScreenBar heading={false}>{recipe.title}</ScreenBar>
			<Page className="print-recipe">
				{/* the header, as on iPad: the photo next to the title and details */}
				<Grid cols={2} gap="section" className="print-hero items-center">
					<Stack gap="item">
						{(images[photo]?.hash ?? coverHash(recipe)) ? (
							<button type="button" onClick={() => {
								const hash = images[photo]?.hash ?? coverHash(recipe);
								if (hash) openViewer(hash, !!cutout && hash === coverHash(recipe));
							}} aria-label={t("recipe.viewPhoto")} className="group cursor-zoom-in rounded-2xl">
								{/* Cut-out dish mode: the cover is the dish on the library's card design; other photos as they are */}
								{cutout && (images[photo]?.hash ?? coverHash(recipe)) === coverHash(recipe) ? (
									<DetailCutoutCover key={cutout.hash} {...cutout} alt={recipe.title} dishStyle={heroStyle(recipe.id, "page")} onDish={setDish} />
								) : (
									<RecipeImage hash={images[photo]?.hash ?? coverHash(recipe)} title={recipe.title} ratio={4 / 3} alt={recipe.title} size="medium" style={heroStyle(recipe.id, "page")} />
								)}
							</button>
						) : (
							<RecipeImage hash={null} title={recipe.title} ratio={4 / 3} alt={recipe.title} style={heroStyle(recipe.id, "page")} />
						)}
						<PhotoViewer
							pages={viewerPages}
							index={viewing}
							alt={recipe.title}
							onIndex={(i) => {
								setViewing(i);
								// the page follows the viewer's photo (the dish and the cover's photo both show the cover)
								const page = viewerPages[i];
								const n = page && "hash" in page ? images.findIndex((img) => img.hash === page.hash) : -1;
								setPhoto(n >= 0 ? n : 0);
							}}
							onClose={() => setViewing(null)}
						/>
						{images.length > 1 && (
							<div className="flex gap-2 overflow-x-auto" role="tablist" aria-label={t("recipe.photos")}>
								{images.map((img, i) => (
									<button
										key={img.hash}
										type="button"
										role="tab"
										aria-selected={i === photo}
										aria-label={t("recipe.photoN", { n: i + 1 })}
										onClick={() => setPhoto(i)}
										className={cn("w-16 shrink-0 rounded-lg ring-offset-2 ring-offset-paper", i === photo && "ring-2 ring-accent")}
									>
										<RecipeImage hash={img.hash} className="rounded-lg" />
									</button>
								))}
							</div>
						)}
					</Stack>
					<Stack gap="group">
						<h1 className="font-display text-4xl font-extrabold tracking-tight text-navy text-balance">{recipe.title || t("common.untitled")}</h1>
						{recipe.summary && <p className="text-lg leading-relaxed text-body text-pretty">{recipe.summary}</p>}
						{/* as on iOS: a wide «Cook» button and the round buttons next to it */}
						<Stack direction="row" align="center" gap="item">
							<Button round className="flex-1" onClick={() => startCooking(recipe.id, factor)} disabled={!stepCount}>
								<IconChefHat />
								{resumable ? t("cook.keepCooking") : t("recipe.cook")}
							</Button>
							{/* a timer by hand for this recipe (its photo and title go with it), as in the menu on iOS */}
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										variant="outline"
										size="icon"
										round
										aria-label={t("timer.new")}
										onClick={() => requestNewTimer({ recipeId: recipe.id, recipeTitle: recipe.title, cover: coverHash(recipe) })}
									>
										<IconAlarm />
									</Button>
								</TooltipTrigger>
								<TooltipContent>{t("timer.new")}</TooltipContent>
							</Tooltip>
							<DropdownMenu>
								<Tooltip>
									<TooltipTrigger asChild>
										<DropdownMenuTrigger asChild>
											<Button variant="outline" size="icon" round aria-label={t("common.more")}>
												<IconDots />
											</Button>
										</DropdownMenuTrigger>
									</TooltipTrigger>
									<TooltipContent>{t("common.more")}</TooltipContent>
								</Tooltip>
								<DropdownMenuContent align="end">
									<DropdownMenuActions actions={recipeActions.actionsFor(recipe, { factor, servings, leaveOnDelete: true, print: true })} />
								</DropdownMenuContent>
							</DropdownMenu>
						</Stack>
						<Facts columns={4} size="sm" aria-label={t("recipe.timesAndServings")}>
							<Fact icon={<IconUsers />} label={t("recipe.servings")} value={servings ? String(servings) : (recipe.yield?.text ?? "—")} />
							<Fact icon={<IconToolsKitchen2 />} label={t("recipe.prepTime")} value={minutesLabel(prep)} />
							<Fact icon={<IconFlame />} label={t("recipe.cookTime")} value={minutesLabel(cook)} />
							<Fact icon={<IconClock />} label={t("recipe.totalTime")} value={minutesLabel(total)} />
						</Facts>
						<div className="flex flex-wrap items-center gap-x-group gap-y-1 text-sm text-muted">
							{recipe.rating > 0 && (
								<span className="flex items-center gap-0.5 text-accent" aria-label={t("recipe.ratingOf", { n: recipe.rating })}>
									{Array.from({ length: recipe.rating }, (_, i) => (
										<IconStarFilled key={i} className="size-4" aria-hidden="true" />
									))}
								</span>
							)}
							{host &&
								(recipe.source?.url ? (
									<a href={recipe.source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent-ink hover:underline">
										{host}
										<IconExternalLink className="size-3.5" />
									</a>
								) : (
									<span>{host}</span>
								))}
							{recipe.video?.url && (
								<a href={recipe.video.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent-ink hover:underline">
									<IconPlayerPlay className="size-3.5" />
									{t("recipe.video")}
								</a>
							)}
							{cooked[0] && <span>{t("recipe.cookedWhen", { when: relativeDay(cooked[0].cookedAt) })}</span>}
						</div>
					</Stack>
				</Grid>

				{lastNote && <LastCookNote entry={lastNote} />}

				{/* two columns, as on iPad: ingredients next to the steps */}
				<Split from="lg" gap="section" className={DETAIL_TEXT[settings.detailTextSize]}>
					<SplitAside width="two-fifths" sticky>
						<Section
							title={t("recipe.ingredients")}
							actions={
								<Stack direction="row" align="center" gap="item">
									{factor !== 1 && <span className="text-sm font-semibold text-muted tabular-nums">×{formatNumber(factor, { maximumFractionDigits: 2 })}</span>}
									<Button
										variant="outline"
										size="sm"
										aria-expanded={scaling}
										disabled={!itemIdx.length}
										onClick={() => {
											if (scaling) {
												setFactor(1);
												setScaling(false);
											} else setScaling(true);
										}}
									>
										{scaling ? t("recipe.scale.original") : t("recipe.scale.action")}
									</Button>
									<IngredientOptions
										units={units}
										setUnits={setUnits}
										textSize={settings.detailTextSize}
										setTextSize={(v) => setSettings({ detailTextSize: v })}
										awake={awake}
										setAwake={setAwake}
										onCopy={() => void copyText(ingLines.map((l) => (isSectionLine(l) ? l : displayLine(l, view))).join("\n"), t("recipe.ingredientsCopied"))}
									/>
								</Stack>
							}
						>
							{!itemIdx.length ? (
								<p className="text-muted">{t("recipe.noIngredients")}</p>
							) : (
								<Stack>
									{scaling && <ScaleControls base={base} factor={factor} setFactor={setFactor} />}
									<ul className="grid">
										{ingLines.map((line, i) => {
											if (isSectionLine(line))
												return (
													<li key={i} className="pt-group pb-1 text-xs font-bold tracking-wide text-muted uppercase first:pt-0">
														{sectionTitle(line)}
													</li>
												);
											return (
												<li key={i} className="border-b border-line-soft last:border-0">
													{/* one with a quantity: «how much do you have?» scales the recipe to it (the apps' «Adjust») */}
													<AdjustableLine line={line} factor={factor} setFactor={setFactor}>
														<IngredientText line={line} view={view} />
													</AdjustableLine>
												</li>
											);
										})}
									</ul>
								</Stack>
							)}
						</Section>
					</SplitAside>

					<Stack gap="section" className="min-w-0">
						<Section
							title={t("recipe.method")}
							description={stepCount ? [t("recipe.stepCount", { count: stepCount }), total ? minutesLabel(total) : null].filter(Boolean).join(" · ") : undefined}
							actions={
								stepCount > 0 && itemIdx.length > 0 ? (
									<SegmentedChoice
										size="sm"
										aria-label={t("recipe.stepsView")}
										value={tabular ? "table" : "steps"}
										onValueChange={(v) => setTabular(v === "table")}
										options={[
											{ value: "steps", label: t("recipe.viewSteps"), icon: <IconListDetails /> },
											{ value: "table", label: t("recipe.viewTable"), icon: <IconTable /> },
										]}
									/>
								) : undefined
							}
						>
							{!stepCount ? (
								<p className="text-muted">{t("recipe.noSteps")}</p>
							) : tabular ? (
								<TabularView ingredients={ingLines} steps={steps} view={view} />
							) : (
								<StepsList recipeId={recipe.id} steps={steps} lines={ingLines} smart={settings.smartHighlights} onTimer={timer} />
							)}
						</Section>

						{recipe.notes.trim() && (
							<Section divided title={t("recipe.notes")}>
								<Note icon={<IconNote />}>
									<span className="whitespace-pre-line">{recipe.notes}</span>
								</Note>
							</Section>
						)}

						{nutrition && (
							<Section divided title={t("recipe.nutrition")}>
								<p className="whitespace-pre-line text-body">{nutrition}</p>
							</Section>
						)}

						{ownTags.length > 0 && (
							// as in the apps: after notes and nutrition; folders aren't shown in the detail
							<Section divided title={t("recipe.tags")}>
								<div className="flex flex-wrap gap-2">
									{ownTags.map((t) => (
										<Badge key={t.id} asChild variant="outline">
											<a href={href(`tag/${t.id}`)}>
												<TagIcon color={t.color} />
												{t.name}
											</a>
										</Badge>
									))}
								</div>
							</Section>
						)}

						<CookHistorySection cooked={cooked} />

						<Section divided title={t("recipe.activity")} className="no-print">
							<Timeline size="sm" aria-label={t("recipe.activityLabel")}>
								{recipe.updatedAt - recipe.createdAt > 60_000 && (
									<TimelineItem>
										<TimelineMarker>
											<IconPencil />
										</TimelineMarker>
										<TimelineTime dateTime={new Date(recipe.updatedAt).toISOString()}>{relativeDay(recipe.updatedAt)}</TimelineTime>
										<TimelineTitle>{t("recipe.lastModified")}</TimelineTitle>
									</TimelineItem>
								)}
								<TimelineItem>
									<TimelineMarker>
										<IconPlus />
									</TimelineMarker>
									<TimelineTime dateTime={new Date(recipe.createdAt).toISOString()}>{relativeDay(recipe.createdAt)}</TimelineTime>
									<TimelineTitle>{host ? t("recipe.addedFrom", { host }) : t("recipe.added")}</TimelineTitle>
								</TimelineItem>
							</Timeline>
						</Section>
					</Stack>
				</Split>
			</Page>
			{/* what Print / PDF prints (docs/RECIPE-PDF.md) */}
			<RecipePrintSheet recipe={recipe} view={view} servings={servings} />
			{recipeActions.dialogs}
		</>
	);
}

function StepsList({ recipeId, steps, lines, smart, onTimer }: { recipeId: string; steps: string[]; lines: string[]; smart: boolean; onTimer: (s: number, step: number) => void }) {
	const running = useStepTimerRunning(recipeId);
	let n = 0;
	return (
		<ol className="grid gap-section">
			{steps.map((s, i) => {
				if (isSectionLine(s))
					return (
						<li key={i} className="text-xs font-bold tracking-wide text-muted uppercase">
							{sectionTitle(s)}
						</li>
					);
				const step = ++n;
				return (
					<li key={i} className="grid grid-cols-[auto_1fr] gap-x-group">
						<span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-accent font-display font-bold text-on-accent">
							{step}
						</span>
						<p className="self-center leading-relaxed text-body">
							<span className="sr-only">{t("recipe.stepN", { n: step })}: </span>
							<StepText text={s} lines={lines} smart={smart} onTimer={(sec) => onTimer(sec, step)} running={(sec) => running(step, sec)} />
						</p>
					</li>
				);
			})}
		</ol>
	);
}

/** the table view (TabularRecipe): ingredients on the left and each step spanning the ones it uses */
function TabularView({ ingredients, steps, view }: { ingredients: string[]; steps: string[]; view: View }) {
	const tab = React.useMemo(() => buildTabular(ingredients, steps), [ingredients, steps]);
	if (!tab.rows.length) return <p className="text-muted">{t("recipe.tableEmpty")}</p>;
	return (
		<Stack>
			{/* the table is at least as wide as its columns' minimums and scrolls sideways in its own box, which also
			    rounds the corners; the ingredients column stays fixed while the steps scroll (as in the apps), so the
			    grid itself must not clip (overflow-hidden would make it the sticky cells' scroll box) */}
			<div className="w-full min-w-0 overflow-x-auto overscroll-x-contain rounded-xl">
				<div
					className="grid w-full gap-px bg-line text-sm"
					style={{
						gridTemplateColumns: `minmax(9rem, max-content) repeat(${tab.columnCount}, minmax(11rem, 1fr))`,
						minWidth: `calc(9rem + ${tab.columnCount} * (11rem + 1px))`,
					}}
					role="table"
					aria-label={t("recipe.tableLabel")}
				>
					{tab.rows.map((r, i) => (
						<div key={`i${i}`} role="cell" className="sticky left-0 z-10 border-r border-line bg-paper px-item py-2 text-body" style={{ gridRow: i + 1, gridColumn: 1 }}>
							<IngredientText line={ingredients[r.ingredient]!} view={view} />
						</div>
					))}
					{tab.blocks.map((b) => (
						<div
							key={`s${b.step}`}
							role="cell"
							className="flex gap-2 bg-accent-pale px-item py-2 text-body"
							style={{ gridRow: `${b.rows[0] + 1} / ${b.rows[1] + 2}`, gridColumn: `${b.columns[0] + 1} / ${b.columns[1] + 2}` }}
						>
							<span className="font-display font-bold text-accent-ink tabular-nums">{tab.steps[b.step]!.number}</span>
							<span>{tab.steps[b.step]!.text}</span>
						</div>
					))}
				</div>
			</div>
			{tab.unanchoredSteps.length > 0 && (
				<ol className="grid gap-item text-sm text-body">
					{tab.unanchoredSteps.map((s) => (
						<li key={s} className="flex gap-2">
							<span className="font-display font-bold text-accent-ink tabular-nums">{tab.steps[s]!.number}</span>
							{tab.steps[s]!.text}
						</li>
					))}
				</ol>
			)}
			{tab.unused.length > 0 && (
				<p className="text-sm text-muted">
					{t("recipe.notInStep", { list: tab.unused.map((i) => displayLine(ingredients[i]!, view)).join(" · ") })}
				</p>
			)}
		</Stack>
	);
}

/** the recipe's ingredients, steps and notes at each text size (the steps of cook mode's Text size) */
const DETAIL_TEXT: Record<TextSize, string | undefined> = { normal: undefined, large: "text-lg", xlarge: "text-xl" };

/** the «⋯» next to Scale, as in the apps: units, copy, text size, keep screen on */
function IngredientOptions({
	units,
	setUnits,
	onCopy,
	textSize,
	setTextSize,
	awake,
	setAwake,
}: {
	units: UnitSystem;
	setUnits: (u: UnitSystem) => void;
	onCopy: () => void;
	textSize: TextSize;
	setTextSize: (v: TextSize) => void;
	awake: boolean;
	setAwake: (on: boolean) => void;
}) {
	const at = TEXT_SIZES.indexOf(textSize);
	const step = (by: number) => (e: Event) => {
		// the menu stays open to press again
		e.preventDefault();
		const next = TEXT_SIZES[at + by];
		if (next) setTextSize(next);
	};
	return (
		<DropdownMenu>
			<Tooltip>
				<TooltipTrigger asChild>
					<DropdownMenuTrigger asChild>
						<Button variant="outline" size="icon-sm" aria-label={t("recipe.unitsAndOptions")}>
							<IconAdjustmentsHorizontal />
						</Button>
					</DropdownMenuTrigger>
				</TooltipTrigger>
				<TooltipContent>{t("recipe.unitsAndOptions")}</TooltipContent>
			</Tooltip>
			<DropdownMenuContent align="end">
				<DropdownMenuLabel>{t("recipe.units")}</DropdownMenuLabel>
				<DropdownMenuRadioGroup value={units} onValueChange={(v) => setUnits(v as UnitSystem)}>
					{unitOptions().map((o) => (
						<DropdownMenuRadioItem key={o.value} value={o.value}>
							{o.label}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
				<DropdownMenuSeparator />
				<DropdownMenuItem onSelect={onCopy}>
					<IconCopy />
					{t("recipe.copyIngredients")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("settings.textSize")}</DropdownMenuLabel>
				<div className="grid grid-cols-2">
					<DropdownMenuItem disabled={at <= 0} onSelect={step(-1)} aria-label={t("recipe.textSmaller")} className="justify-center font-semibold">
						A−
					</DropdownMenuItem>
					<DropdownMenuItem disabled={at >= TEXT_SIZES.length - 1} onSelect={step(1)} aria-label={t("recipe.textLarger")} className="justify-center text-lg font-semibold">
						A+
					</DropdownMenuItem>
				</div>
				{wakeLockSupported() && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuCheckboxItem checked={awake} onCheckedChange={(on) => setAwake(!!on)} onSelect={(e) => e.preventDefault()}>
							{t("settings.keepScreenOn")}
						</DropdownMenuCheckboxItem>
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}


