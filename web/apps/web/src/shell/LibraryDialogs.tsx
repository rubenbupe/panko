import * as React from "react";
import { Button, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, Field, Input, Stack, cn } from "@panko/ui/react";
import type { TagColor } from "../core";
import { createTag, tagColors, updateTag, type Tag } from "../data/library";
import { t } from "../i18n";
import { TagSwatch } from "../parts/tags";

/** a name for a new folder, a renamed one… */
export function NameDialog({
	open,
	title,
	label,
	initial,
	submitLabel,
	onClose,
	onSubmit,
}: {
	open: boolean;
	title: string;
	label: string;
	initial: string;
	submitLabel: string;
	onClose: () => void;
	onSubmit: (name: string) => Promise<void> | void;
}) {
	const [name, setName] = React.useState(initial);
	const [busy, setBusy] = React.useState(false);
	React.useEffect(() => {
		if (open) setName(initial);
	}, [open, initial]);
	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) return;
		setBusy(true);
		try {
			await onSubmit(name.trim());
			onClose();
		} finally {
			setBusy(false);
		}
	};
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent closeLabel={t("common.close")} size="sm">
				<form onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
					</DialogHeader>
					<DialogBody>
						<Field label={label} htmlFor="name-dialog">
							<Input id="name-dialog" autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
						</Field>
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							{t("common.cancel")}
						</Button>
						<Button type="submit" loading={busy} disabled={!name.trim()}>
							{submitLabel}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** the colour picker of a tag: the apps' ten colours */
export function TagColorPicker({ value, onChange }: { value: TagColor; onChange: (c: TagColor) => void }) {
	return (
		<div role="radiogroup" aria-label={t("library.tag.color")} className="flex flex-wrap gap-2">
			{tagColors().map((c) => (
				<button
					key={c.id}
					type="button"
					role="radio"
					aria-checked={value === c.id}
					aria-label={c.label}
					title={c.label}
					onClick={() => onChange(c.id)}
					className={cn("grid size-8 place-items-center rounded-full outline-offset-2 hover:bg-tint", value === c.id && "outline-2 outline-accent")}
				>
					<TagSwatch color={c.id} className="size-5" />
				</button>
			))}
		</div>
	);
}

/** edits a tag, or creates one when `tag` is "new" */
export function TagDialog({ tag, onClose }: { tag: Tag | "new" | null; onClose: () => void }) {
	const [name, setName] = React.useState("");
	const [color, setColor] = React.useState<TagColor>("blue");
	React.useEffect(() => {
		if (tag === "new") {
			setName("");
			setColor("blue");
		} else if (tag) {
			setName(tag.name);
			setColor(tag.color);
		}
	}, [tag]);
	return (
		<Dialog open={!!tag} onOpenChange={(o) => !o && onClose()}>
			<DialogContent closeLabel={t("common.close")} size="sm">
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						if (!tag || !name.trim()) return;
						if (tag === "new") await createTag(name.trim().slice(0, 60), color);
						else await updateTag(tag.id, { name: name.trim().slice(0, 60), color });
						onClose();
					}}
				>
					<DialogHeader>
						<DialogTitle>{tag === "new" ? t("library.tag.new") : t("library.tag.edit")}</DialogTitle>
					</DialogHeader>
					<DialogBody>
						<Stack>
							<Field label={t("library.tag.name")} htmlFor="tag-name">
								<Input id="tag-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
							</Field>
							<Field label={t("library.tag.color")}>
								<TagColorPicker value={color} onChange={setColor} />
							</Field>
						</Stack>
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							{t("common.cancel")}
						</Button>
						<Button type="submit" disabled={!name.trim()}>
							{t("common.save")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
