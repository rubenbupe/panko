import * as React from "react";
import {
	IconArrowsShuffle,
	IconChefHat,
	IconClock,
	IconDots,
	IconPencil,
	IconSearch,
	IconTrash,
	IconLayoutGrid,
	IconList,
	IconListCheck,
	IconToolsKitchen2,
	IconUsers,
	IconX,
} from "@tabler/icons-react";
import {
	ActionContextMenu,
	Badge,
	Button,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
	Item,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemMedia,
	ItemTitle,
	Page,
	Section,
	Stack,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
	useIsMobile,
	type MenuActionList,
} from "@panko/ui/react";
import { fold, minutesLabel } from "../core";
import { useRecords } from "../data/store";
import { useSession } from "../data/session";
import { deleteCollection, deleteTag, useCollections, useTags, type Collection, type Tag } from "../data/library";
import { LibraryPicker } from "../parts/LibraryPicker";
import { coverHash, ingredientLines, servingsOf, totalMinutes, type Recipe } from "../data/recipes";
import { useResume } from "../state/cook";
import { FolderGrid, ResumeCard, TagFilter } from "../parts/LibraryExtras";
import { go, href } from "../router";
import { useApp } from "../shell/AppShell";
import { RecipePhotoCard, RecipeThumb, relativeDay } from "../parts/common";
import { TagIcon } from "../parts/tags";
import { LoadMore } from "../parts/LoadMore";
import { AddRecipeMenu } from "../parts/AddRecipeMenu";
import { ScreenBar } from "../parts/ScreenBar";
import { SelectionBar, SelectionMark, useRecipeSelection, type RecipeSelection } from "../parts/RecipeSelection";
import { useRecipeActions } from "../parts/RecipeActions";
import { compareText, t } from "../i18n";
import { heroStyle, markHero, riseIn } from "../motion";

type Sort = "recent" | "title" | "time";

/** Random recipe (library menu and ⌘K): opens one of `list` at random; nothing when it's empty */
export function openRandomRecipe(list: readonly Recipe[]) {
	const r = list[Math.floor(Math.random() * list.length)];
	if (r) go(`recipe/${r.id}`);
}
const PAGE = 120;

const VIEW_KEY = "panko-recipes-view";
const readView = () => {
	try {
		return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
	} catch {
		return "grid";
	}
};

function meta(r: Recipe) {
	const parts: string[] = [];
	const m = totalMinutes(r);
	if (m) parts.push(minutesLabel(m));
	const s = servingsOf(r);
	if (s) parts.push(t("library.recipe.servingsShort", { count: s }));
	return parts;
}

/**
 * the library, like the iPad's content column: what is shown (all, a folder, a smart folder or
 * a tag) is chosen in the sidebar; here only the sort order and grid or list
 */
