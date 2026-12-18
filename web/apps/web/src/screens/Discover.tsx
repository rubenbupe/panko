import * as React from "react";
import {
	IconBook,
	IconBookmark,
	IconBookmarkFilled,
	IconClock,
	IconCompass,
	IconDots,
	IconEye,
	IconEyeOff,
	IconExternalLink,
	IconPlus,
	IconRefresh,
	IconRss,
	IconTrash,
} from "@tabler/icons-react";
import {
	ActionContextMenu,
	Alert,
	AlertDescription,
	Badge,
	Button,
	Dialog,
	DialogBody,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DropdownMenu,
	DropdownMenuActions,
	DropdownMenuContent,
	DropdownMenuTrigger,
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
	Field,
	Input,
	Item,
	ItemActions,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemMedia,
	ItemTitle,
	Label,
	Page,
	Section,
	Skeleton,
	Spinner,
	cn,
	Stack,
	Switch,
	Tabs,
	TabsList,
	TabsTrigger,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	toast,
	type MenuActionList,
} from "@panko/ui/react";
import { minutesLabel, parseMinutes } from "../core";
import { errorMessage } from "../data/api";
import {
	SUGGESTED_FEEDS,
	cachedItems,
	fetchItems,
	importItem,
	itemHost,
	itemPreview,
	localStates,
	resolveFeed,
	setItemState,
	subscribe,
	type FeedItem,
	type FeedPreview,
	type ItemFilter,
	type ResolvedFeed,
} from "../data/discover";
import { importUnits, jobError, watchImport } from "../data/imports";
import { aiVisible, canWrite, useActiveSpace, useSession } from "../data/session";
import { remove, useRecords, useStoreVersion, type Rec } from "../data/store";
import { RecipeArt, relativeDay } from "../parts/common";
import { ScreenBar } from "../parts/ScreenBar";
import { SignInPrompt } from "../parts/SignInPrompt";
import { DiscoverReader } from "../parts/DiscoverReader";
import { LoadMore } from "../parts/LoadMore";
import { href } from "../router";
import { useSettings } from "../state/settings";
import { contentLang, t, upperFirst } from "../i18n";
import { riseIn } from "../motion";

type Feed = Rec<"feed">;
const tabs = (): { id: ItemFilter; label: string }[] => [
	{ id: "visible", label: t("discover.tab.new") },
	{ id: "saved", label: t("discover.tab.saved") },
	{ id: "hidden", label: t("discover.tab.hidden") },
];

/**
 * Discover: recipe blogs the server follows for you (AR §10). Posts come from the server (and are stored
 * for offline viewing); read/saved/hidden syncs in your personal space; «Save» imports the recipe.
 */
export function Discover() {
	const session = useSession();
	const space = useActiveSpace();
	if (!session || !space)
		return (
			<>
				<ScreenBar>{t("common.discover")}</ScreenBar>
				<Page>
					{session ? (
						<SignInPrompt title={t("discover.chooseSpace")} description={t("discover.chooseSpace.description")} />
					) : (
						<SignInPrompt title={t("discover.signIn")} description={t("discover.signIn.description")} />
					)}
				</Page>
			</>
		);
	return <DiscoverFeed spaceId={space.id} writable={canWrite(space)} />;
}

