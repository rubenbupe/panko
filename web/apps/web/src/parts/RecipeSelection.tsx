/**
 * Multi-select of recipes in the library lists (parity with iOS `RecipeListScreen.selectionBar`).
 * Entered via «Select recipes» in the «···» menu or with ⌘/Ctrl+click; Shift+click picks a range, ⌘A all, Esc exits.
 * At the bottom, a floating bar with actions on the selected ones.
 */
import * as React from "react";
import { IconCalendarPlus, IconCheck, IconDots, IconDownload, IconFolderShare, IconFolderSymlink, IconPrinter, IconShoppingCartPlus, IconTag, IconTrash, IconX } from "@tabler/icons-react";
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
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	toast,
} from "@panko/ui/react";
import type { Recipe } from "../data/recipes";
import { bulkAddToShopping, bulkDelete, bulkExport } from "../data/bulk";
import { useActiveSpace } from "../data/session";
import { rangeBetween } from "../data/selection";
import { go } from "../router";
import { BulkPrint } from "./BulkPrint";
import { OrganizeDialog } from "./OrganizeDialog";
import { PlanEntryDialog } from "./PlanEntryDialog";
import { TransferDialog, useTransferTargets, type TransferRequest } from "./TransferDialog";
import { t } from "../i18n";

const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
const dialogOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]');

export type RecipeSelection = ReturnType<typeof useRecipeSelection>;

