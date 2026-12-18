import { IconChefHat, IconExternalLink, IconFilter, IconPencil, IconTrash, IconX } from "@tabler/icons-react";
import {
	ActionContextMenu,
	Button,
	Checkbox,
	Popover,
	PopoverContent,
	PopoverTrigger,
	Section,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
	type MenuActionList,
} from "@panko/ui/react";
import { useBlobUrl } from "../data/blobs";
import { deleteCollection, deleteTag, useLibraryCounts, type Collection, type Tag } from "../data/library";
import { coverHash, stepLines, type Recipe } from "../data/recipes";
import { isSectionLine } from "../core";
import { href } from "../router";
import { t } from "../i18n";
import { useSettings } from "../state/settings";
import { dismissResume, resumeCooking } from "../state/cook";
import { TagIcon } from "./tags";
import { reducedMotion, riseIn } from "../motion";
import { useApp } from "../shell/AppShell";

/* ------------------------------------------------------------------ folders (CollectionsView on iOS) */

/** recipes with a photo first, so the folder's art looks nice */
const previews = (list: Recipe[]) => [...list.filter((r) => coverHash(r)), ...list.filter((r) => !coverHash(r))].slice(0, 3);

/** what a folder or a tag offers on a right click, as on iOS (and «Open in new tab», as a link's own menu would) */
function scopeActions(path: string, edit: { label: string; onSelect: () => void }, remove: { label: string; onSelect: () => void }): MenuActionList {
	return [
		{ label: t("common.openInNewTab"), icon: <IconExternalLink />, href: href(path), newTab: true },
		{ type: "separator" },
		{ label: edit.label, icon: <IconPencil />, onSelect: edit.onSelect },
		{ type: "separator" },
		{ label: remove.label, icon: <IconTrash />, variant: "destructive", onSelect: remove.onSelect },
	];
}

/**
 * the library root's folders (CollectionsView on iOS): «All recipes» (it scrolls to the list below), each folder and
 * «No folder», each with up to three photos fanned out; then the tags. Always there, even before the first folder.
 */
export function FolderGrid({ recipes, folders, tags, divided }: { recipes: Recipe[]; folders: Collection[]; tags: Tag[]; divided?: boolean }) {
	const [settings] = useSettings();
	const counts = useLibraryCounts();
	const { editFolder, editTag } = useApp();
	const known = new Set(folders.map((f) => f.id));
	const unsorted = recipes.filter((r) => !r.collectionIds.some((id) => known.has(id)));
	let i = 0;
	return (
		<>
			<Section divided={divided} title={t("library.nav.folders")}>
				<ul className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))]">
					<FolderTile
						index={i++}
						name={t("library.nav.all")}
						count={recipes.length}
						photos={previews(recipes)}
						onClick={() => document.getElementById("all-recipes")?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" })}
					/>
					{folders.map((f) => (
						<FolderTile
							key={f.id}
							index={i++}
							name={f.name}
							count={counts.byCollection.get(f.id) ?? 0}
							photos={previews(recipes.filter((r) => r.collectionIds.includes(f.id)))}
							to={`recipes/${f.id}`}
							actions={scopeActions(
								`recipes/${f.id}`,
								{ label: t("library.folder.renameTitle"), onSelect: () => editFolder(f) },
								{ label: t("library.folder.delete"), onSelect: () => void deleteCollection(f) },
							)}
						/>
					))}
					{settings.showUnsorted && <FolderTile index={i++} name={t("library.nav.unsorted")} count={unsorted.length} photos={previews(unsorted)} to="recipes/unsorted" muted />}
				</ul>
			</Section>
			{tags.length > 0 && (
				<Section divided title={t("library.nav.tags")}>
					<ul className="flex flex-wrap gap-2">
						{tags.map((tag) => (
							<li key={tag.id}>
								<ActionContextMenu
									actions={scopeActions(
										`tag/${tag.id}`,
										{ label: t("library.tag.edit"), onSelect: () => editTag(tag) },
										{ label: t("library.tag.delete"), onSelect: () => void deleteTag(tag) },
									)}
								>
									<Button variant="outline" size="sm" round asChild>
										<a href={href(`tag/${tag.id}`)}>
											<TagIcon color={tag.color} />
											{tag.name}
											<span className="tabular-nums text-muted">{counts.byTag.get(tag.id) ?? 0}</span>
										</a>
									</Button>
								</ActionContextMenu>
							</li>
						))}
					</ul>
				</Section>
			)}
		</>
	);
}