function DiscoverFeed({ spaceId, writable }: { spaceId: string; writable: boolean }) {
	const feeds = useRecords("feed");
	const [tab, setTab] = React.useState<ItemFilter>("visible");
	const [onlyRecipes, setOnlyRecipes] = React.useState(true);
	const [items, setItems] = React.useState<FeedItem[]>([]);
	const [cursor, setCursor] = React.useState<string | null>(null);
	const [loading, setLoading] = React.useState(true);
	const [offline, setOffline] = React.useState(false);
	const [updatedAt, setUpdatedAt] = React.useState<number | null>(null);
	const [manage, setManage] = React.useState(false);
	// the server's verdict per post (is it a recipe? its photo, title and time): missing until it answers
	const [previews, setPreviews] = React.useState<Map<string, FeedPreview | null>>(() => new Map());
	const storeVersion = useStoreVersion();

	// refreshes when the space, the tab or a subscription changes (the server writes its state once resolved)
	const feedsKey = feeds.map((f) => `${f.id}:${f.sourceId ?? ""}:${f.status}`).sort().join("|");
	const load = React.useCallback(async () => {
		setLoading(true);
		try {
			const res = await fetchItems(spaceId, tab);
			setItems(res.items);
			setCursor(res.nextCursor);
			setOffline(false);
			setUpdatedAt(Date.now());
		} catch {
			setItems(await cachedItems(spaceId, tab));
			setCursor(null);
			setOffline(true);
		} finally {
			setLoading(false);
		}
	}, [spaceId, tab]);
	React.useEffect(() => {
		void cachedItems(spaceId, tab).then((c) => c.length && setItems((cur) => (cur.length ? cur : c)));
	}, [spaceId, tab]);
	React.useEffect(() => {
		void load();
	}, [load, feedsKey]);
	// asks the server about every post listed (a few at a time, cached: data/discover.ts itemPreview)
	React.useEffect(() => {
		let live = true;
		for (const i of items)
			void itemPreview(i.id).then((p) => live && setPreviews((cur) => (cur.has(i.id) && cur.get(i.id) === p ? cur : new Map(cur).set(i.id, p))));
		return () => {
			live = false;
		};
	}, [items]);

	// the next page, when the end of the grid comes near (parts/LoadMore); a failure is told once and retried on the
	// next approach
	const [loadingMore, setLoadingMore] = React.useState(false);
	const failedMore = React.useRef(false);
	const more = async () => {
		if (!cursor || loadingMore) return;
		setLoadingMore(true);
		const res = await fetchItems(spaceId, tab, cursor).catch(() => null);
		setLoadingMore(false);
		if (!res) {
			if (!failedMore.current) toast(t("discover.loadMoreFailed"));
			failedMore.current = true;
			return false;
		}
		failedMore.current = false;
		setItems((cur) => {
			const seen = new Set(cur.map((c) => c.id));
			return [...cur, ...res.items.filter((i) => !seen.has(i.id))];
		});
		setCursor(res.nextCursor);
	};

	// local state (offline-first) over the server's
	const states = React.useMemo(() => localStates(), [storeVersion]);
	const withState = items.map((i) => ({ ...i, state: states.get(i.id) ?? i.state }));
	const inTab = withState.filter((i) => (tab === "visible" ? !i.state.hidden : tab === "hidden" ? i.state.hidden : i.state.saved));
	// «Only recipes»: a post shows once the server says it is a recipe (a saved one always does); one whose check
	// failed shows too rather than vanish
	const unchecked = inTab.filter((i) => !previews.has(i.id)).length;
	const shown = onlyRecipes ? inTab.filter((i) => i.state.saved || (previews.has(i.id) && previews.get(i.id)?.isRecipe !== false)) : inTab;
	const pending = feeds.filter((f) => f.status === "pending" || !f.sourceId);
	const searching = onlyRecipes && unchecked > 0;

	return (
		<>
			<ScreenBar>{t("common.discover")}</ScreenBar>
			<Page>
				{feeds.length === 0 ? (
					<Empty>
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<IconCompass />
							</EmptyMedia>
							<EmptyTitle>{t("discover.empty.title")}</EmptyTitle>
							<EmptyDescription>{writable ? t("discover.empty.pick") : t("discover.empty.description")}</EmptyDescription>
						</EmptyHeader>
						{writable && (
							<EmptyContent>
								<SuggestedFeeds feeds={feeds} />
								<Button onClick={() => setManage(true)}>
									<IconPlus />
									{t("discover.addOther")}
								</Button>
							</EmptyContent>
						)}
					</Empty>
				) : (
					<Section
						title={
							<Tabs value={tab} onValueChange={(v) => setTab(v as ItemFilter)}>
								<TabsList variant="line" aria-label={t("discover.tabs")}>
									{tabs().map((x) => (
										<TabsTrigger key={x.id} value={x.id}>
											{x.label}
										</TabsTrigger>
									))}
								</TabsList>
							</Tabs>
						}
						actions={
							<>
								<span className="flex items-center gap-2">
									<Switch id="only-recipes" checked={onlyRecipes} onCheckedChange={setOnlyRecipes} />
									<Label htmlFor="only-recipes">{t("discover.onlyRecipes")}</Label>
								</span>
								<Tooltip>
									<TooltipTrigger asChild>
										<Button variant="outline" size="icon-sm" aria-label={t("discover.refresh")} disabled={loading} onClick={() => void load()}>
											{loading ? <Spinner /> : <IconRefresh />}
										</Button>
									</TooltipTrigger>
									<TooltipContent>{t("discover.refresh")}</TooltipContent>
								</Tooltip>
								<Tooltip>
									<TooltipTrigger asChild>
										<Button variant="outline" aria-label={t("discover.feeds.title")} onClick={() => setManage(true)}>
											<IconRss />
											{/* on mobile just the icon: the tab row has no room for more */}
											<span className="max-sm:sr-only">{t("discover.blogs")}</span>
										</Button>
									</TooltipTrigger>
									<TooltipContent>{t("discover.feeds.title")}</TooltipContent>
								</Tooltip>
							</>
						}
					>
						{offline && (
							<Alert variant="warning">
								<AlertDescription>{t("discover.offline")}</AlertDescription>
							</Alert>
						)}
						{(pending.length > 0 || (searching && shown.length > 0)) && (
							<p className="flex items-center gap-2 text-sm text-muted" role="status">
								<Spinner className="size-4" />
								{pending.length === 1
									? t("discover.readingOne", { name: pending[0]!.title || pending[0]!.url })
									: pending.length > 1
										? t("discover.readingMany", { count: pending.length })
										: t("discover.searchingMore", { count: unchecked })}
							</p>
						)}
						{shown.length === 0 && (loading || searching) ? (
							!loading && searching ? (
								<Empty>
									<EmptyHeader>
										<EmptyMedia variant="icon">
											<Spinner />
										</EmptyMedia>
										<EmptyTitle>{t("discover.searching")}</EmptyTitle>
										<EmptyDescription>{t("discover.checkingCount", { count: unchecked })}</EmptyDescription>
									</EmptyHeader>
								</Empty>
							) : (
								<PostGridSkeleton />
							)
						) : shown.length === 0 ? (
							<Empty>
								<EmptyHeader>
									<EmptyTitle>
										{tab === "saved"
											? t("discover.none.saved")
											: tab === "hidden"
												? t("discover.none.hidden")
												: onlyRecipes && inTab.length > 0
													? t("discover.none.recipes")
													: t("discover.none.new")}
									</EmptyTitle>
									{tab === "visible" && onlyRecipes && inTab.length > 0 && <EmptyDescription>{t("discover.none.recipesHint")}</EmptyDescription>}
								</EmptyHeader>
								{tab === "visible" && (
									<EmptyContent>
										<Button variant="outline" onClick={() => void load()}>
											<IconRefresh />
											{t("discover.refresh")}
										</Button>
									</EmptyContent>
								)}
							</Empty>
						) : (
							<div className="discover-grid">
								{shown.map((i, n) => (
									<PostCard key={i.id} item={i} preview={previews.get(i.id)} spaceId={spaceId} writable={writable} index={n} />
								))}
							</div>
						)}
						{cursor && shown.length > 0 && !offline && <LoadMore onReach={more} busy={loadingMore} />}
						{updatedAt && !offline && <p className="text-center text-xs text-muted">{t("discover.updated", { when: relativeDay(updatedAt) })}</p>}
					</Section>
				)}
			</Page>
			<FeedsDialog open={manage} onClose={() => setManage(false)} feeds={feeds} writable={writable} />
		</>
	);
}

