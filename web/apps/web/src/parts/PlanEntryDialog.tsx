import * as React from "react";
import { IconCircleCheckFilled, IconClock, IconUsers } from "@tabler/icons-react";
import {
	Button,
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	DatePicker,
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	Grid,
	ItemMedia,
	NumberStepper,
	SegmentedChoice,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Stack,
	Textarea,
	toast,
} from "@panko/ui/react";
import type { Meal } from "../core";
import { restore, update, useRecords } from "../data/store";
import { addNoteToPlan, addRecipeToPlan, dayKey, dayTitle, parseDay, today } from "../data/plan";
import { coverHash, servingsOf, totalMinutes, type Recipe } from "../data/recipes";
import { minutesLabel } from "../core";
import { RecipeThumb } from "./common";
import { bulkAddToPlan } from "../data/bulk";
import { effectiveMeal, mealName, mealSections, sectionName, useMealSections } from "../data/mealSections";
import { compareText, localeTag, t } from "../i18n";
import { datePickerLabels } from "../i18n/ds";

const NONE = "none";

/** a plan entry whose recipe is being changed (it keeps its day and meal) */
export type PlanReplace = { id: string; recipeId: string | null; title: string; servings: number };

/**
 * Add to plan: a recipe (fixed, from its page, or chosen here) or a note, on a day and a meal (or no section).
 * With `replace`, it changes an entry's recipe instead (and its servings), keeping its day and meal.
 */
