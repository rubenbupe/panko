import * as React from "react";
import {
	IconBook2,
	IconCalendarPlus,
	IconChefHat,
	IconCopy,
	IconCopyPlus,
	IconFolderShare,
	IconFolderSymlink,
	IconFileZip,
	IconMarkdown,
	IconPrinter,
	IconShare,
	IconEdit,
	IconExternalLink,
	IconFileText,
	IconFolder,
	IconHistory,
	IconLink,
	IconShoppingCartPlus,
	IconTrash,
	IconSparkles,
	IconPhotoOff,
} from "@tabler/icons-react";
import { toast, type MenuActionList } from "@panko/ui/react";
import { isSectionLine, minutesLabel, parseMinutes, sectionTitle } from "../core";
import { get, remove, restore, write } from "../data/store";
import { getSession, getSpaces, isOnlineSession } from "../data/session";
import { coverHash, ingredientLines, nutritionToText, servingsOf, sourceHost, stepLines, type Recipe } from "../data/recipes";
import { download, exportBackup } from "../data/backup";
import { addLinesToShopping } from "../data/shopping";
import { go, href } from "../router";
import { t } from "../i18n";
import { PlanEntryDialog } from "./PlanEntryDialog";
import { OrganizeDialog } from "./OrganizeDialog";
import { ShoppingPickDialog, type ShoppingPick } from "./ShoppingPickDialog";
import { TransferDialog, type TransferRequest } from "./TransferDialog";
import { transferTargets } from "../data/transfer";
import { COPIED_FIELDS } from "../data/transferPlan";
import { coverCutout } from "@panko/core/domain";
import { aiCutoutState, discardRecipeCutout, getCardPrefs, regenerateCutout } from "../data/cutouts";
import { errorMessage } from "../data/api";

/** "Regenerate thumbnail" and "Discard cutout" (docs/ARCHITECTURE.md §4.6): with cutout cards, for a recipe with a cover
 *  the user can edit. The web has no on-device segmentation, so it only offers the AI. */
function cutoutActions(recipe: Recipe): MenuActionList {
	if (getCardPrefs().cardPhotos !== "cutout" || !coverHash(recipe)) return [];
	if (recipe.spaceId && getSpaces().find((s) => s.id === recipe.spaceId)?.role === "viewer") return [];
	const ai = aiCutoutState();
	const regen = () =>
		void regenerateCutout(recipe)
			.then((r) => r === "failed" && toast.error(t("recipe.cutout.failed")))
			.catch((e: unknown) => toast.error(errorMessage(e)));
	return [
		{ type: "separator" },
		{ type: "sub", label: t("recipe.cutout.menu"), icon: <IconSparkles />, actions: [{ label: t("recipe.cutout.ai"), icon: <IconSparkles />, disabled: !ai.allowed, onSelect: regen }] },
		coverCutout(recipe).state !== "off" && { label: t("recipe.cutout.discard"), icon: <IconPhotoOff />, onSelect: () => void discardRecipeCutout(recipe) },
	];
}

export type RecipeActionOptions = {
	/** also offer Open, Open in new tab and Cook (a card or a row; the recipe's own page has them already) */
	open?: boolean;
	/** the page's scale: what Add to shopping list adds */
	factor?: number;
	/** the servings Add to plan suggests (default: the recipe's) */
	servings?: number;
	/** on the recipe's own page: deleting goes back to the library, and Undo comes back */
	leaveOnDelete?: boolean;
	/** on the recipe's own page: Print / PDF prints it right away (elsewhere it opens the page first) */
	print?: boolean;
};

/**
 * The actions on one recipe, shared by its page's «⋯» menu and the context menu (right click, long press) of its
 * cards and rows. `actionsFor(recipe)` gives the `MenuAction`s; `dialogs` (Add to plan, Folders and tags) must be
 * rendered once by whoever uses the hook.
 */