/** selection state over the visible recipes (in order) */
export function useRecipeSelection(visible: Recipe[]) {
	const [selecting, setSelecting] = React.useState(false);
	const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
	const anchor = React.useRef<string | null>(null);
	const order = React.useMemo(() => visible.map((r) => r.id), [visible]);

	// whatever stops being visible (deleted, filtered) leaves the selection
	React.useEffect(() => {
		setSelected((s) => {
			const keep = new Set([...s].filter((id) => order.includes(id)));
			return keep.size === s.size ? s : keep;
		});
		// with nothing left to pick (the list emptied) there's no point in staying in selection mode
		if (order.length === 0) setSelecting(false);
	}, [order]);

	const start = React.useCallback((ids: string[] = []) => {
		setSelecting(true);
		setSelected(new Set(ids));
		anchor.current = ids.at(-1) ?? null;
	}, []);
	const exit = React.useCallback(() => {
		setSelecting(false);
		setSelected(new Set());
		anchor.current = null;
	}, []);
	const all = React.useCallback(() => {
		setSelecting(true);
		setSelected(new Set(order));
	}, [order]);
	const none = React.useCallback(() => setSelected(new Set()), []);

	/** click on a card or row: returns true if the selection handled it (don't navigate) */
	const onItemClick = (id: string, e: React.MouseEvent) => {
		const toggleKey = e.metaKey || e.ctrlKey;
		if (!selecting && !toggleKey && !e.shiftKey) return false;
		e.preventDefault();
		const range = e.shiftKey && anchor.current ? rangeBetween(order, anchor.current, id) : [];
		if (range.length) {
			setSelecting(true);
			setSelected((s) => new Set([...s, ...range]));
			return true;
		}
		setSelecting(true);
		setSelected((s) => {
			const next = new Set(s);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
		anchor.current = id;
		return true;
	};

	React.useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (typing(e.target) || dialogOpen()) return;
			if (e.key === "Escape" && selecting) {
				e.preventDefault();
				exit();
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && order.length) {
				e.preventDefault();
				all();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [selecting, order, exit, all]);

	const chosen = React.useMemo(() => visible.filter((r) => selected.has(r.id)), [visible, selected]);
	return { selecting, selected, chosen, start, exit, all, none, onItemClick, allSelected: order.length > 0 && selected.size === order.length };
}

/** the checkbox over the card or in the row (visual only: the card, acting as the checkbox, takes the click) */
export function SelectionMark({ selected, className }: { selected: boolean; className?: string }) {
	return (
		<span aria-hidden className={`check grid shrink-0 place-items-center ${className ?? ""}`} data-state={selected ? "checked" : "unchecked"}>
			{selected && <IconCheck className="size-3" stroke={3.5} />}
		</span>
	);
}

/** floating bar with actions on the selected recipes */
export function SelectionBar({ sel }: { sel: RecipeSelection }) {
	const space = useActiveSpace();
	const [organizing, setOrganizing] = React.useState(false);
	const [planning, setPlanning] = React.useState(false);
	const [deleting, setDeleting] = React.useState(false);
	const [exporting, setExporting] = React.useState(false);
	const [printing, setPrinting] = React.useState<Recipe[] | null>(null);
	const [transfer, setTransfer] = React.useState<TransferRequest | null>(null);
	// the selection is all from the active space: where it can go (none: no Move to… / Copy to…)
	const targets = useTransferTargets(sel.chosen);
	if (!sel.selecting) return null;
	const chosen = sel.chosen;
	const count = chosen.length;
	const empty = count === 0;

	return (
		<>
			{/* ds-check-ignore: on mobile it sits above the bottom tabs and the iPhone safe area (env()) */}
			<div className="pointer-events-none fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 md:bottom-6 flex justify-center p-page">
				<div
					role="toolbar"
					aria-label={t("library.selection.toolbar")}
					data-testid="selection-bar"
					className="pointer-events-auto flex max-w-full items-center gap-2 overflow-x-auto rounded-full border border-line bg-paper p-card shadow-card"
				>
					<span className="shrink-0 text-sm font-semibold text-navy" aria-live="polite">
						{t("library.selection.count", { count })}
					</span>
					<Button size="sm" variant="outline" disabled={empty} onClick={() => setOrganizing(true)} data-testid="bulk-organize">
						<IconTag />
						<span className="max-sm:sr-only">{t("library.organize.title")}</span>
					</Button>
					<Button
						size="sm"
						variant="outline"
						disabled={empty}
						loading={exporting}
						data-testid="bulk-export"
						onClick={async () => {
							setExporting(true);
							try {
								await bulkExport(chosen, space?.name ?? "Panko");
							} catch (e) {
								toast(e instanceof Error ? e.message : t("library.selection.exportFailed"));
							} finally {
								setExporting(false);
							}
						}}
					>
						<IconDownload />
						<span className="max-sm:sr-only">{t("library.selection.export")}</span>
					</Button>
					<Button size="sm" variant="destructive-outline" disabled={empty} onClick={() => setDeleting(true)} data-testid="bulk-delete">
						<IconTrash />
						<span className="max-sm:sr-only">{t("common.delete")}</span>
					</Button>
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button size="icon-sm" variant="ghost" aria-label={t("common.more")} disabled={empty} data-testid="bulk-more">
								<IconDots />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" side="top">
							<DropdownMenuItem onSelect={() => setPlanning(true)}>
								<IconCalendarPlus />
								{t("library.selection.addToPlan")}
							</DropdownMenuItem>
							<DropdownMenuItem
								onSelect={async () => {
									const n = await bulkAddToShopping(chosen);
									toast(n ? t("library.selection.addedToShopping", { count: n }) : t("library.selection.nothingToAdd"), {
										description: count === 1 ? chosen[0]!.title : t("library.selection.fromRecipes", { count }),
										action: n ? { label: t("library.selection.viewList"), onClick: () => go("shopping") } : undefined,
									});
								}}
							>
								<IconShoppingCartPlus />
								{t("library.selection.addToShopping")}
							</DropdownMenuItem>
							{/* one print (or PDF) with each selected recipe on its own page */}
							<DropdownMenuItem onSelect={() => setPrinting(chosen)} data-testid="bulk-print">
								<IconPrinter />
								{t("recipe.print")}
							</DropdownMenuItem>
							{targets.length > 0 && (
								<>
									<DropdownMenuSeparator />
									<DropdownMenuItem onSelect={() => setTransfer({ mode: "move", recipes: chosen })} data-testid="bulk-move">
										<IconFolderSymlink />
										{t("recipe.moveTo")}
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setTransfer({ mode: "copy", recipes: chosen })} data-testid="bulk-copy">
										<IconFolderShare />
										{t("recipe.copyTo")}
									</DropdownMenuItem>
								</>
							)}
							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={sel.exit}>
								<IconX />
								{t("library.selection.exit")}
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</div>

			<BulkPrint recipes={printing} onDone={() => setPrinting(null)} />
			<OrganizeDialog recipes={chosen} open={organizing} onOpenChange={setOrganizing} />
			<PlanEntryDialog open={planning} onOpenChange={setPlanning} many={chosen} />
			<TransferDialog request={transfer} onClose={() => setTransfer(null)} onDone={sel.exit} />
			<AlertDialog open={deleting} onOpenChange={setDeleting}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{count === 1 ? t("library.selection.deleteOne", { title: chosen[0]?.title ?? "" }) : t("library.selection.deleteMany", { count })}</AlertDialogTitle>
						<AlertDialogDescription>{t("library.selection.deleteHint")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							data-testid="bulk-delete-confirm"
							onClick={async () => {
								await bulkDelete(chosen);
								sel.exit();
							}}
						>
							{t("common.delete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
