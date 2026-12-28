import * as React from "react";
import {
	IconAlarm,
	IconArrowsShuffle,
	IconCalendarWeek,
	IconCompass,
	IconFolder,
	IconFolderQuestion,
	IconHistory,
	IconSearch,
	IconSettings,
	IconShoppingCart,
	IconUser,
	IconX,
} from "@tabler/icons-react";
import { Dialog, DialogBareContent, DialogClose, DialogDescription, DialogTitle, Kbd, KbdGroup, cn } from "@panko/ui/react";
import { useRecords } from "../data/store";
import { useCollections, useTags, type Collection, type Tag } from "../data/library";
import type { Recipe } from "../data/recipes";
import { indexRecipes, resolveScope, scopeOfRoute, searchIndex, searchPath, type Indexed, type ScopeRef } from "../data/search";
import { fold } from "../core";
import { SearchPhotoCard } from "../parts/SearchPhotoCard";
import { useLibraryCards } from "../parts/DesignCard";
import { TagIcon } from "../parts/tags";
import { go, type Route } from "../router";
import { clearSearches, rememberSearch, useRecentSearches, useRecentlyOpened } from "../state/recents";
import { requestNewTimer } from "./TimerDock";
import { openRandomRecipe } from "../screens/Recipes";
import { t } from "../i18n";

const CARDS = 4;
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** one thing that can be chosen, in the order it is shown (the arrows walk this list) */
type Entry =
	| { kind: "recipe"; key: string; recipe: Recipe; ingredient?: string }
	| { kind: "search"; key: string; text: string }
	| { kind: "row"; key: string; icon: React.ReactNode; label: string; count?: number; run: () => void; scope?: Scope };

/**
 * what the search is limited to: the folder or tag whose list it was opened from, or one picked with Tab
 * (data/search.ts, with its icon)
 */
type Scope = { ref: ScopeRef; key: string; label: string; icon: React.ReactNode; path: string; test: (r: Recipe) => boolean };

const folderScope = (f: Collection): Scope => ({ ref: { kind: "folder", id: f.id }, key: `f:${f.id}`, label: f.name, icon: <IconFolder />, path: `recipes/${f.id}`, test: (r) => r.collectionIds.includes(f.id) });
const tagScope = (x: Tag): Scope => ({ ref: { kind: "tag", id: x.id }, key: `t:${x.id}`, label: x.name, icon: <TagIcon color={x.color} />, path: `tag/${x.id}`, test: (r) => r.tagIds.includes(x.id) });

/**
 * ⌘K: a floating search capsule over a card of results (recipes as photo cards, everything else as rows).
 * Opened from a folder or tag list, it searches only that list (a token in the field; ✕ or Backspace on an
 * empty field drops it and searches everything)
 */