export function useRecipeActions() {
	const [plan, setPlan] = React.useState<{ open: boolean; recipe: { id: string; title: string; servings: number } } | null>(null);
	const [organize, setOrganize] = React.useState<{ open: boolean; recipe: Recipe } | null>(null);
	// Add to shopping list: the ingredient picker, as from the plan (untick what you have)
	const [shopping, setShopping] = React.useState<ShoppingPick[] | null>(null);
	// Move to… / Copy to… another space (and whether to leave the page of a recipe that was moved away)
	const [transfer, setTransfer] = React.useState<(TransferRequest & { leave: boolean }) | null>(null);

	const actionsFor = React.useCallback((recipe: Recipe, opts: RecipeActionOptions = {}): MenuActionList => {
		const link = href(`recipe/${recipe.id}`);
		const servings = opts.servings ?? servingsOf(recipe);
		return [
			opts.open && { label: t("common.open"), icon: <IconBook2 />, href: link },
			opts.open && { label: t("common.openInNewTab"), icon: <IconExternalLink />, href: link, newTab: true },
			opts.open && {
				label: t("recipe.cook"),
				icon: <IconChefHat />,
				onSelect: () => go(`recipe/${recipe.id}/cook`),
				disabled: !stepLines(recipe).some((l) => !isSectionLine(l)),
			},
			opts.open && { type: "separator" },
			{ label: t("common.edit"), icon: <IconEdit />, onSelect: () => go(`edit/${recipe.id}`) },
			{ label: t("recipe.duplicate"), icon: <IconCopyPlus />, onSelect: () => void duplicateRecipe(recipe) },
			// the edit history lives on the server: signed in, and the recipe in one of the account's spaces
			historyAvailable(recipe) && { label: t("history.title"), icon: <IconHistory />, onSelect: () => go(`recipe/${recipe.id}/history`) },
			{ label: t("recipe.foldersAndTags"), icon: <IconFolder />, onSelect: () => setOrganize({ open: true, recipe }) },
			canTransfer(recipe) && { label: t("recipe.moveTo"), icon: <IconFolderSymlink />, onSelect: () => setTransfer({ mode: "move", recipes: [recipe], leave: !!opts.leaveOnDelete }) },
			canTransfer(recipe) && { label: t("recipe.copyTo"), icon: <IconFolderShare />, onSelect: () => setTransfer({ mode: "copy", recipes: [recipe], leave: false }) },
			{ label: t("recipe.addToPlan"), icon: <IconCalendarPlus />, onSelect: () => setPlan({ open: true, recipe: { id: recipe.id, title: recipe.title, servings } }) },
			{ label: t("recipe.addToShopping"), icon: <IconShoppingCartPlus />, onSelect: () => setShopping([{ key: recipe.id, recipe, factor: opts.factor ?? 1 }]) },
			...cutoutActions(recipe),
			{ type: "separator" },
			// the ways to share it, in one submenu as in the apps (the page's menu and a card's context menu alike)
			{
				type: "sub",
				label: t("common.share"),
				icon: <IconShare />,
				actions: [
					{ label: t("recipe.shareText"), icon: <IconFileText />, onSelect: () => void shareText(recipe.title, recipeText(recipe), undefined, t("recipe.copiedAsText")) },
					{ label: t("recipe.shareMarkdown"), icon: <IconMarkdown />, onSelect: () => void shareText(recipe.title, recipeMarkdown(recipe), undefined, t("recipe.copiedAsMarkdown")) },
					{ label: t("recipe.copyAsText"), icon: <IconCopy />, onSelect: () => void copyText(recipeText(recipe), t("recipe.copiedAsText")) },
					!!recipe.source?.url && { label: t("recipe.shareLink"), icon: <IconLink />, onSelect: () => void shareLink(recipe.title, recipe.source!.url!) },
					{ type: "separator" },
					{ label: t("recipe.print"), icon: <IconPrinter />, onSelect: () => (opts.print ? window.setTimeout(() => window.print(), 50) : printRecipe(recipe.id)) },
					{ label: t("recipe.exportPanko"), icon: <IconFileZip />, onSelect: () => void exportRecipe(recipe) },
				],
			},
			{ type: "separator" },
			{ label: t("recipe.delete"), icon: <IconTrash />, variant: "destructive", onSelect: () => void deleteRecipe(recipe, !!opts.leaveOnDelete) },
		];
	}, []);

	const dialogs = (
		<>
			{plan && <PlanEntryDialog open={plan.open} onOpenChange={(open) => setPlan((p) => p && { ...p, open })} recipe={plan.recipe} />}
			{organize && <OrganizeDialog recipe={organize.recipe} open={organize.open} onOpenChange={(open) => setOrganize((o) => o && { ...o, open })} />}
			<ShoppingPickDialog picks={shopping} onClose={() => setShopping(null)} />
			<TransferDialog request={transfer} onClose={() => setTransfer(null)} onDone={(r) => r.mode === "move" && transfer?.leave && go("recipes")} />
		</>
	);

	return { actionsFor, dialogs };
}