/** the feed's grid while its first posts load: the same cards, as placeholders */
function PostGridSkeleton() {
	return (
		<div className="discover-grid" role="status" aria-label={t("common.loading")}>
			{Array.from({ length: 6 }, (_, i) => (
				// the block is taller than the card: the card clips it to its shape
				<span key={i} className="photo-card discover-card">
					<Skeleton shape="block" size="lg" />
				</span>
			))}
		</div>
	);
}

/** the blog's favicon (https://<host>/favicon.ico) or, if it has none, its initial */
function BlogIcon({ name, host }: { name: string; host: string | null }) {
	const [broken, setBroken] = React.useState(false);
	if (host && !broken) return <img src={`https://${host}/favicon.ico`} alt="" aria-hidden="true" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="blog-icon" />;
	return (
		<span aria-hidden="true" className="blog-icon" data-initial="">
			{upperFirst(name.trim()[0] ?? "·")}
		</span>
	);
}

/**
 * A post (DiscoverRecipeCard on iOS), in the library cards' language: the photo fills the card, the blog it comes
 * from (favicon and name) on glass at the top, and a frosted panel at the bottom with the title, the time and how
 * long ago it was published. A recipe opens in the reader, anything else in the blog; its actions are in «⋯» and
 * in the context menu.
 */