export function PlanEntryDialog({
	open,
	onOpenChange,
	recipe,
	many,
	day,
	meal,
	replace,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	recipe?: { id: string; title: string; servings: number };
	/** several recipes at once (multi-select): each with its servings */
	many?: Recipe[];
	day?: string;
	meal?: Meal | null;
	replace?: PlanReplace;
}) {
	const recipes = useRecords("recipe");
	const sections = useMealSections();
	const [kind, setKind] = React.useState<"recipe" | "note">("recipe");
	const [date, setDate] = React.useState<Date>(today());
	const [mealId, setMealId] = React.useState<string>(NONE);
	const [servings, setServings] = React.useState(0);
	const [picked, setPicked] = React.useState<string | null>(null);
	const [note, setNote] = React.useState("");

	React.useEffect(() => {
		if (!open) return;
		setKind("recipe");
		setDate(day ? parseDay(day) : today());
		setMealId(effectiveMeal(mealSections(), meal) ?? NONE);
		setServings(recipe?.servings ?? replace?.servings ?? 0);
		setPicked(replace?.recipeId ?? null);
		setNote("");
	}, [open, day, meal, recipe, replace]);

	const chosen = recipe ?? (picked ? recipes.find((r) => r.id === picked) : undefined);
	const sorted = React.useMemo(() => [...recipes].sort((a, b) => compareText(a.title, b.title)), [recipes]);
	const canSave = many ? many.length > 0 : kind === "note" ? note.trim().length > 0 : !!chosen && (!replace || chosen.id !== replace.recipeId || servings !== replace.servings);

	const save = async () => {
		if (replace) {
			if (!chosen) return;
			const before = { recipeId: replace.recipeId, title: replace.title, servings: replace.servings };
			await update("mealPlanEntry", replace.id, { recipeId: chosen.id, title: chosen.title, servings: Math.max(0, Math.round(servings)) });
			onOpenChange(false);
			toast(t("plan.entry.recipeChanged", { title: chosen.title }), {
				// the entry may have been removed meanwhile: bring it back too
				action: { label: t("common.undo"), onClick: () => void update("mealPlanEntry", replace.id, before).then(() => restore("mealPlanEntry", replace.id)) },
			});
			return;
		}
		const key = dayKey(date);
		const m = mealId === NONE ? null : effectiveMeal(sections, mealId);
		if (many) {
			await bulkAddToPlan(many, key, m);
			onOpenChange(false);
			toast(t("plan.entry.recipesAdded", { count: many.length }), { description: `${dayTitle(key)}${m ? ` · ${mealName(sections, m)}` : ""}` });
			return;
		}
		if (kind === "note") await addNoteToPlan(key, m, note);
		else if (chosen) await addRecipeToPlan(chosen, key, m, servings);
		onOpenChange(false);
		toast(kind === "note" ? t("plan.entry.noteAdded") : t("plan.entry.recipeAdded", { title: chosen?.title ?? "" }), { description: `${dayTitle(key)}${m ? ` · ${mealName(sections, m)}` : ""}` });
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{replace ? t("plan.changeRecipe") : t("plan.addToPlan")}</DialogTitle>
					{replace && <DialogDescription>{replace.title}</DialogDescription>}
					{recipe && <DialogDescription>{recipe.title}</DialogDescription>}
					{many && <DialogDescription>{many.length === 1 ? many[0]!.title : t("plan.entry.manyDescription", { count: many.length })}</DialogDescription>}
				</DialogHeader>
				<DialogBody>
					<Stack>
						{!recipe && !many && !replace && (
							<SegmentedChoice
								aria-label={t("plan.entry.whatToAdd")}
								value={kind}
								onValueChange={(v) => setKind(v as "recipe" | "note")}
								options={[
									{ value: "recipe", label: t("plan.entry.recipe") },
									{ value: "note", label: t("plan.entry.note") },
								]}
							/>
						)}
						{!recipe && !many && kind === "recipe" && (
							<Command className="plan-pick">
								<CommandInput placeholder={t("plan.entry.searchRecipe")} />
								<CommandList className="max-h-72">
									<CommandEmpty>{t("plan.entry.noRecipes")}</CommandEmpty>
									<CommandGroup>
									{sorted.map((r) => {
										const on = picked === r.id;
										const n = servingsOf(r);
										const mins = totalMinutes(r) ?? 0;
										return (
											<CommandItem
												key={r.id}
												value={`${r.id} ${r.title}`}
												data-picked={on || undefined}
												aria-selected={on}
												onSelect={() => {
													setPicked(r.id);
													setServings(n);
												}}
											>
												<ItemMedia variant="thumb" className="plan-pick-thumb">
													<RecipeThumb hash={coverHash(r)} title={r.title} />
												</ItemMedia>
												<span className="grid min-w-0 flex-1 gap-0.5">
													<span className="truncate font-semibold">{r.title || t("common.untitled")}</span>
													{(n > 0 || mins > 0) && (
														<span className="flex items-center gap-2 text-xs text-muted">
															{n > 0 && (
																<span className="flex items-center gap-1">
																	<IconUsers className="size-3.5" aria-hidden="true" />
																	{t("plan.servings", { count: n })}
																</span>
															)}
															{mins > 0 && (
																<span className="flex items-center gap-1">
																	<IconClock className="size-3.5" aria-hidden="true" />
																	{minutesLabel(mins)}
																</span>
															)}
														</span>
													)}
												</span>
												{on && <IconCircleCheckFilled className="ml-auto size-5 shrink-0 text-accent" aria-label={t("plan.entry.chosen")} />}
											</CommandItem>
										);
									})}
									</CommandGroup>
								</CommandList>
							</Command>
						)}
						{kind === "note" && (
							<Field label={t("plan.entry.note")} htmlFor="plan-note">
								<Textarea id="plan-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("plan.entry.notePlaceholder")} />
							</Field>
						)}
						{!replace && (
						<Grid cols={2}>
							<Field label={t("plan.entry.day")} htmlFor="plan-day">
								<DatePicker id="plan-day" value={date} onValueChange={(d) => d && setDate(d)} clearable={false} locale={localeTag()} labels={datePickerLabels()} />
							</Field>
							<Field label={t("plan.entry.meal")} htmlFor="plan-meal">
								<Select value={mealId} onValueChange={setMealId}>
									<SelectTrigger id="plan-meal">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value={NONE}>{mealName(sections, null)}</SelectItem>
										{sections.map((m) => (
											<SelectItem key={m.id} value={m.ref}>
												{sectionName(m)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</Field>
						</Grid>
						)}
						{kind === "recipe" && chosen && !many && (
							<Field label={t("plan.entry.servings")} htmlFor="plan-servings">
								<NumberStepper
									aria-label={t("plan.entry.servings")}
									value={servings}
									min={0}
									max={99}
									onValueChange={setServings}
									format={(n) => (n === 0 ? t("plan.entry.recipeServings") : t("plan.servings", { count: n }))}
									labels={{ decrease: t("plan.entry.fewerServings"), increase: t("plan.entry.moreServings") }}
									className="self-start"
								/>
							</Field>
						)}
					</Stack>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={() => onOpenChange(false)}>
						{t("common.cancel")}
					</Button>
					<Button disabled={!canSave} onClick={() => void save()} data-testid="plan-save">
						{replace ? t("plan.entry.change") : t("common.add")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