/** the recipe whose page prints itself once it has rendered (Print / PDF from a card or a row) */
let pendingPrint: string | null = null;

/** opens the recipe's page (what gets printed) and prints it there */
export function printRecipe(id: string) {
	pendingPrint = id;
	go(`recipe/${id}`);
}

/** on the recipe's page: whether it was opened to be printed (asks once) */
export function takePendingPrint(id: string): boolean {
	if (pendingPrint !== id) return false;
	pendingPrint = null;
	return true;
}

/** a recipe has an edit history when it is synced: signed in and in one of the account's spaces */
export function historyAvailable(recipe: Pick<Recipe, "spaceId">): boolean {
	return isOnlineSession(getSession()) && !!recipe.spaceId && getSpaces().some((s) => s.id === recipe.spaceId);
}

/** a recipe can be moved or copied when signed in and the account has another space where the user can write */
export function canTransfer(recipe: Pick<Recipe, "spaceId">): boolean {
	return isOnlineSession(getSession()) && transferTargets(recipe.spaceId).length > 0;
}

/** adds `lines` (scaled by `factor`) to the shopping list and says how many went in */
export async function addRecipeToShopping(recipe: Recipe, lines: string[], factor: number) {
	const n = await addLinesToShopping(lines, factor, recipe);
	toast(n ? t("recipe.addedToShopping", { count: n }) : t("recipe.nothingToAdd"), {
		description: recipe.title,
		action: n ? { label: t("recipe.viewList"), onClick: () => go("shopping") } : undefined,
	});
}

/** the fields a copy keeps: everything the recipe is (not its id, dates or trash state); in the same space, its folders and tags too */
const COPIED = [...COPIED_FIELDS, "collectionIds", "tagIds"] as const;

/**
 * Duplicate: a full copy with a new id, «<title> (copy)», in the same space, folders and tags. Photos are shared by
 * hash (content-addressed), so nothing is uploaded again.
 */
export async function duplicateRecipe(recipe: Recipe) {
	const fields: Record<string, unknown> = { title: t("recipe.copyTitle", { title: recipe.title }).slice(0, 300) };
	for (const k of COPIED) if (recipe[k] !== undefined) fields[k] = structuredClone(recipe[k]);
	const [id] = await write([{ type: "recipe", fields: fields as never, space: recipe.spaceId }]);
	toast(t("recipe.duplicated"), {
		description: fields.title as string,
		action: { label: t("common.open"), onClick: () => go(`recipe/${id}`) },
	});
	return id!;
}

/** the recipe as a `.panko` archive of its own (with its photos, folders, tags and cook log): docs/PANKO-FORMAT.md */
export async function exportRecipe(recipe: Recipe) {
	try {
		const space = getSpaces().find((s) => s.id === recipe.spaceId);
		const { blob } = await exportBackup(space?.name ?? "Panko", [recipe.id]);
		download(blob, `${fileSafe(recipe.title) || "panko"}.panko`);
		toast(t("recipe.exported"));
	} catch (e) {
		toast(e instanceof Error ? e.message : t("library.selection.exportFailed"));
	}
}

/** a title as a file name: no path or reserved characters, at most 80 characters */
const fileSafe = (s: string) =>
	s
		.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80);

async function deleteRecipe(recipe: Recipe, leave: boolean) {
	await remove("recipe", recipe.id);
	if (leave) go("recipes");
	toast(t("recipe.deleted", { title: recipe.title }), {
		action: {
			label: t("common.undo"),
			onClick: () => void restore("recipe", recipe.id).then(() => leave && go(`recipe/${recipe.id}`)),
		},
	});
}