function PostCard({ item, preview, spaceId, writable, index }: { item: FeedItem; preview: FeedPreview | null | undefined; spaceId: string; writable: boolean; index: number }) {
	const rise = riseIn(index);
	const [settings] = useSettings();
	const [saving, setSaving] = React.useState(false);
	const [imgBroken, setImgBroken] = React.useState(false);
	// read in the app (a recipe the import pipeline can parse) instead of a new tab
	const [reading, setReading] = React.useState(false);

	const image = preview?.imageUrl ?? item.imageUrl;
	const photo = !!image && !imgBroken;
	const title = preview?.title || item.title || t("common.untitled");
	const host = itemHost(item);
	const site = item.feedTitle || preview?.siteName || host || "";
	const minutes = parseMinutes(preview?.totalTime ?? null);

	const save = async () => {
		setSaving(true);
		try {
			const job = await importItem(item, spaceId, importUnits(settings.units), aiVisible("urlFallback"));
			const final = await watchImport(job, () => undefined, new AbortController().signal);
			const recipeId = (final.result as { recipeId?: string | null } | null)?.recipeId;
			if (final.status === "done" && recipeId) {
				void setItemState(item.id, { saved: true, read: true });
				toast(t("discover.savedToast"), { action: { label: t("discover.view"), onClick: () => (location.hash = href(`recipe/${recipeId}`)) } });
			} else toast(jobError(final.error?.code ?? "internal") ?? final.error?.message ?? t("discover.saveFailed"));
		} catch (e) {
			toast(errorMessage(e, t("discover.saveFailed")));
		} finally {
			setSaving(false);
		}
	};

	const markRead = () => void setItemState(item.id, { read: true });
	const toggleHidden = () => void setItemState(item.id, { hidden: !item.state.hidden });
	const read = () => {
		markRead();
		setReading(true);
	};
	// one list for the «⋯» menu and the context menu (right click, long press)
	const actions = (): MenuActionList => [
		!!item.url && preview?.isRecipe !== false && { label: t("discover.read"), icon: <IconBook />, onSelect: read },
		!item.state.saved && writable && { label: t("discover.reader.save"), icon: <IconBookmark />, disabled: saving, onSelect: () => void save() },
		!!item.url && { label: t("discover.openInBlog"), icon: <IconExternalLink />, href: item.url, newTab: true, onSelect: markRead },
		{ label: item.state.hidden ? t("discover.unhide") : t("discover.hide"), icon: item.state.hidden ? <IconEye /> : <IconEyeOff />, onSelect: toggleHidden },
	];

	return (
		<ActionContextMenu actions={actions}>
			<article className={cn("group relative", rise.className)} style={rise.style} data-testid="discover-post">
				<a
					href={item.url ?? undefined}
					target="_blank"
					rel="noopener noreferrer"
					onClick={(e) => {
						markRead();
						// a recipe opens in the reader; anything else (or ⌘/Ctrl-click) in the blog
						if (!item.url || preview?.isRecipe === false || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
						e.preventDefault();
						setReading(true);
					}}
					className="lift block rounded-3xl"
				>
					<span className="photo-card discover-card" data-empty={photo ? undefined : ""}>
						{photo ? (
							<span className="photo-media">
								<img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgBroken(true)} className="transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none" />
							</span>
						) : (
							<RecipeArt title={title} />
						)}
						{site && (
							<span className="photo-badge">
								<BlogIcon name={site} host={host} />
								<span className="truncate">{site}</span>
							</span>
						)}
						<span className="photo-caption">
							<span className={cn("text-clamp-2 font-bold leading-snug", item.state.read && !item.state.saved && "opacity-80")}>{title}</span>
							{(minutes || item.publishedAt) && (
								<span className="flex min-w-0 items-center gap-2 text-xs font-semibold opacity-90">
									{minutes ? (
										<span className="flex shrink-0 items-center gap-1">
											<IconClock className="size-3.5" aria-hidden="true" />
											{minutesLabel(minutes)}
										</span>
									) : null}
									{item.publishedAt ? <span className="truncate">{relativeDay(item.publishedAt)}</span> : null}
								</span>
							)}
						</span>
					</span>
				</a>
				{/* its state and its actions, on glass in the top corner (outside the link) */}
				<span className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
					{saving ? (
						<span className="photo-badge-round" role="status" aria-label={t("discover.saving")}>
							<Spinner className="size-4" />
						</span>
					) : item.state.saved ? (
						<span className="photo-badge-round" role="img" aria-label={t("discover.saved")} title={t("discover.saved")}>
							<IconBookmarkFilled className="size-4" />
						</span>
					) : null}
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="photo-badge-round" aria-label={t("discover.postActions", { title })}>
								<IconDots className="size-4" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end">
							<DropdownMenuActions actions={actions()} />
						</DropdownMenuContent>
					</DropdownMenu>
				</span>
				{reading && (
					<DiscoverReader
						item={item}
						imageUrl={image}
						saved={item.state.saved}
						saving={saving}
						canSave={writable}
						onSave={() => void save()}
						onClose={() => setReading(false)}
					/>
				)}
			</article>
		</ActionContextMenu>
	);
}

