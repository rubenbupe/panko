import * as React from "react";
import { IconFolder, IconFolderQuestion, IconHistory, IconSearch, IconX } from "@tabler/icons-react";
import {
	ActionContextMenu,
	Badge,
	Button,
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupInput,
	Item,
	ItemContent,
	ItemGroup,
	ItemMedia,
	ItemTitle,
	Page,
	Section,
	Stack,
	cn,
} from "@panko/ui/react";
import { fold } from "../core";
import { useRecords } from "../data/store";
import { useCollections, useTags, type Tag } from "../data/library";
import type { Recipe } from "../data/recipes";
import { indexRecipes, resolveScope, scopeOfQuery, searchIndex, searchPath, type Match, type ScopeRef } from "../data/search";
import { clearSearches, rememberSearch, useRecentSearches, useRecentlyOpened } from "../state/recents";
import { ScreenBar } from "../parts/ScreenBar";
import { SearchPhotoCard } from "../parts/SearchPhotoCard";
import { useLibraryCards } from "../parts/DesignCard";
import { TagIcon } from "../parts/tags";
import { LoadMore } from "../parts/LoadMore";
import { useRecipeActions } from "../parts/RecipeActions";
import { href, replace } from "../router";
import { compareText, t } from "../i18n";
import { heroStyle, markHero, riseIn } from "../motion";

const PAGE = 120;
const RECENT_CARDS = 8;
/** how long the typing waits before the address follows it */
const URL_DELAY = 250;

/**
 * #/search?q=…[&folder=<id>|&tag=<id>|&unsorted=1]: the search page, like the apps' Search tab. One field; every
 * recipe that matches (ranked like the ⌘K palette, the matching ingredient on its card), the folders and tags whose
 * name matches as chips above them, and the folder or tag it is limited to as a removable chip. With nothing
 * typed: the recent searches and the recipes opened lately (or, limited to a folder or tag, all of its recipes).
 */
