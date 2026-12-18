import * as React from "react";
import { IconFolderPlus, IconTagPlus } from "@tabler/icons-react";
import { Button, Checkbox, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Section, Stack, toast } from "@panko/ui/react";
import { createCollection, createTag, useCollections, useTags } from "../data/library";
import { bulkOrganize } from "../data/bulk";
import type { Recipe } from "../data/recipes";
import { TagIcon } from "./tags";
import { cycleMark, markDelta, marksOf, type Mark } from "../data/selection";
import { t } from "../i18n";

/**
 * Folders and tags of one or more recipes (a recipe can be in several
 * folders). With several, a half-checked box means «in some»: if left untouched, each recipe keeps what it had;
 * checked adds it to all of them and unchecked removes it from all of them.
 */
export function OrganizeDialog({ recipe, recipes, open, onOpenChange, onDone }: { recipe?: Recipe; recipes?: Recipe[]; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
	const chosen = React.useMemo(() => recipes ?? (recipe ? [recipe] : []), [recipes, recipe]);
	const folders = useCollections();
	const tags = useTags();
	const [folderMarks, setFolderMarks] = React.useState<Record<string, Mark>>({});
	const [tagMarks, setTagMarks] = React.useState<Record<string, Mark>>({});
	const initial = React.useRef<{ folders: Record<string, Mark>; tags: Record<string, Mark> }>({ folders: {}, tags: {} });
	const [newFolder, setNewFolder] = React.useState("");
	const [newTag, setNewTag] = React.useState("");
	React.useEffect(() => {
		if (!open) return;
		const f = marksOf(chosen.map((r) => r.collectionIds));
		const tg = marksOf(chosen.map((r) => r.tagIds));
		initial.current = { folders: f, tags: tg };
		setFolderMarks(f);
		setTagMarks(tg);
		setNewFolder("");
		setNewTag("");
		// only on open: sync changes while it's open don't overwrite what is being chosen
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	const cycle = (marks: Record<string, Mark>, start: Record<string, Mark>, id: string): Record<string, Mark> => ({ ...marks, [id]: cycleMark(marks[id] ?? "off", start[id]) });
	const bulk = chosen.length > 1;

	const save = async () => {
		const changed = await bulkOrganize(
			chosen,
			markDelta(folderMarks, folders.map((f) => f.id)),
			markDelta(tagMarks, tags.map((tag) => tag.id)),
		);
		if (changed) toast(bulk ? t("library.organize.doneMany", { count: changed }) : t("library.organize.doneOne"));
		onOpenChange(false);
		onDone?.();
	};

	const row = (id: string, label: React.ReactNode, marks: Record<string, Mark>, set: (m: Record<string, Mark>) => void, start: Record<string, Mark>) => {
		const m = marks[id] ?? "off";
		return (
			<label key={id} className="flex cursor-pointer items-center gap-item">
				<Checkbox checked={m === "mixed" ? "indeterminate" : m === "on"} onCheckedChange={() => set(cycle(marks, start, id))} />
				{label}
				{m === "mixed" && <span className="text-xs text-muted">{t("library.organize.mixed")}</span>}
			</label>
		);
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{t("library.organize.title")}</DialogTitle>
					<DialogDescription>
						{bulk ? t("library.organize.bulkHint", { count: chosen.length }) : chosen[0]?.title}
					</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<Stack gap="section">
						<Section title={t("library.nav.folders")}>
							<Stack gap="item">
								{folders.map((f) => row(f.id, f.name, folderMarks, setFolderMarks, initial.current.folders))}
								<form
									className="flex gap-item"
									onSubmit={async (e) => {
										e.preventDefault();
										if (!newFolder.trim()) return;
										const id = await createCollection(newFolder);
										setFolderMarks((m) => ({ ...m, [id]: "on" }));
										setNewFolder("");
									}}
								>
									<Input aria-label={t("library.folder.new")} placeholder={t("library.folder.new")} value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
									<Button type="submit" variant="outline" disabled={!newFolder.trim()}>
										<IconFolderPlus />
										{t("common.create")}
									</Button>
								</form>
							</Stack>
						</Section>
						<Section title={t("library.nav.tags")}>
							<Stack gap="item">
								{tags.map((tag) =>
									row(
										tag.id,
										<>
											<TagIcon color={tag.color} />
											{tag.name}
										</>,
										tagMarks,
										setTagMarks,
										initial.current.tags,
									),
								)}
								<form
									className="flex gap-item"
									onSubmit={async (e) => {
										e.preventDefault();
										if (!newTag.trim()) return;
										const id = await createTag(newTag);
										setTagMarks((m) => ({ ...m, [id]: "on" }));
										setNewTag("");
									}}
								>
									<Input aria-label={t("library.tag.new")} placeholder={t("library.tag.new")} value={newTag} onChange={(e) => setNewTag(e.target.value)} />
									<Button type="submit" variant="outline" disabled={!newTag.trim()}>
										<IconTagPlus />
										{t("common.create")}
									</Button>
								</form>
							</Stack>
						</Section>
					</Stack>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={() => onOpenChange(false)}>
						{t("common.cancel")}
					</Button>
					<Button onClick={() => void save()} data-testid="organize-save">
						{t("common.save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