/** suggested recipe blogs, the app's language first; «Follow» subscribes the active space */
function SuggestedFeeds({ feeds }: { feeds: Feed[] }) {
	const followed = new Set(feeds.flatMap((f) => [f.url, f.feedUrl].filter(Boolean) as string[]));
	const [busy, setBusy] = React.useState<string | null>(null);
	const follow = async (url: string, title: string) => {
		setBusy(url);
		try {
			await subscribe(url, title);
			toast(t("discover.following", { name: title }));
		} finally {
			setBusy(null);
		}
	};
	const list = SUGGESTED_FEEDS.filter((s) => !followed.has(s.url)).sort(
		(a, b) => Number(b.language.toLowerCase() === contentLang()) - Number(a.language.toLowerCase() === contentLang()),
	);
	if (!list.length) return null;
	return (
		<ItemGroup className="w-full text-left">
			{list.map((s) => (
				<Item key={s.url} size="sm">
					<ItemMedia>
						<BlogIcon name={s.title} host={itemHost({ url: s.url })} />
					</ItemMedia>
					<ItemContent>
						<ItemTitle>
							{s.title}
							<Badge size="sm" variant="outline">
								{s.language}
							</Badge>
						</ItemTitle>
					</ItemContent>
					<ItemActions>
						<Button size="sm" variant="outline" loading={busy === s.url} onClick={() => void follow(s.url, s.title)}>
							{t("discover.feeds.follow")}
						</Button>
					</ItemActions>
				</Item>
			))}
		</ItemGroup>
	);
}