export function Recipes({ folder, tag, query = "" }: { folder?: string; tag?: string; query?: string }) {
	const { editFolder, editTag } = useApp();
	const mobile = useIsMobile();
	const recipes = useRecords("recipe");
	const session = useSession();
	const cookLog = useRecords("cookLog");
	const folders = useCollections();
	const tags = useTags();
	const [sort, setSort] = React.useState<Sort>("recent");
	const [view, setView] = React.useState<"grid" | "list">(readView);
	const [limit, setLimit] = React.useState(PAGE);
	// in-list filters: tags (AND, like iOS); `query` comes from the ⌘K search's «See all» (?q=) and is
	// matched over title, description and ingredients
	const [tagFilter, setTagFilter] = React.useState<string[]>([]);
	const q = fold(query.trim());
	const resume = useResume();

	const currentTag = tags.find((x) => x.id === tag);
	const currentFolder = folders.find((f) => f.id === folder);
	const known = React.useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
	const scope: { title: string; test: (r: Recipe) => boolean; empty: string } = currentTag
		? { title: currentTag.name, test: (r) => r.tagIds.includes(currentTag.id), empty: t("library.empty.tag") }
		: folder === "unsorted"
				? { title: t("library.nav.unsorted"), test: (r) => !r.collectionIds.some((id) => known.has(id)), empty: t("library.empty.unsorted") }
				: currentFolder
					? { title: currentFolder.name, test: (r) => r.collectionIds.includes(currentFolder.id), empty: t("library.empty.folder") }
					: { title: t("common.recipes"), test: () => true, empty: "" };
	const isAll = !currentTag && !folder;

	const shown = React.useMemo(() => {
		const list = recipes.filter(
			(r) => scope.test(r) && tagFilter.every((id) => r.tagIds.includes(id)) && (!q || fold(`${r.title}\n${r.summary}\n${ingredientLines(r).join("\n")}`).includes(q)),
		);
		const mins = (r: Recipe) => totalMinutes(r) ?? Number.MAX_SAFE_INTEGER;
		return list.sort((a, b) =>
			sort === "title" ? compareText(a.title, b.title) : sort === "time" ? mins(a) - mins(b) || compareText(a.title, b.title) : b.createdAt - a.createdAt,
		);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [recipes, sort, folder, tag, known, currentTag, currentFolder, tagFilter, q]);
	const filtering = tagFilter.length > 0 || !!q;

	const recent = React.useMemo(() => {
		if (!isAll) return [];
		const byId = new Map(recipes.map((r) => [r.id, r]));
		const seen = new Set<string>();
		const out: { recipe: Recipe; cookedAt: number }[] = [];
		for (const c of [...cookLog].sort((a, b) => b.cookedAt - a.cookedAt)) {
			const r = byId.get(c.recipeId);
			if (!r || seen.has(r.id)) continue;
			seen.add(r.id);
			out.push({ recipe: r, cookedAt: c.cookedAt });
			if (out.length === 4) break;
		}
		return out;
	}, [cookLog, recipes, isAll]);

	const visible = React.useMemo(() => shown.slice(0, limit), [shown, limit]);
	const sel = useRecipeSelection(visible);
	const recipeActions = useRecipeActions();
	const menu: RecipeMenu = (r) => recipeActions.actionsFor(r, { open: true });

	const changeView = (v: string) => {
		setView(v as "grid" | "list");
		try {
			window.localStorage.setItem(VIEW_KEY, v);
		} catch {
			/* not remembered */
		}
	};

	if (folder && !isAll && !currentFolder && folder !== "unsorted") return <Missing what={t("library.missing.folder")} />;
	if (tag && !currentTag) return <Missing what={t("library.missing.tag")} />;

	const folderOf = (r: Recipe) => folders.find((f) => r.collectionIds.includes(f.id));
	// the list's «⋯»: select and, as on iOS, rename or delete the folder (or edit or delete the tag) being shown
	type More = { label: string; icon: React.ReactNode; onSelect: () => void; variant?: "destructive"; disabled?: boolean; separate?: boolean };
	const more: More[] = [
		...(recipes.length > 0
			? [
					{ label: t("library.actions.select"), icon: <IconListCheck />, onSelect: () => sel.start(), disabled: shown.length === 0 },
					// a random recipe of what is shown (the folder, tag or all, with the list's filters)
					{ label: t("library.actions.random"), icon: <IconArrowsShuffle />, onSelect: () => openRandomRecipe(shown), disabled: shown.length === 0 },
				]
			: []),
		...(currentFolder
			? [
					{ label: t("library.folder.renameTitle"), icon: <IconPencil />, onSelect: () => editFolder(currentFolder), separate: recipes.length > 0 },
					{ label: t("library.folder.delete"), icon: <IconTrash />, variant: "destructive" as const, onSelect: () => void deleteCollection(currentFolder).then(() => go("recipes")) },
				]
			: []),
		...(currentTag
			? [
					{ label: t("library.tag.edit"), icon: <IconPencil />, onSelect: () => editTag(currentTag), separate: recipes.length > 0 },
					{ label: t("library.tag.delete"), icon: <IconTrash />, variant: "destructive" as const, onSelect: () => void deleteTag(currentTag).then(() => go("recipes")) },
				]
			: []),
	];

	// title row: the filter chip, then one "more" menu (sort, view and the scope's actions) and Add
	const headerActions = (
		<>
			<DropdownMenu>
				<Tooltip>
					<TooltipTrigger asChild>
						<DropdownMenuTrigger asChild>
							<Button variant="outline" size="icon" aria-label={t("common.more")}>
								<IconDots />
							</Button>
						</DropdownMenuTrigger>
					</TooltipTrigger>
					<TooltipContent>{t("common.more")}</TooltipContent>
				</Tooltip>
				<DropdownMenuContent align="end">
					<DropdownMenuLabel>{t("library.sort")}</DropdownMenuLabel>
					<DropdownMenuRadioGroup value={sort} onValueChange={(v) => setSort(v as Sort)}>
						<DropdownMenuRadioItem value="recent">{t("library.sort.recent")}</DropdownMenuRadioItem>
						<DropdownMenuRadioItem value="title">{t("library.sort.title")}</DropdownMenuRadioItem>
						<DropdownMenuRadioItem value="time">{t("library.sort.time")}</DropdownMenuRadioItem>
					</DropdownMenuRadioGroup>
					<DropdownMenuSeparator />
					<DropdownMenuLabel>{t("library.view")}</DropdownMenuLabel>
					<DropdownMenuRadioGroup value={view} onValueChange={(v) => changeView(v as typeof view)}>
						<DropdownMenuRadioItem value="grid">
							<IconLayoutGrid />
							{t("library.view.grid")}
						</DropdownMenuRadioItem>
						<DropdownMenuRadioItem value="list">
							<IconList />
							{t("library.view.list")}
						</DropdownMenuRadioItem>
					</DropdownMenuRadioGroup>
					{more.map((m, i) => (
						<React.Fragment key={m.label + i}>
							{(i === 0 || m.separate) && <DropdownMenuSeparator />}
							<DropdownMenuItem variant={m.variant} disabled={m.disabled} onSelect={m.onSelect}>
								{m.icon}
								{m.label}
							</DropdownMenuItem>
						</React.Fragment>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
			{/* add: as on iOS, a new recipe and, in its menu, the other ways in (and a new folder or tag at the root) */}
			<AddRecipeMenu library={isAll} />
		</>
	);

	return (
		<>
			<ScreenBar>{mobile ? <LibraryPicker title={scope.title} folder={folder} tag={tag} /> : scope.title}</ScreenBar>
			<Page>
				{recipes.length === 0 ? (
					<Empty>
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<IconToolsKitchen2 />
							</EmptyMedia>
							<EmptyTitle>{t("library.empty.title")}</EmptyTitle>
							<EmptyDescription>
								{t("library.empty.body")}{" "}
								{session ? t("library.empty.synced") : t("library.empty.local")}
							</EmptyDescription>
						</EmptyHeader>
						<EmptyContent>
							<AddRecipeMenu library />
						</EmptyContent>
					</Empty>
				) : (
					<>
						{isAll && resume && <ResumeCard resume={resume} recipes={recipes} />}
						{isAll && recent.length > 0 && (
							<Section title={t("library.recent")}>
								<div className="grid grid-cols-2 gap-group md:grid-cols-4">
									{recent.map(({ recipe, cookedAt }, i) => (
										<RecipeCard key={recipe.id} recipe={recipe} cookedAt={cookedAt} menu={menu} slot="recent" index={i} />
									))}
								</div>
							</Section>
						)}

						{isAll && <FolderGrid recipes={recipes} folders={folders} tags={tags} divided={recent.length > 0 || !!resume} />}

						<Section
							id="all-recipes"
							className="library-list"
							divided={isAll}
							title={isAll ? t("library.nav.all") : t("library.recipeCount", { count: shown.length })}
							description={isAll ? t("library.recipeCount", { count: recipes.length }) : undefined}
							actions={
								sel.selecting ? (
									<Stack direction="row" align="center" gap="item">
										<Button variant="outline" size="sm" onClick={sel.allSelected ? sel.none : sel.all} data-testid="select-all">
											{sel.allSelected ? t("common.none") : t("common.all")}
										</Button>
										<Button size="sm" onClick={sel.exit} data-testid="select-done">
											{t("common.done")}
										</Button>
									</Stack>
								) : (
								<Stack direction="row" align="center" gap="item">
									{!isAll && (
										// ds-check-ignore: the library's title row keeps md buttons (the owner's call), like the Add split button beside it
										<Button variant="outline" size="md" asChild className="shrink-0 max-sm:hidden">
											<a href={href("recipes")} aria-label={t("library.removeFilter", { name: scope.title })}>
												{currentTag && <TagIcon color={currentTag.color} />}
												{scope.title}
												<IconX />
											</a>
										</Button>
									)}
									{q && (
										// ds-check-ignore: the library's title row keeps md buttons (the owner's call), like the Add split button beside it
										<Button variant="outline" size="md" asChild className="min-w-0 max-w-48">
											<a href={href(currentTag ? `tag/${currentTag.id}` : folder ? `recipes/${folder}` : "recipes")} aria-label={t("library.filter.clearSearch")}>
												<IconSearch />
												<span className="truncate">{query.trim()}</span>
												<IconX />
											</a>
										</Button>
									)}
									<TagFilter tags={tags} value={tagFilter} onChange={setTagFilter} />
									{headerActions}
								</Stack>
								)
							}
						>
							{shown.length === 0 ? (
								<Empty>
									<EmptyHeader>
										<EmptyMedia variant="icon">
											<IconToolsKitchen2 />
										</EmptyMedia>
										<EmptyTitle>{filtering ? t("library.filter.noMatch") : t("library.empty.scopeTitle")}</EmptyTitle>
										<EmptyDescription>{filtering ? t("library.filter.noMatchHint") : scope.empty}</EmptyDescription>
									</EmptyHeader>
									{filtering && (
										<EmptyContent>
											<Button
												variant="outline"
												onClick={() => {
													setTagFilter([]);
													if (q) go(currentTag ? `tag/${currentTag.id}` : folder ? `recipes/${folder}` : "recipes");
												}}
											>
												{t("library.filter.clear")}
											</Button>
										</EmptyContent>
									)}
								</Empty>
							) : view === "grid" ? (
								<div className="grid grid-cols-2 gap-group sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]">
									{visible.map((r, i) => (
										<RecipeCard key={r.id} recipe={r} sel={sel} menu={menu} slot="all" index={i} />
									))}
								</div>
							) : (
								<ItemGroup>
									{visible.map((r, i) => (
										<RecipeRow key={r.id} recipe={r} folder={folderOf(r)} tags={tags} sel={sel} menu={menu} index={i} />
									))}
								</ItemGroup>
							)}
							{shown.length > limit && <LoadMore onReach={() => setLimit((l) => l + PAGE)} />}
						</Section>
						{/* spacer so the floating bar doesn't cover the last row */}
						{sel.selecting && <div aria-hidden className="h-24 shrink-0" />}
					</>
				)}
			</Page>
			<SelectionBar sel={sel} />
			{recipeActions.dialogs}
		</>
	);
}

function Missing({ what }: { what: string }) {
	return (
		<>
			<ScreenBar>{t("common.recipes")}</ScreenBar>
			<Page>
				<Empty>
					<EmptyHeader>
						<EmptyTitle>{what}</EmptyTitle>
					</EmptyHeader>
					<EmptyContent>
						<Button variant="outline" asChild>
							<a href={href("recipes")}>{t("library.missing.viewAll")}</a>
						</Button>
					</EmptyContent>
				</Empty>
			</Page>
		</>
	);
}

/** a recipe in the grid: its photo filling the card, with the title, servings and time (and when it was cooked) on a blurred caption */
/** in selection mode the card/row acts as a checkbox (role=checkbox) and a click selects instead of opening */
function selectProps(recipe: Recipe, sel: RecipeSelection | undefined, slot: string) {
	const on = !!sel?.selected.has(recipe.id);
	return {
		onClick: (e: React.MouseEvent<HTMLElement>) => {
			sel?.onItemClick(recipe.id, e);
			// opening it: its photo is the one that morphs into the recipe's page
			if (!e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey) markHero(recipe.id, slot, e.currentTarget);
		},
		...(sel?.selecting ? { role: "checkbox", "aria-checked": on, "data-selected": on ? "" : undefined } : {}),
	};
}

/** what a card's or a row's context menu offers: the recipe's own actions (useRecipeActions) */
type RecipeMenu = (recipe: Recipe) => MenuActionList;

function RecipeCard({
	recipe,
	cookedAt,
	sel,
	menu,
	slot,
	index,
}: {
	recipe: Recipe;
	cookedAt?: number;
	sel?: RecipeSelection;
	menu: RecipeMenu;
	/** which grid it is in («recent» or «all»): the same recipe can be in both */
	slot: string;
	index: number;
}) {
	const minutes = totalMinutes(recipe) ?? 0;
	const servings = servingsOf(recipe);
	const on = !!sel?.selected.has(recipe.id);
	const hero = heroStyle(recipe.id, slot);
	const rise = riseIn(index, !!hero);
	return (
		<ActionContextMenu actions={() => menu(recipe)} disabled={sel?.selecting}>
			<a
				href={href(`recipe/${recipe.id}`)}
				className={cn("recipe-tile lift group block", rise.className)}
				style={rise.style}
				data-testid="recipe-card"
				{...selectProps(recipe, sel, slot)}
			>
				<RecipePhotoCard hash={coverHash(recipe)} title={recipe.title} style={hero} className={cn(on && "ring-3 ring-accent ring-offset-2 ring-offset-surface")}>
					{sel?.selecting && <SelectionMark selected={on} className="absolute top-2.5 right-2.5 shadow-card" />}
					<span className="photo-caption">
						<span className="text-clamp-2 text-sm font-bold leading-snug">{recipe.title || t("common.untitled")}</span>
						{(servings > 0 || minutes > 0) && (
							<span className="flex items-center gap-2 text-xs font-semibold opacity-90">
								{servings > 0 && (
									<span className="flex items-center gap-1">
										<IconUsers className="size-3.5" aria-hidden="true" />
										<span aria-hidden="true">{servings}</span>
										<span className="sr-only">{t("library.recipe.servingsShort", { count: servings })}</span>
									</span>
								)}
								{minutes > 0 && (
									<span className="flex items-center gap-1 truncate">
										<IconClock className="size-3.5 shrink-0" aria-hidden="true" />
										{minutesLabel(minutes)}
									</span>
								)}
							</span>
						)}
						{cookedAt && (
							<span className="flex items-center gap-1 truncate text-xs font-semibold opacity-90">
								<IconChefHat className="size-3.5 shrink-0" aria-hidden="true" />
								{t("library.recipe.cooked", { when: relativeDay(cookedAt) })}
							</span>
						)}
					</span>
				</RecipePhotoCard>
			</a>
		</ActionContextMenu>
	);
}

/** a recipe in the list: thumbnail, title and what it's about */
function RecipeRow({ recipe, folder, tags, sel, menu, index }: { recipe: Recipe; folder?: Collection; tags: Tag[]; sel?: RecipeSelection; menu: RecipeMenu; index: number }) {
	const info = meta(recipe);
	const hero = heroStyle(recipe.id, "row");
	const rise = riseIn(index, !!hero, 20);
	if (folder) info.push(folder.name);
	const own = tags.filter((x) => recipe.tagIds.includes(x.id)).slice(0, 2);
	return (
		<ActionContextMenu actions={() => menu(recipe)} disabled={sel?.selecting}>
			<Item asChild>
				<a href={href(`recipe/${recipe.id}`)} data-testid="recipe-row" className={cn("active:scale-99 transition-transform motion-reduce:transition-none", rise.className)} style={rise.style} {...selectProps(recipe, sel, "row")}>
					{sel?.selecting && <SelectionMark selected={sel.selected.has(recipe.id)} />}
					<ItemMedia variant="thumb" data-hero="" style={hero}>
						<RecipeThumb hash={coverHash(recipe)} title={recipe.title} />
					</ItemMedia>
					<ItemContent>
						<ItemTitle>
							{recipe.title || t("common.untitled")}
						</ItemTitle>
						{recipe.summary && <ItemDescription className="truncate">{recipe.summary}</ItemDescription>}
						{info.length > 0 && <span className="text-xs text-muted">{info.join(" · ")}</span>}
					</ItemContent>
					<span className="hidden flex-wrap justify-end gap-1 md:flex">
						{own.map((x) => (
							<Badge key={x.id} size="sm" variant="outline">
								<TagIcon color={x.color} />
								{x.name}
							</Badge>
						))}
					</span>
				</a>
			</Item>
		</ActionContextMenu>
	);
}
