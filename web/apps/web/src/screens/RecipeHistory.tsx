import * as React from "react";
import { IconArrowLeft, IconChevronDown, IconCloudOff, IconHistory, IconRestore } from "@tabler/icons-react";
import {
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
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
	Fact,
	Facts,
	Page,
	PageHeader,
	Section,
	Skeleton,
	Split,
	SplitAside,
	Stack,
	Timeline,
	TimelineGroup,
	TimelineItem,
	TimelineMarker,
	TimelineSkeleton,
	TimelineTime,
	TimelineTitle,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	toast,
} from "@panko/ui/react";
import { fromSections, isSectionLine, minutesLabel, parseMinutes, sectionTitle } from "../core";
import { ApiError, errorMessage } from "../data/api";
import { useRecord } from "../data/store";
import { useCollections, useTags } from "../data/library";
import { nutritionToText, type Recipe } from "../data/recipes";
import { fetchRevision, fetchRevisions, isMarker, restoreRevision, type Revision, type RevisionDetail } from "../data/revisions";
import { chunkDiff, diffLines, type DiffChunk, type DiffLine } from "../data/lineDiff";
import { isOnlineSession, useSession, useSpaces } from "../data/session";
import { syncAll } from "../data/sync";
import { formatDate, formatDateTime, formatList, formatRelative, formatTime, t, upperFirst, type MessageKey } from "../i18n";
import { go, href } from "../router";
import { ScreenBar } from "../parts/ScreenBar";
import { LoadMore } from "../parts/LoadMore";
import { RecipeImage } from "../parts/common";

/* ================================================================== words */

const FIELD_KEYS: Record<string, MessageKey> = {
	title: "history.field.title",
	summary: "history.field.summary",
	notes: "history.field.notes",
	language: "history.field.language",
	source: "history.field.source",
	author: "history.field.author",
	yield: "history.field.yield",
	prepTime: "history.field.prepTime",
	cookTime: "history.field.cookTime",
	totalTime: "history.field.totalTime",
	ingredients: "history.field.ingredients",
	steps: "history.field.steps",
	nutrition: "history.field.nutrition",
	images: "history.field.images",
	video: "history.field.video",
	categories: "history.field.categories",
	cuisines: "history.field.cuisines",
	rating: "history.field.rating",
	collectionIds: "history.field.collectionIds",
	tagIds: "history.field.tagIds",
	isFavorite: "history.field.isFavorite",
};
/** the order of the detail's sections: the recipe's own order */
const FIELD_ORDER = Object.keys(FIELD_KEYS);
const order = (f: string) => {
	const i = FIELD_ORDER.indexOf(f);
	return i < 0 ? FIELD_ORDER.length : i;
};
const fieldLabel = (f: string) => (FIELD_KEYS[f] ? t(FIELD_KEYS[f]) : f);
/** the field's name inside «Changed …» (each language's own casing: «título», «title», «Titel») */
const fieldInSentence = (f: string) => (FIELD_KEYS[f] ? t(FIELD_KEYS[f].replace("history.field.", "history.fieldInSentence.") as MessageKey) : f);

