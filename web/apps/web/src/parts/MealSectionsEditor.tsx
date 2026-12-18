/**
 * Settings › Plan › Sections: the space's meal sections (docs/ARCHITECTURE.md §4.5), shared by everyone in the recipe
 * book. Rename in place, add, delete (with confirmation; its entries move to «No section») and reorder by dragging the
 * handle or with the up/down buttons.
 */
import * as React from "react";
import { IconArrowDown, IconArrowUp, IconGripVertical, IconPlus, IconTrash } from "@tabler/icons-react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	Button,
	Input,
	cn,
} from "@panko/ui/react";
import { t } from "../i18n";
import {
	MEAL_SECTION_MAX,
	addMealSection,
	deleteMealSection,
	moveMealSection,
	renameMealSection,
	sectionName,
	useMealSections,
	type MealSection,
} from "../data/mealSections";

export function MealSectionsEditor() {
	const sections = useMealSections();
	const [dragging, setDragging] = React.useState<number | null>(null);
	const [over, setOver] = React.useState<number | null>(null);
	const [deleting, setDeleting] = React.useState<MealSection | null>(null);
	const [draft, setDraft] = React.useState("");

	const add = async () => {
		if (!draft.trim()) return;
		await addMealSection(draft);
		setDraft("");
	};
	const endDrag = () => {
		setDragging(null);
		setOver(null);
	};

	return (
		<div className="grid gap-2">
			<ol className="grid gap-1" aria-label={t("settings.meals")}>
				{sections.map((s, i) => {
					const name = sectionName(s);
					return (
						<li
							key={s.id}
							className={cn("flex items-center gap-1 rounded-lg text-sm text-body", dragging === i && "opacity-50", over === i && dragging !== null && dragging !== i && "ring-2 ring-accent")}
							onDragOver={(e) => {
								if (dragging === null) return;
								e.preventDefault();
								setOver(i);
							}}
							onDrop={(e) => {
								e.preventDefault();
								if (dragging !== null && dragging !== i) void moveMealSection(dragging, i);
								endDrag();
							}}
						>
							<span
								draggable
								role="img"
								aria-label={t("settings.meals.drag")}
								title={t("settings.meals.drag")}
								className="flex size-8 shrink-0 cursor-grab items-center justify-center text-muted active:cursor-grabbing max-sm:hidden"
								onDragStart={(e) => {
									e.dataTransfer.effectAllowed = "move";
									e.dataTransfer.setData("text/plain", s.id);
									setDragging(i);
								}}
								onDragEnd={endDrag}
							>
								<IconGripVertical className="size-4" />
							</span>
							<SectionName section={s} />
							<Button variant="ghost" size="icon-sm" aria-label={t("settings.tabs.moveUp", { name })} disabled={i === 0} onClick={() => void moveMealSection(i, i - 1)}>
								<IconArrowUp />
							</Button>
							<Button variant="ghost" size="icon-sm" aria-label={t("settings.tabs.moveDown", { name })} disabled={i === sections.length - 1} onClick={() => void moveMealSection(i, i + 1)}>
								<IconArrowDown />
							</Button>
							<Button variant="ghost" size="icon-sm" aria-label={t("settings.meals.delete", { name })} onClick={() => setDeleting(s)}>
								<IconTrash />
							</Button>
						</li>
					);
				})}
			</ol>
			<form
				className="flex items-center gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					void add();
				}}
			>
				<Input
					aria-label={t("settings.meals.newPlaceholder")}
					placeholder={t("settings.meals.newPlaceholder")}
					value={draft}
					maxLength={MEAL_SECTION_MAX}
					onChange={(e) => setDraft(e.target.value)}
				/>
				<Button type="submit" variant="outline" disabled={!draft.trim()}>
					<IconPlus />
					{t("settings.meals.add")}
				</Button>
			</form>
			<AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{deleting && t("settings.meals.deleteTitle", { name: sectionName(deleting) })}</AlertDialogTitle>
						<AlertDialogDescription>{t("settings.meals.deleteBody")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => {
								if (deleting) void deleteMealSection(deleting);
								setDeleting(null);
							}}
						>
							{t("common.delete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/** the name, edited in place: saved on blur or Enter, Escape undoes; empty restores a built-in's default name */
function SectionName({ section }: { section: MealSection }) {
	const name = sectionName(section);
	const [value, setValue] = React.useState(name);
	React.useEffect(() => setValue(name), [name]);
	const commit = () => {
		if (!value.trim() && !section.builtin) return setValue(name);
		if (value.trim() !== name) void renameMealSection(section, value);
	};
	return (
		<Input
			aria-label={t("settings.meals.name", { name })}
			className="h-8 flex-1"
			value={value}
			maxLength={MEAL_SECTION_MAX}
			placeholder={section.builtin ? t(`settings.meal.${section.builtin}`) : undefined}
			onChange={(e) => setValue(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
				if (e.key === "Escape") {
					setValue(name);
					e.currentTarget.blur();
				}
			}}
		/>
	);
}