export async function copyText(text: string, done: string) {
	try {
		await navigator.clipboard.writeText(text);
		toast(done);
	} catch {
		toast(t("common.copyFailed"));
	}
}

/**
 * The system share sheet (navigator.share) with `text` (and a link); where there is none (most desktop browsers)
 * or it fails for another reason than the person closing it, the text is copied instead.
 */
export async function shareText(title: string, text: string, url: string | undefined, copied: string) {
	const data = { title, text: url && !text.includes(url) ? `${text}\n${url}` : text };
	if (typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare(data))) {
		try {
			await navigator.share(data);
			return;
		} catch (e) {
			if (e instanceof DOMException && e.name === "AbortError") return;
		}
	}
	await copyText(data.text, copied);
}

/** the recipe's source link: the share sheet, or the clipboard where there is none */
async function shareLink(title: string, url: string) {
	if (typeof navigator.share === "function") {
		try {
			await navigator.share({ title, url });
			return;
		} catch (e) {
			if (e instanceof DOMException && e.name === "AbortError") return;
		}
	}
	await copyText(url, t("recipe.linkCopied"));
}

export function recipeText(r: Recipe): string {
	const out = [r.title];
	if (r.summary) out.push("", r.summary);
	const s = servingsOf(r);
	if (s) out.push("", t("recipe.servingsCount", { count: s }));
	out.push("", `${t("recipe.ingredients")}:`, ...ingredientLines(r));
	out.push("", `${t("recipe.method")}:`, ...stepLines(r));
	if (r.notes) out.push("", `${t("recipe.notes")}:`, r.notes);
	if (r.source?.url) out.push("", r.source.url);
	return out.join("\n");
}

/**
 * The recipe as Markdown, like the apps' «Markdown» share: title, source link, summary in italics, servings and
 * times in bold, ingredients as a list and steps numbered (section lines become ### headings), notes, nutrition and
 * the tags as code.
 */
export function recipeMarkdown(r: Recipe): string {
	const out: string[] = [`# ${r.title}`];
	const url = r.source?.url;
	if (url) out.push("", `${t("recipe.source")}: [${sourceHost(r.source) ?? url}](${url})`);
	if (r.summary?.trim()) out.push("", `_${r.summary.trim()}_`);
	const meta: string[] = [];
	const servings = servingsOf(r);
	if (servings) meta.push(`**${t("recipe.servings")}:** ${servings}`);
	const prep = parseMinutes(r.prepTime);
	if (prep) meta.push(`**${t("recipe.prepTime")}:** ${minutesLabel(prep)}`);
	const cook = parseMinutes(r.cookTime);
	if (cook) meta.push(`**${t("recipe.cookTime")}:** ${minutesLabel(cook)}`);
	if (meta.length) out.push("", meta.join(" · "));
	const ingredients = ingredientLines(r).filter((l) => l.trim());
	if (ingredients.length) {
		out.push("", `## ${t("recipe.ingredients")}`, "");
		for (const l of ingredients) {
			if (isSectionLine(l)) out.push("", `### ${sectionTitle(l)}`, "");
			else out.push(`- ${l}`);
		}
	}
	const steps = stepLines(r).filter((l) => l.trim());
	if (steps.length) {
		out.push("", `## ${t("recipe.method")}`, "");
		let n = 0;
		for (const l of steps) {
			if (isSectionLine(l)) out.push("", `### ${sectionTitle(l)}`, "");
			else out.push(`${++n}. ${l}`);
		}
	}
	if (r.notes?.trim()) out.push("", `## ${t("recipe.notes")}`, "", r.notes.trim());
	const nutrition = nutritionToText(r.nutrition);
	if (nutrition) out.push("", `## ${t("recipe.nutrition")}`, "", ...nutrition.split("\n").map((l) => `- ${l}`));
	const tags = r.tagIds.map((id) => get("tag", id)?.name).filter((n): n is string => !!n);
	if (tags.length) out.push("", tags.map((n) => `\`${n}\``).join(" "));
	// collapse the blank lines a section heading right after a title leaves
	return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
