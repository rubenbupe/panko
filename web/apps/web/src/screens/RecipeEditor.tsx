import * as React from "react";
import { IconStar, IconStarFilled, IconTrash } from "@tabler/icons-react";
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
	EmptyHeader,
	EmptyTitle,
	Field,
	FileInput,
	Grid,
	Input,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Page,
	Section,
	Stack,
	Textarea,
	cn,
	toast,
} from "@panko/ui/react";
import type { RecipeFields } from "../core";
import { create, update, useRecord } from "../data/store";
import { useCollections, useTags } from "../data/library";
import { emptyForm, formFromRecipe, recipeFromForm, type RecipeForm } from "../data/recipes";
import { putImage } from "../data/blobs";
import { takeDraft } from "../state/draft";
import { clearEditorDraft, draftKey, readEditorDraft, writeEditorDraft, type EditorDraft } from "../state/editorDraft";
import { go } from "../router";
import { RecipeImage } from "../parts/common";
import { TagIcon } from "../parts/tags";
import { ScreenBar } from "../parts/ScreenBar";
import { formatRelative, t } from "../i18n";

/** the recipe editor (#/new and #/edit/<id>): free text, one item per line, as in the apps */
export function RecipeEditor({ id }: { id?: string }) {
	const existing = useRecord("recipe", id);
	const [draft] = React.useState(() => (id ? null : takeDraft()));
	if (id && !existing)
		return (
			<>
				<ScreenBar>{t("recipe.edit.title")}</ScreenBar>
				<Page>
					<Empty>
						<EmptyHeader>
							<EmptyTitle>{t("recipe.notFound")}</EmptyTitle>
						</EmptyHeader>
					</Empty>
				</Page>
			</>
		);
	// a new recipe opened with content (an import) doesn't offer the autosaved one: that stays for a plain «New recipe»
	return <EditorForm key={id ?? "new"} id={id} prev={existing ?? draft ?? undefined} offerDraft={!draft} />;
}