export function SearchDialog({ open, onOpenChange, route }: { open: boolean; onOpenChange: (open: boolean) => void; route: Route }) {
	const recipes = useRecords("recipe");
	const cards = useLibraryCards();
	const folders = useCollections();
	const tags = useTags();
	const routeScope = React.useMemo<Scope | null>(() => {
		const found = resolveScope(scopeOfRoute(route), folders, tags, t("library.nav.unsorted"));
		if (!found) return null;
		const ref = found.ref;
		const tag = ref.kind === "tag" ? tags.find((x) => x.id === ref.id) : undefined;
		const icon = tag ? <TagIcon color={tag.color} /> : ref.kind === "unsorted" ? <IconFolderQuestion /> : <IconFolder />;
		return { ...found, icon };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [route.name, route.param, folders, tags]);
	// the scope is taken from the screen each time the search opens; the user may drop it, or pick a folder or
	// tag with Tab while its name is typed
	const [scoped, setScoped] = React.useState(true);
	const [picked, setPicked] = React.useState<Scope | null>(null);
	const scope = picked ?? (scoped ? routeScope : null);
	const recentSearches = useRecentSearches();
	const recentIds = useRecentlyOpened();
	const [query, setQuery] = React.useState("");
	const [active, setActive] = React.useState(0);
	// ←/→ move between the cards only once the arrows are in use (until then they move the caret)
	const [navigating, setNavigating] = React.useState(false);
	const inputRef = React.useRef<HTMLInputElement>(null);
	const listId = React.useId();
	const q = fold(query.trim());

	React.useEffect(() => {
		if (!open) return;
		setQuery("");
		setActive(0);
		setNavigating(false);
		setScoped(true);
		setPicked(null);
	}, [open]);

	/** limits the search to a folder or tag (Tab, or its row's Filter button) */
	const pickScope = (next: Scope) => {
		setPicked(next);
		setQuery("");
		setActive(0);
		setNavigating(false);
		inputRef.current?.focus();
	};

	const dropScope = () => {
		setScoped(false);
		setPicked(null);
		setActive(0);
		setNavigating(false);
		inputRef.current?.focus();
	};

	const index = React.useMemo<Indexed[]>(
		() => (open ? indexRecipes(scope ? recipes.filter(scope.test) : recipes) : []),
		[recipes, open, scope],
	);

	const matches = React.useMemo(() => searchIndex(index, q), [index, q]);

	const close = () => onOpenChange(false);
	const goTo = (path: string) => () => {
		close();
		go(path);
	};

	// what is shown: [section, its entries] in order; the flat list follows it
	const sections = React.useMemo(() => {
		const count = (test: (r: Recipe) => boolean) => recipes.filter(test).length;
		if (!q) {
			const byId = new Map(recipes.map((r) => [r.id, r]));
			let opened = recentIds.flatMap((id) => byId.get(id) ?? []).filter((r) => !scope || scope.test(r)).slice(0, CARDS);
			// within a folder or tag, the empty search previews its recipes (the recently opened ones first)
			if (scope && opened.length < CARDS) {
				const seen = new Set(opened.map((r) => r.id));
				opened = [...opened, ...recipes.filter((r) => scope.test(r) && !seen.has(r.id))].slice(0, CARDS);
			}
			return {
				searches: (scope ? [] : recentSearches).map<Entry>((text) => ({ kind: "search", key: `s:${text}`, text })),
				cards: opened.map<Entry>((recipe) => ({ kind: "recipe", key: `r:${recipe.id}`, recipe })),
				places: [] as Entry[],
				pages: [] as Entry[],
			};
		}
		const has = (label: string) => fold(label).includes(q);
		// Random recipe: one of the scope's recipes (or of all); not offered when there are none
		const pool = scope ? recipes.filter(scope.test) : recipes;
		const random: Extract<Entry, { kind: "row" }>[] = pool.length
			? [
					{
						kind: "row" as const,
						key: "p:random",
						icon: <IconArrowsShuffle />,
						label: t("library.actions.random"),
						run: () => {
							close();
							openRandomRecipe(pool);
						},
					},
				]
			: [];
		// within a folder or tag only its recipes are searched
		if (scope)
			return {
				searches: [] as Entry[],
				cards: matches.slice(0, CARDS).map<Entry>((m) => ({ kind: "recipe", key: `r:${m.recipe.id}`, recipe: m.recipe, ingredient: m.ingredient })),
				places: [] as Entry[],
				pages: random.filter((p) => has(p.label)) as Entry[],
			};
		const places: Entry[] = [
			...folders
				.filter((f) => has(f.name))
				.map<Entry>((f) => ({ kind: "row", key: `f:${f.id}`, icon: <IconFolder />, label: f.name, count: count((r) => r.collectionIds.includes(f.id)), run: goTo(`recipes/${f.id}`), scope: folderScope(f) })),
			...tags
				.filter((x) => has(x.name))
				.map<Entry>((x) => ({ kind: "row", key: `t:${x.id}`, icon: <TagIcon color={x.color} />, label: x.name, count: count((r) => r.tagIds.includes(x.id)), run: goTo(`tag/${x.id}`), scope: tagScope(x) })),
		];
		const pages: Entry[] = [
			...random,
			{ kind: "row" as const, key: "p:plan", icon: <IconCalendarWeek />, label: t("common.plan"), run: goTo("plan") },
			{ kind: "row" as const, key: "p:shopping", icon: <IconShoppingCart />, label: t("library.search.shoppingList"), run: goTo("shopping") },
			{ kind: "row" as const, key: "p:discover", icon: <IconCompass />, label: t("common.discover"), run: goTo("discover") },
			{ kind: "row" as const, key: "p:account", icon: <IconUser />, label: t("common.account"), run: goTo("account") },
			{ kind: "row" as const, key: "p:settings", icon: <IconSettings />, label: t("common.settings"), run: goTo("settings") },
			{
				kind: "row" as const,
				key: "p:timer",
				icon: <IconAlarm />,
				label: t("timer.new"),
				run: () => {
					close();
					requestNewTimer();
				},
			},
		].filter((p) => has(p.label));
		return {
			searches: [] as Entry[],
			cards: matches.slice(0, CARDS).map<Entry>((m) => ({ kind: "recipe", key: `r:${m.recipe.id}`, recipe: m.recipe, ingredient: m.ingredient })),
			places,
			pages,
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [q, recipes, folders, tags, matches, recentSearches, recentIds, scope]);

	const pages = sections.pages;
	const entries = React.useMemo(() => [...sections.searches, ...sections.cards, ...sections.places, ...sections.pages], [sections]);
	const current = Math.min(active, entries.length - 1);
	const optionId = (i: number) => `${listId}-${i}`;

	// the chosen one stays in view
	React.useEffect(() => {
		if (current >= 0) document.getElementById(optionId(current))?.scrollIntoView({ block: "nearest" });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [current]);

	const choose = (entry: Entry, cook = false) => {
		if (entry.kind === "search") {
			setQuery(entry.text);
			setActive(0);
			setNavigating(false);
			inputRef.current?.focus();
			return;
		}
		if (query.trim()) rememberSearch(query);
		if (entry.kind === "recipe") {
			close();
			go(cook ? `recipe/${entry.recipe.id}/cook` : `recipe/${entry.recipe.id}`);
		} else entry.run();
	};

	const seeAll = () => {
		const text = query.trim();
		if (text) rememberSearch(query);
		close();
		// the search page with every match (or, with nothing typed, the folder or tag's own list)
		go(text ? searchPath(text, scope?.ref ?? null) : (scope?.path ?? "recipes"));
	};

	// what Tab would filter by: the chosen folder or tag, else the first one listed
	const scopeOf = (x: Entry | undefined) => (x?.kind === "row" ? x.scope : undefined);
	const tabTarget = scopeOf(entries[current]) ?? sections.places.map(scopeOf).find(Boolean);

	const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.nativeEvent.isComposing) return;
		if (e.key === "Backspace" && scope && !query && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
			e.preventDefault();
			dropScope();
			return;
		}
		// Tab turns the folder or tag being typed (the chosen row, else the first) into the search's scope
		if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
			const next = tabTarget;
			if (next) {
				e.preventDefault();
				pickScope(next);
			}
			return;
		}
		if (entries.length === 0) return;
		const n = entries.length;
		const at = Math.max(current, 0);
		const move = (to: number) => {
			e.preventDefault();
			setNavigating(true);
			setActive(to);
		};
		if (e.key === "ArrowDown") move((at + 1) % n);
		else if (e.key === "ArrowUp") move((at - 1 + n) % n);
		else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && navigating && entries[at]?.kind === "recipe") {
			const to = at + (e.key === "ArrowRight" ? 1 : -1);
			if (entries[to]?.kind === "recipe") move(to);
			else e.preventDefault();
		} else if (e.key === "Enter") {
			e.preventDefault();
			const entry = entries[at];
			if (entry) choose(entry, e.metaKey || e.ctrlKey);
		}
	};

	// the option props of entry i (the input owns the focus; the list follows it with aria-activedescendant)
	let i = -1;
	const option = (entry: Entry): OptionProps => {
		i += 1;
		const at = i;
		return {
			id: optionId(at),
			role: "option",
			"aria-selected": at === current,
			onMouseMove: () => at !== current && setActive(at),
			onMouseDown: (e: React.MouseEvent) => e.preventDefault(), // the input keeps the focus
			onClick: (e: React.MouseEvent) => choose(entry, e.metaKey || e.ctrlKey),
		};
	};

	const hasResults = entries.length > 0;
	const showCard = hasResults || !!q;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogBareContent
				className="search-palette"
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					inputRef.current?.focus();
				}}
			>
				<DialogTitle className="sr-only">{t("library.search.label")}</DialogTitle>
				<DialogDescription className="sr-only">{t("library.search.description")}</DialogDescription>

				<div className="search-capsule">
					<IconSearch className="size-6 shrink-0 text-muted" stroke={2.25} aria-hidden="true" />
					{scope && (
						<span className="search-scope" key={scope.key}>
							<span className="search-scope-icon" aria-hidden="true">
								{scope.icon}
							</span>
							<span className="truncate">{scope.label}</span>
							<button type="button" className="search-scope-remove" onClick={dropScope} aria-label={t("library.search.removeScope", { name: scope.label })}>
								<IconX aria-hidden="true" />
							</button>
						</span>
					)}
					<input
						ref={inputRef}
						className="search-capsule-input"
						value={query}
						onChange={(e) => {
							setQuery(e.target.value);
							setActive(0);
							setNavigating(false);
						}}
						onKeyDown={onKeyDown}
						placeholder={scope ? t("library.search.scopedPlaceholder") : t("library.search.inputPlaceholder")}
						aria-label={scope ? t("library.search.scopedLabel", { name: scope.label }) : t("library.search.label")}
						role="combobox"
						aria-expanded={hasResults}
						aria-controls={listId}
						aria-autocomplete="list"
						aria-activedescendant={hasResults && current >= 0 ? optionId(current) : undefined}
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						enterKeyHint="go"
					/>
					{q && (
						<span className="shrink-0 text-sm font-medium text-muted tabular-nums" aria-live="polite">
							{t("library.recipeCount", { count: matches.length })}
						</span>
					)}
					<DialogClose className="search-capsule-esc" aria-label={t("common.close")}>
						<Kbd>esc</Kbd>
					</DialogClose>
				</div>

				{showCard && (
					<div className="search-results">
						<div className="search-results-body" id={listId} role="listbox" aria-label={t("library.search.description")}>
							{!hasResults && <p className="search-empty">{t("library.search.empty")}</p>}

							{sections.searches.length > 0 && (
								<SearchSection
									title={t("library.search.recentSearches")}
									action={
										<button type="button" className="search-link search-link-quiet" onClick={clearSearches} aria-label={t("library.search.clearRecentLabel")}>
											{t("library.search.clearRecent")}
										</button>
									}
								>
									{sections.searches.map((entry) => (
										<div key={entry.key} className="search-row" {...option(entry)}>
											<IconHistory className="search-row-icon" aria-hidden="true" />
											<span className="search-row-label">{entry.kind === "search" && entry.text}</span>
										</div>
									))}
								</SearchSection>
							)}

							{sections.cards.length > 0 && (
								<>
									{sections.searches.length > 0 && <hr className="search-rule" />}
									<SearchSection
										title={q || scope ? t("common.recipes") : t("library.search.recentlyOpened")}
										action={
											q || scope ? (
												<button type="button" className="search-link" onClick={seeAll}>
													{t("library.search.seeAll", { count: q ? matches.length : index.length })}
												</button>
											) : undefined
										}
									>
										<div className={cn("search-cards", cards.gridClass)} style={cards.gridStyle}>
											{sections.cards.map((entry) =>
												entry.kind === "recipe" ? (
													<SearchCard key={entry.key} recipe={entry.recipe} ingredient={entry.ingredient} q={q} selected={option(entry)} />
												) : null,
											)}
										</div>
									</SearchSection>
								</>
							)}

							{sections.places.length > 0 && (
								<>
									{sections.cards.length > 0 && <hr className="search-rule" />}
									<SearchSection title={t("library.search.foldersAndTags")}>
										{sections.places.map((entry) => (entry.kind === "row" ? <SearchRow key={entry.key} entry={entry} props={option(entry)} tab={entry.scope === tabTarget} onFilter={pickScope} /> : null))}
									</SearchSection>
								</>
							)}

							{pages.length > 0 && (
								<>
									{(sections.cards.length > 0 || sections.places.length > 0) && <hr className="search-rule" />}
									<SearchSection title={t("library.search.goTo")}>
										{pages.map((entry) => (entry.kind === "row" ? <SearchRow key={entry.key} entry={entry} props={option(entry)} /> : null))}
									</SearchSection>
								</>
							)}
						</div>

						{hasResults && (
							<div className="search-footer" aria-label={t("library.search.keys")}>
								<span className="search-hint">
									<Kbd>↵</Kbd>
									{t("library.search.hintOpen")}
								</span>
								<span className="search-hint">
									<KbdGroup>
										<Kbd>{isMac ? "⌘" : "Ctrl"}</Kbd>
										<Kbd>↵</Kbd>
									</KbdGroup>
									{t("library.search.hintCook")}
								</span>
								<span className="search-hint">
									<KbdGroup>
										<Kbd>↑</Kbd>
										<Kbd>↓</Kbd>
									</KbdGroup>
									{t("library.search.hintMove")}
								</span>
							</div>
						)}
					</div>
				)}
			</DialogBareContent>
		</Dialog>
	);
}