function FolderTile({
	name,
	count,
	photos,
	to,
	onClick,
	muted,
	index,
	actions,
}: {
	name: string;
	count: number;
	photos: Recipe[];
	to?: string;
	onClick?: () => void;
	muted?: boolean;
	index: number;
	actions?: MenuActionList;
}) {
	const rise = riseIn(index);
	const body = (
		<>
			<FolderArt photos={photos} muted={muted} />
			<span className="grid gap-0.5">
				<span className="truncate font-medium text-navy">{name}</span>
				<span className="text-sm text-muted">{t("library.recipeCount", { count })}</span>
			</span>
		</>
	);
	const cls = "lift grid w-full gap-2 rounded-2xl px-1 pt-2 pb-1 text-center hover:bg-tint focus-visible:outline-2 focus-visible:outline-ring";
	const link = to ? (
		<a href={href(to)} className={cls}>
			{body}
		</a>
	) : (
		<button type="button" onClick={onClick} className={cls}>
			{body}
		</button>
	);
	return (
		<li className={rise.className} style={rise.style}>
			{actions ? <ActionContextMenu actions={actions}>{link}</ActionContextMenu> : link}
		</li>
	);
}

function FolderArt({ photos, muted }: { photos: Recipe[]; muted?: boolean }) {
	return (
		<span className="folder-art" data-muted={muted ? "" : undefined} aria-hidden="true">
			<span className="folder-back" />
			{photos.map((r, i) => (
				<FolderPhoto key={r.id} hash={coverHash(r)} index={i} />
			))}
			<span className="folder-front" />
		</span>
	);
}

function FolderPhoto({ hash, index }: { hash: string | null; index: number }) {
	const url = useBlobUrl(hash, "thumb");
	return <span className="folder-photo" data-i={index}>{url && <img src={url} alt="" />}</span>;
}

/* ------------------------------------------------------------------ in-list tag filter */

/** several tags at once: a recipe must have all of them (as iOS) */
export function TagFilter({ tags, value, onChange }: { tags: Tag[]; value: string[]; onChange: (ids: string[]) => void }) {
	const active = value.filter((id) => tags.some((x) => x.id === id));
	const label = active.length ? t("library.filter.tagsActive", { count: active.length }) : t("library.filter.tags");
	if (!tags.length) return null;
	return (
		<Popover>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>
						<Button variant={active.length ? "primary" : "outline"} size={active.length ? "md" : "icon"} aria-label={label}>
							<IconFilter />
							{active.length > 0 && <span className="tabular-nums">{active.length}</span>}
						</Button>
					</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</Tooltip>
			<PopoverContent align="end" className="grid max-h-96 gap-1 overflow-y-auto">
				{tags.map((tag) => {
					const on = active.includes(tag.id);
					return (
						<label key={tag.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1.5 hover:bg-tint">
							<Checkbox checked={on} onCheckedChange={(c) => onChange(c ? [...active, tag.id] : active.filter((id) => id !== tag.id))} />
							<TagIcon color={tag.color} />
							<span className="min-w-0 flex-1 truncate text-sm text-navy">{tag.name}</span>
						</label>
					);
				})}
				{active.length > 0 && (
					<Button variant="ghost" size="sm" className="justify-self-start" onClick={() => onChange([])}>
						{t("library.filter.clear")}
					</Button>
				)}
			</PopoverContent>
		</Popover>
	);
}

/* ------------------------------------------------------------------ «Keep cooking» */

export function ResumeCard({ resume, recipes }: { resume: { entries: { recipeId: string; step: number }[]; current: number }; recipes: Recipe[] }) {
	const byId = new Map(recipes.map((r) => [r.id, r]));
	const live = resume.entries.filter((e) => byId.has(e.recipeId));
	const entry = resume.entries[resume.current] ?? live[0];
	const recipe = entry ? byId.get(entry.recipeId) : undefined;
	if (!recipe || !entry) return null;
	const total = stepLines(recipe).filter((l) => !isSectionLine(l)).length;
	return (
		<div className={cn("flex items-center gap-group rounded-3xl border border-line bg-paper p-card-sm shadow-card")}>
			<ResumeThumb hash={coverHash(recipe)} />
			<div className="grid min-w-0 flex-1">
				<span className="font-display text-lg font-bold text-navy">{t("cook.keepCooking")}</span>
				<span className="truncate text-sm text-muted">
					{t("cook.resumeHint", { count: live.length, step: Math.min(entry.step + 1, total), total, title: recipe.title })}
				</span>
			</div>
			<Button round onClick={resumeCooking}>
				<IconChefHat />
				<span className="max-sm:sr-only">{t("cook.keepCooking")}</span>
			</Button>
			<Button variant="ghost" size="icon-sm" round aria-label={t("cook.resumeDismiss")} title={t("cook.resumeDismiss")} onClick={dismissResume}>
				<IconX />
			</Button>
		</div>
	);
}

function ResumeThumb({ hash }: { hash: string | null }) {
	const url = useBlobUrl(hash, "thumb");
	return url ? (
		<img src={url} alt="" className="size-14 shrink-0 rounded-2xl object-cover" />
	) : (
		<span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-2xl bg-tint text-navy">
			<IconChefHat className="size-6" />
		</span>
	);
}
