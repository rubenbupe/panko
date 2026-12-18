import * as React from "react";
import { IconChefHat, IconDots, IconNote, IconPencil, IconTrash } from "@tabler/icons-react";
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
	Dialog,
	DialogBody,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	Section,
	Stack,
	Textarea,
	Timeline,
	TimelineContent,
	TimelineItem,
	TimelineMarker,
	TimelineTime,
	TimelineTitle,
	toast,
} from "@panko/ui/react";
import { remove, update, type Rec } from "../data/store";
import { formatDateTime, t } from "../i18n";
import { relativeDay } from "./common";

/** entries shown before «Show all» */
const SHOWN = 5;

export type CookEntryRec = Rec<"cookLog">;

/** the most recent cook with a note (`cooked` newest first) */
export const lastNoted = (cooked: CookEntryRec[]) => cooked.find((c) => (c.note ?? "").trim());

/** «Last note»: the newest note from the history, above the ingredients and steps */
export function LastCookNote({ entry }: { entry: CookEntryRec }) {
	return (
		<aside aria-label={t("recipe.history.lastNote")} className="flex items-start gap-group rounded-2xl border border-line border-l-4 border-l-accent bg-paper p-card">
			<IconNote aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent-ink" />
			<div className="grid min-w-0 gap-1">
				<p className="text-xs font-bold tracking-wide text-muted uppercase">
					{t("recipe.history.lastNote")} · <span className="normal-case">{relativeDay(entry.cookedAt)}</span>
				</p>
				<p className="leading-relaxed whitespace-pre-line text-body">{entry.note}</p>
			</div>
		</aside>
	);
}

/**
 * «Cooking log»: how many times the recipe was cooked and when last, then each time (date, servings, note), newest
 * first. A time's note can be edited, and a time deleted (a tombstone, after confirming).
 */
export function CookHistorySection({ cooked }: { cooked: CookEntryRec[] }) {
	const [editing, setEditing] = React.useState<CookEntryRec | null>(null);
	const [deleting, setDeleting] = React.useState<CookEntryRec | null>(null);
	const [all, setAll] = React.useState(false);
	if (!cooked.length) return null;
	const shown = all ? cooked : cooked.slice(0, SHOWN);
	return (
		<Section
			divided
			title={t("recipe.history")}
			description={t("recipe.history.summary", { count: cooked.length, when: relativeDay(cooked[0]!.cookedAt) })}
			className="no-print"
		>
			<Stack gap="group">
				<Timeline size="sm" aria-label={t("recipe.historyLabel")}>
					{shown.map((c, i) => (
						<TimelineItem key={c.id}>
							<TimelineMarker variant={i === 0 ? "accent" : undefined}>
								<IconChefHat />
							</TimelineMarker>
							<div className="flex items-start gap-2">
								<div className="grid min-w-0 flex-1">
									<TimelineTime dateTime={new Date(c.cookedAt).toISOString()} title={formatDateTime(c.cookedAt)}>
										{relativeDay(c.cookedAt)}
									</TimelineTime>
									<TimelineTitle>{c.servings ? t("recipe.cookedFor", { servings: t("recipe.servingsCount", { count: c.servings }) }) : t("recipe.cooked")}</TimelineTitle>
									{(c.note ?? "").trim() && <TimelineContent className="whitespace-pre-line">{c.note}</TimelineContent>}
								</div>
								<div className="-mt-1 shrink-0">
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<Button variant="ghost" size="icon-sm" round aria-label={t("recipe.history.entryActions")}>
												<IconDots />
											</Button>
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end">
											<DropdownMenuItem onSelect={() => setEditing(c)}>
												<IconPencil />
												{(c.note ?? "").trim() ? t("recipe.history.editNote") : t("recipe.history.addNote")}
											</DropdownMenuItem>
											<DropdownMenuSeparator />
											<DropdownMenuItem variant="destructive" onSelect={() => setDeleting(c)}>
												<IconTrash />
												{t("recipe.history.delete")}
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								</div>
							</div>
						</TimelineItem>
					))}
				</Timeline>
				{!all && cooked.length > SHOWN && (
					<Button variant="outline" size="sm" className="self-start" onClick={() => setAll(true)}>
						{t("recipe.history.showAll", { count: cooked.length })}
					</Button>
				)}
			</Stack>
			<NoteDialog entry={editing} onClose={() => setEditing(null)} />
			<AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
				<AlertDialogContent size="sm">
					<AlertDialogHeader>
						<AlertDialogTitle>{t("recipe.history.deleteTitle")}</AlertDialogTitle>
						<AlertDialogDescription>{t("recipe.history.deleteMessage")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={async () => {
								if (!deleting) return;
								await remove("cookLog", deleting.id);
								setDeleting(null);
								toast(t("recipe.history.deleted"));
							}}
						>
							{t("common.delete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Section>
	);
}

function NoteDialog({ entry, onClose }: { entry: CookEntryRec | null; onClose: () => void }) {
	const [note, setNote] = React.useState("");
	React.useEffect(() => setNote(entry?.note ?? ""), [entry]);
	const save = async () => {
		if (!entry) return;
		await update("cookLog", entry.id, { note: note.trim().slice(0, 2000) });
		onClose();
		toast(t("recipe.history.noteSaved"));
	};
	return (
		<Dialog open={!!entry} onOpenChange={(open) => !open && onClose()}>
			<DialogContent size="sm" closeLabel={t("common.close")}>
				<DialogHeader>
					<DialogTitle>{entry ? t("recipe.history.noteTitle", { when: relativeDay(entry.cookedAt) }) : ""}</DialogTitle>
				</DialogHeader>
				<DialogBody>
					<Textarea
						aria-label={t("recipe.cook.noteLabel")}
						rows={5}
						maxLength={2000}
						autoFocus
						placeholder={t("recipe.cook.notePlaceholder")}
						value={note}
						onChange={(e) => setNote(e.target.value)}
					/>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						{t("common.cancel")}
					</Button>
					<Button onClick={() => void save()}>{t("common.save")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