export function Search({ query }: { query?: URLSearchParams }) {
	const recipes = useRecords("recipe");
	const folders = useCollections();
	const tags = useTags();
	const recentSearches = useRecentSearches();
	const recentIds = useRecentlyOpened();
	const recipeActions = useRecipeActions();
	const inputRef = React.useRef<HTMLInputElement>(null);

	const routeText = query?.get("q") ?? "";
	const routeScope = scopeOfQuery(query);
	const routePath = searchPath(routeText, routeScope);
	const [text, setText] = React.useState(routeText);
	const [scopeRef, setScopeRef] = React.useState<ScopeRef | null>(routeScope);
	// the address this page last wrote: another one (a link, the palette's «See all») replaces what is typed
	const written = React.useRef(routePath);
	React.useEffect(() => {
		if (routePath === written.current) return;
		written.current = routePath;
		setText(routeText);
		setScopeRef(routeScope);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [routePath]);

	// the address follows the search (replaced, so Back leaves the page instead of undoing letters)
	React.useEffect(() => {
		const path = searchPath(text, scopeRef);
		if (path === written.current) return;
		const timer = window.setTimeout(() => {
			written.current = path;
			replace(path);
		}, URL_DELAY);
		return () => window.clearTimeout(timer);
	}, [text, scopeRef]);

	// focused when it opens empty (as the apps' Search tab); ⌘K / Ctrl K, the search's shortcut elsewhere, focuses it here
	React.useEffect(() => {
		if (!routeText) inputRef.current?.focus();
		const onKey = (e: KeyboardEvent) => {
			if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				inputRef.current?.focus();
				inputRef.current?.select();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const scope = React.useMemo(() => resolveScope(scopeRef, folders, tags, t("library.nav.unsorted")), [scopeRef, folders, tags]);
	const q = fold(text.trim());
	const pool = React.useMemo(() => (scope ? recipes.filter(scope.test) : recipes), [recipes, scope]);
	const index = React.useMemo(() => indexRecipes(pool), [pool]);
	const matches = React.useMemo<Match[]>(
		() => (q ? searchIndex(index, q) : scope ? [...pool].sort((a, b) => compareText(a.title, b.title)).map((recipe) => ({ recipe, rank: 0 })) : []),
		[index, q, scope, pool],
	);
	const [limit, setLimit] = React.useState(PAGE);
	React.useEffect(() => setLimit(PAGE), [q, scope]);

	// the folders and tags whose name has the text (only when the whole recipe box is searched, as in the palette)
	const places = React.useMemo(() => {
		if (!q || scope) return [];
		const has = (name: string) => fold(name).includes(q);
		return [
			...folders.filter((f) => has(f.name)).map((f) => ({ key: `f:${f.id}`, kind: "folder" as const, name: f.name, path: `recipes/${f.id}`, count: recipes.filter((r) => r.collectionIds.includes(f.id)).length })),
			...tags.filter((x) => has(x.name)).map((x) => ({ key: `t:${x.id}`, kind: "tag" as const, tag: x as Tag, name: x.name, path: `tag/${x.id}`, count: recipes.filter((r) => r.tagIds.includes(x.id)).length })),
		];
	}, [q, scope, folders, tags, recipes]);

	const opened = React.useMemo(() => {
		if (q || scope) return [];
		const byId = new Map(recipes.map((r) => [r.id, r]));
		return recentIds.flatMap((id) => byId.get(id) ?? []).slice(0, RECENT_CARDS);
	}, [q, scope, recipes, recentIds]);

	const dropScope = () => {
		setScopeRef(null);
		inputRef.current?.focus();
	};
	const clearText = () => {
		setText("");
		inputRef.current?.focus();
	};
	const remember = () => {
		if (text.trim()) rememberSearch(text);
	};

	const ref = scope?.ref;
	const scopeTag = ref?.kind === "tag" ? tags.find((x) => x.id === ref.id) : undefined;
	const scopeIcon = scopeTag ? <TagIcon color={scopeTag.color} /> : ref?.kind === "unsorted" ? <IconFolderQuestion /> : <IconFolder />;

	const searching = !!q || !!scope;

	return (
		<>
			<ScreenBar search={false}>{t("common.search")}</ScreenBar>
			<Page>
				<Stack gap="group">
					<form
						role="search"
						onSubmit={(e) => {
							e.preventDefault();
							remember();
							// on a phone, Search closes the keyboard so the results can be seen
							inputRef.current?.blur();
						}}
					>
						<InputGroup size="lg" round>
							<InputGroupAddon>
								<IconSearch aria-hidden="true" />
							</InputGroupAddon>
							<InputGroupInput
								ref={inputRef}
								// text, not search: the browser's own clear button would sit beside ours
								type="text"
								value={text}
								onChange={(e) => setText(e.target.value)}
								placeholder={scope ? t("library.search.scopedPlaceholder") : t("library.search.inputPlaceholder")}
								aria-label={scope ? t("library.search.scopedLabel", { name: scope.label }) : t("library.search.label")}
								autoComplete="off"
								autoCorrect="off"
								spellCheck={false}
								enterKeyHint="search"
								data-testid="search-input"
							/>
							{text && (
								<InputGroupAddon align="inline-end">
									<InputGroupButton size="icon-sm" onClick={clearText} aria-label={t("library.filter.clearSearch")}>
										<IconX />
									</InputGroupButton>
								</InputGroupAddon>
							)}
						</InputGroup>
					</form>

					{(scope || places.length > 0) && (
						<Stack direction="row" align="center" gap="item" className="flex-wrap" aria-label={t("library.search.foldersAndTags")}>
							{scope && (
								<Button variant="outline" size="sm" onClick={dropScope} aria-label={t("library.search.removeScope", { name: scope.label })} data-testid="search-scope">
									{scopeIcon}
									<span className="truncate">{scope.label}</span>
									<IconX />
								</Button>
							)}
							{places.map((p) => (
								<Button key={p.key} variant="outline" size="sm" asChild>
									<a href={href(p.path)}>
										{p.kind === "tag" ? <TagIcon color={p.tag.color} /> : <IconFolder />}
										<span className="truncate">{p.name}</span>
										<Badge size="sm">{p.count}</Badge>
									</a>
								</Button>
							))}
						</Stack>
					)}
				</Stack>

				{searching ? (
					matches.length === 0 ? (
						<Empty>
							<EmptyHeader>
								<EmptyMedia variant="icon">
									<IconSearch />
								</EmptyMedia>
								<EmptyTitle>{q ? t("library.search.noResultsTitle", { query: text.trim() }) : t("library.empty.scopeTitle")}</EmptyTitle>
								<EmptyDescription>{scope && q ? t("library.search.noResultsScoped", { name: scope.label }) : t("library.search.noResultsHint")}</EmptyDescription>
							</EmptyHeader>
							{scope && q && (
								<EmptyContent>
									<Button variant="outline" onClick={dropScope}>
										{t("library.search.searchEverywhere")}
									</Button>
								</EmptyContent>
							)}
						</Empty>
					) : (
						<Section title={t("common.recipes")} description={t("library.recipeCount", { count: matches.length })}>
							<div aria-live="polite" className="sr-only">
								{t("library.recipeCount", { count: matches.length })}
							</div>
							<CardGrid>
								{matches.slice(0, limit).map((m, i) => (
									<ResultCard key={m.recipe.id} recipe={m.recipe} ingredient={m.ingredient} q={q} index={i} onOpen={remember} menu={recipeActions.actionsFor} />
								))}
							</CardGrid>
							{matches.length > limit && <LoadMore onReach={() => setLimit((l) => l + PAGE)} />}
						</Section>
					)
				) : recentSearches.length === 0 && opened.length === 0 ? (
					<Empty>
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<IconSearch />
							</EmptyMedia>
							<EmptyTitle>{t("library.search.startTitle")}</EmptyTitle>
							<EmptyDescription>{t("library.search.startBody")}</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : (
					<>
						{recentSearches.length > 0 && (
							<Section
								title={t("library.search.recentSearches")}
								actions={
									<Button variant="ghost" size="sm" onClick={clearSearches} aria-label={t("library.search.clearRecentLabel")}>
										{t("library.search.clearRecent")}
									</Button>
								}
							>
								<ItemGroup>
									{recentSearches.map((s) => (
										<Item key={s} size="sm" asChild>
											<button
												type="button"
												onClick={() => {
													setText(s);
													inputRef.current?.focus();
												}}
											>
												<ItemMedia>
													<IconHistory className="size-4 text-muted" aria-hidden="true" />
												</ItemMedia>
												<ItemContent>
													<ItemTitle>{s}</ItemTitle>
												</ItemContent>
											</button>
										</Item>
									))}
								</ItemGroup>
							</Section>
						)}
						{opened.length > 0 && (
							<Section title={t("library.search.recentlyOpened")} divided={recentSearches.length > 0}>
								<CardGrid>
									{opened.map((r, i) => (
										<ResultCard key={r.id} recipe={r} q="" index={i} menu={recipeActions.actionsFor} />
									))}
								</CardGrid>
							</Section>
						)}
					</>
				)}
			</Page>
			{recipeActions.dialogs}
		</>
	);
}

function CardGrid({ children }: { children: React.ReactNode }) {
	// the library's grid (the room above designed and aura cards)
	const cards = useLibraryCards();
	return (
		<div className={cn("grid grid-cols-2 gap-group sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]", cards.gridClass)} style={cards.gridStyle}>
			{children}
		</div>
	);
}

/** a result: the search's photo card as a link to the recipe, with the recipe's actions on right click / long press */
function ResultCard({
	recipe,
	ingredient,
	q,
	index,
	onOpen,
	menu,
}: {
	recipe: Recipe;
	ingredient?: string;
	q: string;
	index: number;
	onOpen?: () => void;
	menu: ReturnType<typeof useRecipeActions>["actionsFor"];
}) {
	const hero = heroStyle(recipe.id, "search");
	const rise = riseIn(index, !!hero);
	return (
		<ActionContextMenu actions={() => menu(recipe, { open: true })}>
			<a
				href={href(`recipe/${recipe.id}`)}
				className={cn("recipe-tile lift group block", rise.className)}
				style={rise.style}
				data-testid="search-result"
				onClick={(e) => {
					onOpen?.();
					if (!e.metaKey && !e.ctrlKey && !e.shiftKey) markHero(recipe.id, "search", e.currentTarget);
				}}
			>
				<SearchPhotoCard recipe={recipe} ingredient={ingredient} q={q} style={hero} />
			</a>
		</ActionContextMenu>
	);
}