const shortDate = (ms: number) => {
	const d = new Date(ms);
	return formatDate(d, { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
};

/** «Today», «Yesterday», «Monday, 7 Dec» */
function dayLabel(ms: number, now = Date.now()): string {
	const day = new Date(ms);
	day.setHours(0, 0, 0, 0);
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000);
	if (diff === 0) return t("history.today");
	if (diff === 1) return t("history.yesterday");
	return upperFirst(formatDate(day, { weekday: "long", day: "numeric", month: "short", year: day.getFullYear() === today.getFullYear() ? undefined : "numeric" }));
}

/** today: «5 minutes ago»; before: the clock time (the day is the group's heading) */
function rowTime(ms: number, now = Date.now()): string {
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	if (ms < today.getTime()) return formatTime(ms);
	return now - ms < 60_000 ? t("library.when.now") : formatRelative(ms, now);
}

/** the one-line summary of a revision: a marker wins, then a restore, then the fields */
export function revisionSummary(rev: Revision, known: Revision[]): string {
	if (rev.changed.includes("created")) return t("history.created");
	if (rev.changed.includes("deleted")) return t("history.deleted");
	if (rev.changed.includes("restored")) return t("history.restored");
	if (rev.restoredFrom) {
		const target = known.find((r) => r.id === rev.restoredFrom);
		return target ? t("history.restoredVersion", { date: shortDate(target.createdAt) }) : t("history.restoredEarlier");
	}
	const names = rev.changed
		.filter((f) => !isMarker(f))
		.sort((a, b) => order(a) - order(b))
		.map(fieldInSentence);
	if (!names.length) return t("history.changed", { list: "" }).trim();
	const shown = names.length > 3 ? [...names.slice(0, 2), t("history.andMore", { count: names.length - 2 })] : names;
	return t("history.changed", { list: formatList(shown) });
}

const whoName = (rev: Revision, me: string | undefined) => (rev.user.id === me ? t("history.you") : rev.user.name || t("history.someone"));

/* ================================================================== the screen */

/** #/recipe/<id>/history and #/recipe/<id>/history/<revisionId>: the list, and one change beside it on wide screens */
export function RecipeHistory({ id, revisionId }: { id: string; revisionId?: string }) {
	const recipe = useRecord("recipe", id);
	const session = useSession();
	const spaces = useSpaces();
	const space = recipe?.spaceId ? spaces.find((s) => s.id === recipe.spaceId) : undefined;
	const wide = useWide();

	const body = (() => {
		if (!recipe)
			return (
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
			);
		if (!isOnlineSession(session) || !space)
			return (
				<Empty>
					<EmptyHeader>
						<EmptyMedia variant="icon">
							<IconHistory />
						</EmptyMedia>
						<EmptyTitle>{t("history.title")}</EmptyTitle>
						<EmptyDescription>{t("history.unavailable")}</EmptyDescription>
					</EmptyHeader>
				</Empty>
			);
		const list = <RevisionList recipeId={recipe.id} spaceId={space.id} me={session.userId} selected={revisionId} />;
		const detail = revisionId ? (
			<RevisionView key={revisionId} recipe={recipe} spaceId={space.id} revisionId={revisionId} me={session.userId} canRestore={space.role !== "viewer"} />
		) : null;
		if (wide)
			return (
				<Split from="lg" gap="section">
					<SplitAside side="start" width="third" sticky divided>
						{list}
					</SplitAside>
					<div className="min-w-0">{detail ?? <p className="text-muted">{t("history.pick")}</p>}</div>
				</Split>
			);
		return detail ?? list;
	})();

	return (
		<>
			<ScreenBar heading={false}>{t("history.title")}</ScreenBar>
			<Page>
				<PageHeader
					title={t("history.title")}
					description={recipe ? <a href={href(`recipe/${id}`)} className="font-semibold text-accent-ink hover:underline">{recipe.title || t("common.untitled")}</a> : undefined}
					actions={
						!wide && revisionId ? (
							<Button variant="outline" asChild>
								<a href={href(`recipe/${id}/history`)}>
									<IconArrowLeft />
									{t("history.allChanges")}
								</a>
							</Button>
						) : undefined
					}
				/>
				{body}
			</Page>
		</>
	);
}

/** the list and the detail side by side from lg (1024px) */
function useWide(): boolean {
	const query = "(min-width: 1024px)";
	return React.useSyncExternalStore(
		(fn) => {
			const m = window.matchMedia(query);
			m.addEventListener("change", fn);
			return () => m.removeEventListener("change", fn);
		},
		() => window.matchMedia(query).matches,
		() => false,
	);
}

const isOffline = (e: unknown) => (e instanceof ApiError && e.code === "network") || (typeof navigator !== "undefined" && navigator.onLine === false);

/* ================================================================== the list */

/** the pages already loaded, per recipe: going from a change back to the list doesn't load it again */
const listCache = new Map<string, { items: Revision[]; cursor: string | null }>();

function RevisionList({ recipeId, spaceId, me, selected }: { recipeId: string; spaceId: string; me: string; selected?: string }) {
	const cacheKey = `${spaceId}/${recipeId}`;
	const cached = listCache.get(cacheKey);
	const [items, setItems] = React.useState<Revision[] | null>(cached?.items ?? null);
	const [cursor, setCursor] = React.useState<string | null>(cached?.cursor ?? null);
	const [busy, setBusy] = React.useState(false);
	const [error, setError] = React.useState<"offline" | "error" | null>(null);

	const load = React.useCallback(
		async (from: string | null, reset = false): Promise<boolean> => {
			setBusy(true);
			setError(null);
			try {
				const page = await fetchRevisions(spaceId, recipeId, from);
				setItems((prev) => {
					const next = reset || !prev ? page.revisions : [...prev, ...page.revisions.filter((r) => !prev.some((p) => p.id === r.id))];
					listCache.set(cacheKey, { items: next, cursor: page.nextCursor });
					return next;
				});
				setCursor(page.nextCursor);
				return true;
			} catch (e) {
				setError(isOffline(e) ? "offline" : "error");
				return false;
			} finally {
				setBusy(false);
			}
		},
		[spaceId, recipeId, cacheKey],
	);

	// the first page (again on every visit, so a new change shows up; the cached one stays on screen meanwhile)
	React.useEffect(() => {
		void load(null, true);
	}, [load]);

	if (items === null) {
		if (error) return <ListError kind={error} onRetry={() => void load(null, true)} />;
		return (
			<div aria-busy="true" aria-label={t("history.label")}>
				<TimelineSkeleton items={5} />
			</div>
		);
	}
	if (!items.length)
		return (
			<Empty>
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<IconHistory />
					</EmptyMedia>
					<EmptyTitle>{t("history.noneTitle")}</EmptyTitle>
					<EmptyDescription>{t("history.noneText")}</EmptyDescription>
				</EmptyHeader>
			</Empty>
		);

	const groups: { label: string; items: Revision[] }[] = [];
	for (const r of items) {
		const label = dayLabel(r.createdAt);
		const last = groups[groups.length - 1];
		if (last?.label === label) last.items.push(r);
		else groups.push({ label, items: [r] });
	}

	return (
		<Stack gap="group">
			<Timeline aria-label={t("history.label")} busy={busy}>
				{groups.map((g) => (
					<TimelineGroup key={g.label} label={g.label}>
						{g.items.map((r) => (
							<RevisionRow key={r.id} rev={r} known={items} me={me} recipeId={recipeId} current={r.id === selected} />
						))}
					</TimelineGroup>
				))}
			</Timeline>
			{error && items.length > 0 && <ListError kind={error} onRetry={() => void load(cursor)} compact />}
			{cursor && !error && <LoadMore onReach={() => load(cursor)} busy={busy} />}
		</Stack>
	);
}

function RevisionRow({ rev, known, me, recipeId, current }: { rev: Revision; known: Revision[]; me: string; recipeId: string; current: boolean }) {
	const name = whoName(rev, me);
	return (
		<TimelineItem>
			<TimelineMarker variant={rev.changed.includes("deleted") ? "destructive" : current ? "accent" : "neutral"} />
			<TimelineTime dateTime={new Date(rev.createdAt).toISOString()} title={formatDateTime(rev.createdAt)}>
				{rowTime(rev.createdAt)}
				{rev.device && <span className="text-muted"> · {rev.device.name}</span>}
			</TimelineTime>
			<TimelineTitle>
				<a
					href={href(`recipe/${recipeId}/history/${rev.id}`)}
					aria-current={current ? "page" : undefined}
					className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-[current=page]:font-semibold aria-[current=page]:text-accent-ink"
				>
					<strong>{name}</strong> · {revisionSummary(rev, known)}
				</a>
			</TimelineTitle>
		</TimelineItem>
	);
}

function ListError({ kind, onRetry, compact = false }: { kind: "offline" | "error"; onRetry: () => void; compact?: boolean }) {
	const title = kind === "offline" ? t("history.offlineTitle") : t("history.errorTitle");
	const text = kind === "offline" ? t("history.offlineText") : undefined;
	if (compact)
		return (
			<Stack direction="row" align="center" gap="item" wrap role="alert">
				<span className="text-sm text-muted">{title}</span>
				<Button variant="outline" size="sm" onClick={onRetry}>
					{t("history.retry")}
				</Button>
			</Stack>
		);
	return (
		<Empty role="alert">
			<EmptyHeader>
				<EmptyMedia variant="icon">{kind === "offline" ? <IconCloudOff /> : <IconHistory />}</EmptyMedia>
				<EmptyTitle>{title}</EmptyTitle>
				{text && <EmptyDescription>{text}</EmptyDescription>}
			</EmptyHeader>
			<EmptyContent>
				<Button variant="outline" onClick={onRetry}>
					{t("history.retry")}
				</Button>
			</EmptyContent>
		</Empty>
	);
}

/* ================================================================== one change */

function RevisionView({ recipe, spaceId, revisionId, me, canRestore }: { recipe: Recipe; spaceId: string; revisionId: string; me: string; canRestore: boolean }) {
	const [detail, setDetail] = React.useState<RevisionDetail | null>(null);
	const [error, setError] = React.useState<"offline" | "error" | null>(null);
	const [confirm, setConfirm] = React.useState(false);
	const [restoring, setRestoring] = React.useState(false);
	const [attempt, setAttempt] = React.useState(0);

	React.useEffect(() => {
		let live = true;
		setError(null);
		fetchRevision(spaceId, recipe.id, revisionId).then(
			(d) => live && setDetail(d),
			(e) => live && setError(isOffline(e) ? "offline" : "error"),
		);
		return () => {
			live = false;
		};
	}, [spaceId, recipe.id, revisionId, attempt]);

	if (error && !detail) return <ListError kind={error} onRetry={() => setAttempt((n) => n + 1)} />;
	if (!detail)
		return (
			<Stack gap="group" aria-busy="true">
				<Skeleton shape="title" className="w-1/2" />
				<Skeleton lines={3} />
				<Skeleton shape="block" size="sm" />
			</Stack>
		);

	const rev = detail.revision;
	const known = listCache.get(`${spaceId}/${recipe.id}`)?.items ?? [];
	const created = rev.changed.includes("created");
	const deleted = rev.changed.includes("deleted");
	const fields = rev.changed.filter((f) => !isMarker(f)).sort((a, b) => order(a) - order(b));
	const blocked = !canRestore ? t("history.restoreViewer") : null;

	const restore = async () => {
		setRestoring(true);
		try {
			const changed = await restoreRevision(recipe.id, detail);
			if (changed) void syncAll();
			setConfirm(false);
			go(`recipe/${recipe.id}`);
			toast(changed ? t("history.restoreDone") : t("history.restoreSame"));
		} catch (e) {
			toast(errorMessage(e));
		} finally {
			setRestoring(false);
		}
	};

	const restoreButton = (
		<Button onClick={() => setConfirm(true)} disabled={!canRestore || deleted}>
			<IconRestore />
			{t("history.restore")}
		</Button>
	);

	return (
		<Stack gap="section">
			<Stack gap="group">
				<Stack gap="item" className="min-w-0">
					<h2 className="font-display text-xl font-bold text-navy text-balance">
						{whoName(rev, me)} · {revisionSummary(rev, known)}
					</h2>
					<p className="text-sm text-muted">
						<time dateTime={new Date(rev.createdAt).toISOString()}>{formatDateTime(rev.createdAt)}</time>
						{rev.device && ` · ${rev.device.name}`}
					</p>
				</Stack>
				<div className="self-start">
					{blocked ? (
						<Tooltip>
							<TooltipTrigger asChild>
								<span tabIndex={0}>{restoreButton}</span>
							</TooltipTrigger>
							<TooltipContent>{blocked}</TooltipContent>
						</Tooltip>
					) : (
						restoreButton
					)}
				</div>
			</Stack>

			{created && <CreatedSummary fields={detail.fields} />}
			{fields.map((f) => (
				<Section key={f} divided title={fieldLabel(f)}>
					<FieldChange field={f} before={detail.before[f]} after={detail.after[f]} />
				</Section>
			))}

			<AlertDialog open={confirm} onOpenChange={(open) => !restoring && setConfirm(open)}>
				<AlertDialogContent size="sm">
					<AlertDialogHeader>
						<AlertDialogTitle>{t("history.restoreTitle")}</AlertDialogTitle>
						<AlertDialogDescription>{t("history.restoreMessage")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={restoring}>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction
							disabled={restoring}
							onClick={(e) => {
								e.preventDefault();
								void restore();
							}}
						>
							{t("history.restoreAction")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Stack>
	);
}

/** a "created" revision: the recipe as it was born instead of a diff */
function CreatedSummary({ fields }: { fields: Record<string, unknown> }) {
	const ingredients = fromSections((fields.ingredients as never) ?? []).filter((l) => !isSectionLine(l)).length;
	const steps = fromSections((fields.steps as never) ?? []).filter((l) => !isSectionLine(l)).length;
	const cover = (fields.images as { hash: string }[] | undefined)?.[0]?.hash ?? null;
	return (
		<Stack direction="row" align="center" gap="group">
			<RecipeImage hash={cover} title={String(fields.title ?? "")} className="w-28 shrink-0" />
			<Stack gap="item">
				<p className="font-display text-lg font-bold text-navy">{String(fields.title ?? "") || t("common.untitled")}</p>
				{typeof fields.summary === "string" && fields.summary && <p className="text-body text-clamp-2">{fields.summary}</p>}
				<p className="text-sm text-muted">
					{t("history.createdSummary", { ingredients: t("history.ingredientCount", { count: ingredients }), steps: t("history.stepCount", { count: steps }) })}
				</p>
			</Stack>
		</Stack>
	);
}

/* ------------------------------------------------------------ one field */

function FieldChange({ field, before, after }: { field: string; before: unknown; after: unknown }) {
	if (field === "ingredients" || field === "steps") return <LinesDiff label={fieldLabel(field)} before={sectionLines(before)} after={sectionLines(after)} />;
	if (field === "images") return <ImagesChange before={before} after={after} />;
	if (field === "tagIds" || field === "collectionIds") return <IdsChange kind={field === "tagIds" ? "tag" : "folder"} before={before} after={after} />;
	return (
		<Facts columns={2} size="sm">
			<Fact label={t("history.before")}>
				<ValueText field={field} value={before} />
			</Fact>
			<Fact label={t("history.after")}>
				<ValueText field={field} value={after} />
			</Fact>
		</Facts>
	);
}

const sectionLines = (v: unknown) => (Array.isArray(v) ? fromSections(v as never) : []);

/** a field's value as the history shows it; «—» when empty */
function ValueText({ field, value }: { field: string; value: unknown }) {
	const text = valueText(field, value);
	return text ? <span className="whitespace-pre-line break-words">{text}</span> : <span className="text-muted">{t("history.empty")}</span>;
}

function valueText(field: string, v: unknown): string {
	if (v === null || v === undefined || v === "") return "";
	switch (field) {
		case "prepTime":
		case "cookTime":
		case "totalTime": {
			const m = parseMinutes(String(v));
			return m ? minutesLabel(m) : "";
		}
		case "rating":
			return Number(v) > 0 ? "★".repeat(Math.min(5, Number(v))) : "";
		case "yield": {
			const y = v as { servings?: number | null; text?: string | null };
			return [y.servings ? t("recipe.servingsCount", { count: y.servings }) : "", y.text ?? ""].filter(Boolean).join(" · ");
		}
		case "source": {
			const s = v as { url?: string | null; name?: string | null };
			return [s.name, s.url].filter(Boolean).filter((x, i, all) => all.indexOf(x) === i).join("\n");
		}
		case "video":
			return (v as { url?: string | null }).url ?? "";
		case "nutrition":
			return nutritionToText(v as never);
		case "isFavorite":
			return v ? "★" : "";
	}
	if (Array.isArray(v)) return formatList(v.map(String));
	if (typeof v === "object") return JSON.stringify(v);
	return String(v);
}

/** ingredients and steps: a line diff, unchanged runs folded */
function LinesDiff({ label, before, after }: { label: string; before: string[]; after: string[] }) {
	const chunks = React.useMemo(() => chunkDiff(diffLines(before, after), isSectionLine), [before, after]);
	return (
		<ol className="grid gap-1" aria-label={label}>
			{chunks.map((c, i) => (c.kind === "line" ? <DiffRow key={i} line={c.line} /> : <Fold key={i} chunk={c} />))}
		</ol>
	);
}

function Fold({ chunk }: { chunk: Extract<DiffChunk, { kind: "fold" }> }) {
	const [open, setOpen] = React.useState(false);
	if (open) return <>{chunk.lines.map((l, i) => <DiffRow key={i} line={l} />)}</>;
	return (
		<li>
			<Button variant="ghost" size="sm" onClick={() => setOpen(true)} aria-expanded={false}>
				<IconChevronDown />
				{t("history.unchangedLines", { count: chunk.lines.length })}
			</Button>
		</li>
	);
}

/** one line: added ones with a solid green bar and «+», removed ones with a solid red bar and «−»; the text keeps its colour */
function DiffRow({ line }: { line: DiffLine }) {
	const header = isSectionLine(line.text);
	const text = header ? sectionTitle(line.text) : line.text;
	const bar = line.kind === "add" ? "border-success" : line.kind === "del" ? "border-destructive" : "border-transparent";
	const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : "";
	return (
		<li className={`flex gap-2 border-l-4 py-0.5 pl-2 ${bar}`}>
			<span aria-hidden="true" className={`w-3 shrink-0 font-bold tabular-nums ${line.kind === "add" ? "text-success-ink" : "text-destructive"}`}>
				{sign}
			</span>
			{line.kind !== "same" && <span className="sr-only">{line.kind === "add" ? t("history.lineAdded") : t("history.lineRemoved")}</span>}
			<span className={header ? "text-xs font-bold tracking-wide text-muted uppercase" : line.kind === "same" ? "text-muted" : "text-body"}>{text}</span>
		</li>
	);
}

function ImagesChange({ before, after }: { before: unknown; after: unknown }) {
	const hashes = (v: unknown) => (Array.isArray(v) ? (v as { hash: string }[]).map((i) => i.hash) : []);
	const row = (label: string, list: string[]) => (
		<Stack gap="item">
			<span className="text-sm font-semibold text-muted">{label}</span>
			{list.length ? (
				<div className="flex flex-wrap gap-2">
					{list.map((h, i) => (
						<RecipeImage key={`${h}-${i}`} hash={h} alt={t("history.photo", { n: i + 1 })} className="w-20" />
					))}
				</div>
			) : (
				<span className="text-muted">{t("history.noPhotos")}</span>
			)}
		</Stack>
	);
	return (
		<Stack gap="group">
			{row(t("history.before"), hashes(before))}
			{row(t("history.after"), hashes(after))}
		</Stack>
	);
}

function IdsChange({ kind, before, after }: { kind: "tag" | "folder"; before: unknown; after: unknown }) {
	const tags = useTags();
	const folders = useCollections();
	const ids = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
	const b = ids(before);
	const a = ids(after);
	const name = (id: string) =>
		kind === "tag" ? (tags.find((x) => x.id === id)?.name ?? t("history.deletedTag")) : (folders.find((x) => x.id === id)?.name ?? t("history.deletedFolder"));
	const added = a.filter((id) => !b.includes(id));
	const removed = b.filter((id) => !a.includes(id));
	const chips = (list: string[], variant: "outline" | "secondary") => (
		<div className="flex flex-wrap gap-1">
			{list.map((id) => (
				<Badge key={id} variant={variant}>
					{name(id)}
				</Badge>
			))}
		</div>
	);
	return (
		<Facts columns={2} size="sm">
			<Fact label={t("history.added")}>{added.length ? chips(added, "outline") : <span className="text-muted">{t("history.empty")}</span>}</Fact>
			<Fact label={t("history.removed")}>{removed.length ? chips(removed, "secondary") : <span className="text-muted">{t("history.empty")}</span>}</Fact>
		</Facts>
	);
}