function SearchSection({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
	const id = React.useId();
	return (
		<div role="group" aria-labelledby={id} className="search-section">
			<div className="search-section-head" role="presentation">
				<span id={id}>{title}</span>
				{action}
			</div>
			{children}
		</div>
	);
}

type OptionProps = {
	id: string;
	role: "option";
	"aria-selected": boolean;
	onMouseMove: () => void;
	onMouseDown: (e: React.MouseEvent) => void;
	onClick: (e: React.MouseEvent) => void;
};

function SearchRow({ entry, props, tab, onFilter }: { entry: Extract<Entry, { kind: "row" }>; props: OptionProps; tab?: boolean; onFilter?: (scope: Scope) => void }) {
	const scope = entry.scope;
	return (
		<div className="search-row" {...props}>
			<span className="search-row-icon" aria-hidden="true">
				{entry.icon}
			</span>
			<span className="search-row-label">{entry.label}</span>
			{scope && onFilter && (
				<button
					type="button"
					tabIndex={-1}
					className="search-row-filter"
					// the input keeps the focus; the row itself is not opened
					onMouseDown={(e) => e.preventDefault()}
					onClick={(e) => {
						e.stopPropagation();
						onFilter(scope);
					}}
					aria-label={t("library.search.hintFilterBy", { name: entry.label })}
				>
					{tab && <Kbd>Tab</Kbd>}
					{t("library.search.filter")}
				</button>
			)}
			{entry.count !== undefined && <span className="search-row-count">{t("library.recipeCount", { count: entry.count })}</span>}
		</div>
	);
}

/** a recipe of the palette: the search's photo card, chosen with the arrows */
function SearchCard({ recipe, ingredient, q, selected }: { recipe: Recipe; ingredient?: string; q: string; selected: OptionProps }) {
	return (
		<div className="recipe-tile search-card group block" {...selected}>
			<SearchPhotoCard recipe={recipe} ingredient={ingredient} q={q} className={cn(selected["aria-selected"] && "ring-3 ring-accent ring-offset-2 ring-offset-paper")} />
		</div>
	);
}