const status = (s: string): { label: string; variant: "outline" | "warning" | "success" } =>
	s === "error" ? { label: t("discover.feed.error"), variant: "warning" } : s === "ok" ? { label: t("discover.feed.ok"), variant: "success" } : { label: t("discover.feed.pending"), variant: "outline" };

/** the space's blogs: add (checking the feed with the server), suggested ones and unfollow */
function FeedsDialog({ open, onClose, feeds, writable }: { open: boolean; onClose: () => void; feeds: Feed[]; writable: boolean }) {
	const [url, setUrl] = React.useState("");
	const [checking, setChecking] = React.useState(false);
	const [found, setFound] = React.useState<ResolvedFeed | null>(null);
	const [error, setError] = React.useState<string | null>(null);
	React.useEffect(() => {
		if (!open) {
			setUrl("");
			setFound(null);
			setError(null);
		}
	}, [open]);
	const followed = new Set(feeds.flatMap((f) => [f.url, f.feedUrl].filter(Boolean) as string[]));

	const check = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!url.trim()) return;
		setChecking(true);
		setError(null);
		setFound(null);
		try {
			setFound(await resolveFeed(url.trim()));
		} catch (err) {
			setError(errorMessage(err, t("discover.checkFailed")));
		} finally {
			setChecking(false);
		}
	};
	const follow = async (feedUrl: string, title: string) => {
		await subscribe(feedUrl, title);
		toast(t("discover.following", { name: title || feedUrl }));
		setUrl("");
		setFound(null);
	};

	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent closeLabel={t("common.close")} size="md">
				<DialogHeader>
					<DialogTitle>{t("discover.feeds.title")}</DialogTitle>
				</DialogHeader>
				<DialogBody>
					<Stack>
						{writable && (
							<form onSubmit={check}>
								<Field label={t("discover.feeds.add")} htmlFor="feed-url" hint={t("discover.feeds.addHint")} error={error ?? undefined}>
									<span className="flex gap-2">
										<Input id="feed-url" type="url" inputMode="url" placeholder={t("discover.feeds.placeholder")} value={url} onChange={(e) => setUrl(e.target.value)} />
										<Button type="submit" variant="outline" loading={checking} disabled={!url.trim()}>
											{t("discover.feeds.check")}
										</Button>
									</span>
								</Field>
							</form>
						)}
						{found && (
							<Item variant="outline" size="sm">
								<ItemContent>
									<ItemTitle>{found.title}</ItemTitle>
									<ItemDescription>{found.preview.map((p) => p.title).join(" · ") || found.feedUrl}</ItemDescription>
								</ItemContent>
								<ItemActions>
									{followed.has(found.feedUrl) ? (
										<Badge variant="outline">{t("discover.feeds.alreadyFollowing")}</Badge>
									) : (
										<Button size="sm" onClick={() => void follow(found.feedUrl, found.title)}>
											Seguir
										</Button>
									)}
								</ItemActions>
							</Item>
						)}
						{feeds.length > 0 && (
							<ItemGroup>
								{feeds.map((f) => {
									const st = status(f.status);
									return (
										<Item key={f.id} size="sm" data-testid="feed-row">
											<ItemContent>
												<ItemTitle>
													{f.title || f.url}
													<Badge size="sm" variant={st.variant}>
														{st.label}
													</Badge>
												</ItemTitle>
												<ItemDescription className="truncate">{f.siteUrl ?? f.feedUrl ?? f.url}</ItemDescription>
											</ItemContent>
											{writable && (
												<ItemActions>
													<Button size="icon-sm" variant="ghost" aria-label={t("discover.feeds.unfollow", { name: f.title || f.url })} onClick={() => void remove("feed", f.id)}>
														<IconTrash />
													</Button>
												</ItemActions>
											)}
										</Item>
									);
								})}
							</ItemGroup>
						)}
						{writable && (
							<Section title={t("discover.feeds.suggested")}>
								<SuggestedFeeds feeds={feeds} />
							</Section>
						)}
					</Stack>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						{t("common.done")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