function EditorForm({ id, prev, offerDraft }: { id?: string; prev?: Partial<RecipeFields>; offerDraft: boolean }) {
	const folders = useCollections();
	const tags = useTags();
	const initial = React.useMemo(() => (prev ? formFromRecipe(prev) : emptyForm()), []); // eslint-disable-line react-hooks/exhaustive-deps
	const [form, setForm] = React.useState<RecipeForm>(initial);
	const [saving, setSaving] = React.useState(false);
	const [confirmLeave, setConfirmLeave] = React.useState(false);
	const [uploading, setUploading] = React.useState(0);
	const [fileKey, setFileKey] = React.useState(0);
	const changed = JSON.stringify(form) !== JSON.stringify(initial);
	// autosave: an earlier unsaved draft of this recipe is offered first (Restore / Discard); until then nothing is written
	const storageKey = offerDraft || id ? draftKey(id) : null;
	const [stored, setStored] = React.useState<EditorDraft | null>(() => {
		if (!storageKey) return null;
		const d = readEditorDraft(storageKey);
		if (!d) return null;
		const restored = { ...initial, ...d.form };
		if (JSON.stringify(restored) === JSON.stringify(initial)) {
			clearEditorDraft(storageKey);
			return null;
		}
		return { ...d, form: restored };
	});
	// set once the draft is dropped (saved or discarded): a write still pending must not bring it back
	const closed = React.useRef(false);
	React.useEffect(() => {
		if (!storageKey || stored) return;
		const timer = window.setTimeout(() => {
			if (closed.current) return;
			if (changed) writeEditorDraft(storageKey, form);
			else clearEditorDraft(storageKey);
		}, 600);
		return () => window.clearTimeout(timer);
	}, [form, changed, storageKey, stored]);
	const dropDraft = () => {
		closed.current = true;
		if (storageKey) clearEditorDraft(storageKey);
	};
	const set = <K extends keyof RecipeForm>(k: K, v: RecipeForm[K]) => setForm((f) => ({ ...f, [k]: v }));

	React.useEffect(() => {
		if (!changed) return;
		const onBefore = (e: BeforeUnloadEvent) => e.preventDefault();
		window.addEventListener("beforeunload", onBefore);
		return () => window.removeEventListener("beforeunload", onBefore);
	}, [changed]);

	const back = () => go(id ? `recipe/${id}` : "recipes");
	const discard = () => {
		dropDraft();
		back();
	};
	const cancel = () => (changed ? setConfirmLeave(true) : back());

	const save = async () => {
		if (!form.title.trim()) {
			toast(t("recipe.edit.titleRequired"));
			document.getElementById("edit-title")?.focus();
			return;
		}
		setSaving(true);
		try {
			const fields = recipeFromForm(form, prev);
			dropDraft();
			if (id) {
				await update("recipe", id, fields);
				go(`recipe/${id}`);
				toast(t("recipe.edit.changesSaved"));
			} else {
				const newId = await create("recipe", fields);
				go(`recipe/${newId}`);
				toast(t("recipe.edit.saved"));
			}
		} catch (e) {
			closed.current = false;
			throw e;
		} finally {
			setSaving(false);
		}
	};

	const addPhotos = async (files: FileList | null) => {
		if (!files?.length) return;
		setUploading(files.length);
		const added: RecipeForm["images"] = [];
		for (const f of Array.from(files)) {
			const img = await putImage(new Uint8Array(await f.arrayBuffer()), f.type).catch(() => null);
			if (img) added.push({ hash: img.hash, width: img.width, height: img.height });
			else toast(t("recipe.edit.readFailed", { name: f.name }));
		}
		setForm((f) => ({ ...f, images: [...f.images, ...added.filter((a) => !f.images.some((i) => i.hash === a.hash))] }));
		setUploading(0);
	};

	const toggle = (k: "collectionIds" | "tagIds", value: string) =>
		setForm((f) => ({ ...f, [k]: f[k].includes(value) ? f[k].filter((x) => x !== value) : [...f[k], value] }));

	return (
		<>
			<ScreenBar>{id ? t("recipe.edit.title") : t("recipe.edit.newTitle")}</ScreenBar>
			<Page>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void save();
					}}
					className="grid gap-section"
				>
					<Section title={t("recipe.title")}>
						<Stack>
							<Field label={t("recipe.edit.fieldTitle")} htmlFor="edit-title" required>
								<Input id="edit-title" value={form.title} maxLength={300} onChange={(e) => set("title", e.target.value)} autoFocus={!id} />
							</Field>
							<Field label={t("recipe.edit.description")} htmlFor="edit-summary">
								<Textarea id="edit-summary" rows={2} value={form.summary} onChange={(e) => set("summary", e.target.value)} />
							</Field>
							<Grid cols={4}>
								<Field label={t("recipe.servings")} htmlFor="edit-servings">
									<Input id="edit-servings" inputMode="numeric" value={form.servings} onChange={(e) => set("servings", e.target.value.replace(/[^\d]/g, ""))} />
								</Field>
								<Minutes id="edit-prep" label={t("recipe.prepTime")} value={form.prep} onChange={(v) => set("prep", v)} />
								<Minutes id="edit-cook" label={t("recipe.cookTime")} value={form.cook} onChange={(v) => set("cook", v)} />
								<Minutes id="edit-total" label={t("recipe.totalTime")} value={form.total} onChange={(v) => set("total", v)} hint={t("recipe.edit.totalHint")} />
							</Grid>
						</Stack>
					</Section>

					<Section divided title={t("recipe.photos")}>
						<div className="grid grid-cols-3 gap-group sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]">
							{form.images.map((img, i) => (
								<div key={img.hash} className="group relative">
									<RecipeImage hash={img.hash} />
									{i === 0 && (
										<Badge size="sm" className="absolute top-2 left-2">
											{t("recipe.edit.cover")}
										</Badge>
									)}
									<div className="absolute right-2 bottom-2 flex gap-1">
										{i > 0 && (
											<Button
												type="button"
												size="sm"
												variant="outline"
												onClick={() => setForm((f) => ({ ...f, images: [f.images[i]!, ...f.images.filter((_, j) => j !== i)] }))}
											>
												{t("recipe.edit.cover")}
											</Button>
										)}
										<Button
											type="button"
											size="icon-sm"
											variant="outline"
											aria-label={t("recipe.edit.removePhoto", { n: i + 1 })}
											onClick={() => setForm((f) => ({ ...f, images: f.images.filter((_, j) => j !== i) }))}
										>
											<IconTrash />
										</Button>
									</div>
								</div>
							))}
						</div>
						<FileInput
							key={fileKey}
							accept="image/*"
							multiple
							aria-label={t("recipe.edit.addPhotos")}
							labels={{ choose: t("recipe.edit.addPhotos"), chooseMultiple: t("recipe.edit.addPhotos"), placeholder: uploading ? t("recipe.edit.savingPhotos", { count: uploading }) : "JPEG, PNG, HEIC…", clear: t("common.remove"), clearMultiple: t("common.remove"), count: (n: number) => t("recipe.edit.photoCount", { count: n }) }}
							onChange={(e) => {
								void addPhotos(e.target.files).then(() => setFileKey((k) => k + 1));
							}}
						/>
					</Section>

					<Grid cols={2} gap="section">
						<Section divided title={t("recipe.ingredients")} description={t("recipe.edit.ingredientsHint")}>
							<Textarea
								aria-label={t("recipe.ingredients")}
								rows={14}
								value={form.ingredients}
								onChange={(e) => set("ingredients", e.target.value)}
								placeholder={t("recipe.edit.ingredientsPlaceholder")}
								data-testid="editor-ingredients"
							/>
						</Section>
						<Section divided title={t("recipe.method")} description={t("recipe.edit.stepsHint")}>
							<Textarea
								aria-label={t("recipe.viewSteps")}
								rows={14}
								value={form.steps}
								onChange={(e) => set("steps", e.target.value)}
								placeholder={t("recipe.edit.stepsPlaceholder")}
								data-testid="editor-steps"
							/>
						</Section>
					</Grid>

					<Section divided title={t("recipe.notes")}>
						<Textarea aria-label={t("recipe.notes")} rows={4} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
					</Section>

					<Section divided title={t("recipe.edit.organize")}>
						<Stack>
							<div className="flex flex-wrap items-center gap-2">
								<span className="ml-2 flex items-center" role="radiogroup" aria-label={t("recipe.edit.rating")}>
									{[1, 2, 3, 4, 5].map((n) => (
										<button
											key={n}
											type="button"
											role="radio"
											aria-checked={form.rating === n}
											aria-label={t("recipe.ratingOf", { n })}
											onClick={() => set("rating", form.rating === n ? 0 : n)}
											className="p-0.5 text-accent"
										>
											{n <= form.rating ? <IconStarFilled className="size-5" /> : <IconStar className="size-5 text-muted" />}
										</button>
									))}
								</span>
							</div>
							{folders.length > 0 && (
								<Field label={t("recipe.edit.folders")}>
									<div className="flex flex-wrap gap-2">
										{folders.map((f) => (
											<Chip key={f.id} on={form.collectionIds.includes(f.id)} onClick={() => toggle("collectionIds", f.id)}>
												{f.name}
											</Chip>
										))}
									</div>
								</Field>
							)}
							{tags.length > 0 && (
								<Field label={t("recipe.edit.tags")}>
									<div className="flex flex-wrap gap-2">
										{tags.map((tag) => (
											<Chip key={tag.id} on={form.tagIds.includes(tag.id)} onClick={() => toggle("tagIds", tag.id)}>
												<TagIcon color={tag.color} />
												{tag.name}
											</Chip>
										))}
									</div>
								</Field>
							)}
						</Stack>
					</Section>

					<Section divided title={t("recipe.edit.sourceSection")}>
						<Stack>
							<Grid cols={2}>
								<Field label={t("recipe.edit.link")} htmlFor="edit-url">
									<Input id="edit-url" type="url" value={form.sourceUrl} onChange={(e) => set("sourceUrl", e.target.value)} placeholder="https://" />
								</Field>
								<Field label={t("recipe.edit.source")} htmlFor="edit-source" hint={t("recipe.edit.sourceHint")}>
									<Input id="edit-source" value={form.sourceName} onChange={(e) => set("sourceName", e.target.value)} />
								</Field>
								<Field label={t("recipe.video")} htmlFor="edit-video">
									<Input id="edit-video" type="url" value={form.videoUrl} onChange={(e) => set("videoUrl", e.target.value)} placeholder="https://" />
								</Field>
								<Field label={t("recipe.edit.yield")} htmlFor="edit-yield" hint={t("recipe.edit.yieldHint")}>
									<Input id="edit-yield" value={form.yieldText} onChange={(e) => set("yieldText", e.target.value)} />
								</Field>
							</Grid>
							<Field label={t("recipe.nutrition")} htmlFor="edit-nutrition" hint={t("recipe.edit.nutritionHint")}>
								<Textarea id="edit-nutrition" rows={4} value={form.nutrition} onChange={(e) => set("nutrition", e.target.value)} />
							</Field>
						</Stack>
					</Section>
					{/* at the end of the form: cancel and save (Enter in a field also saves) */}
					<Section divided>
						<Stack direction="row" justify="end" gap="item">
							<Button type="button" variant="outline" onClick={cancel}>
								{t("common.cancel")}
							</Button>
							<Button type="submit" loading={saving} data-testid="editor-save">
								{t("common.save")}
							</Button>
						</Stack>
					</Section>
				</form>
			</Page>
			<AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("recipe.edit.discardTitle")}</AlertDialogTitle>
						<AlertDialogDescription>{t("recipe.edit.discardBody")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("recipe.edit.keepEditing")}</AlertDialogCancel>
						<AlertDialogAction variant="destructive" onClick={discard}>
							{t("recipe.edit.discard")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
			<AlertDialog open={!!stored}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("recipe.edit.draftTitle")}</AlertDialogTitle>
						<AlertDialogDescription>{t("recipe.edit.draftBody", { when: stored ? formatRelative(stored.savedAt) : "" })}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel
							onClick={() => {
								// the earlier draft goes; this editing session autosaves from now on
								dropDraft();
								closed.current = false;
								setStored(null);
							}}
						>
							{t("recipe.edit.draftDiscard")}
						</AlertDialogCancel>
						<AlertDialogAction
							onClick={() => {
								if (stored) setForm(stored.form);
								setStored(null);
							}}
						>
							{t("recipe.edit.draftRestore")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}

function Minutes({ id, label, value, onChange, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string }) {
	return (
		<Field label={label} htmlFor={id} hint={hint}>
			<InputGroup>
				<InputGroupInput id={id} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))} />
				<InputGroupAddon align="inline-end">{t("recipe.edit.minutesUnit")}</InputGroupAddon>
			</InputGroup>
		</Field>
	);
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
	return (
		<button
			type="button"
			aria-pressed={on}
			onClick={onClick}
			className={cn(
				"inline-flex items-center gap-1.5 rounded-full border px-item py-1 text-sm font-semibold transition-colors",
				on ? "border-accent bg-accent text-on-accent" : "border-line text-body hover:bg-ink-soft",
			)}
		>
			{children}
		</button>
	);
}

