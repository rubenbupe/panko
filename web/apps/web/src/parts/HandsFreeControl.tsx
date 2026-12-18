import * as React from "react";
import { IconHandOff, IconHandStop, IconMoodSmile } from "@tabler/icons-react";
import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Popover,
	PopoverContent,
	PopoverTrigger,
	SegmentedChoice,
	Stack,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
} from "@panko/ui/react";
import { t } from "../i18n";
import { handsFreeOptions, type HandsFree } from "../state/settings";
import type { HandsFreeStatus } from "../handsfree/useHandsFree";

const ICON = {
	off: IconHandOff,
	face: IconMoodSmile,
	hand: IconHandStop,
} as const;

/**
 * Cook mode's hands-free button (as the apps' More → Hands-free): its icon is the mode; while the camera runs a dot
 * shows whether it can see you (green) or not (amber), and a ring pulses each time a gesture fires. It opens the
 * mode choice with how each gesture works and the privacy note.
 */
export function HandsFreeControl({
	mode,
	onMode,
	status,
	tracking,
	pulse,
}: {
	mode: HandsFree;
	onMode: (m: HandsFree) => void;
	status: HandsFreeStatus;
	tracking: boolean;
	pulse: number;
}) {
	const Icon = ICON[mode];
	const live = status === "running";
	const label = live
		? tracking
			? t("cook.handsFree.tracking")
			: t("cook.handsFree.searching")
		: status === "loading"
			? t("cook.handsFree.loading")
			: t("cook.handsFree");
	return (
		<Popover>
			<span className="relative inline-flex">
				<Tooltip>
					<TooltipTrigger asChild>
						<PopoverTrigger asChild>
							<Button variant={mode === "off" ? "outline" : "primary"} size="icon-sm" round aria-label={label} className="relative">
								<Icon />
								{pulse > 0 && <span key={pulse} aria-hidden className="hands-free-ring" />}
							</Button>
						</PopoverTrigger>
					</TooltipTrigger>
					<TooltipContent>{label}</TooltipContent>
				</Tooltip>
				{/* outside the button: its rounded clip would cut the dot */}
				{(live || status === "loading") && (
					<span
						aria-hidden
						className={cn(
							"pointer-events-none absolute -top-1 -right-1 z-10 size-3 rounded-full ring-2 ring-background",
							status === "loading" ? "animate-pulse bg-muted" : tracking ? "bg-success" : "bg-warning",
						)}
					/>
				)}
			</span>
			<PopoverContent align="end" className="w-80">
				<Stack gap="group">
					<p className="font-bold">{t("cook.handsFree")}</p>
					<SegmentedChoice size="sm" aria-label={t("cook.handsFree")} value={mode} onValueChange={(v) => onMode(v as HandsFree)} options={handsFreeOptions()} />
					<HandsFreeHelp mode={mode} />
					<p className="text-xs text-muted">{t("cook.handsFree.privacy")}</p>
				</Stack>
			</PopoverContent>
		</Popover>
	);
}

/** what each gesture does (both modes when it's off) */
function HandsFreeHelp({ mode }: { mode: HandsFree }) {
	// a single mode shows just its gestures; with it off, both lists so the user can pick
	const section = (title: string | null, lines: string[]) => (
		<div key={title ?? "gestures"}>
			{title && <p className="text-xs font-bold tracking-wide text-muted uppercase">{title}</p>}
			<ul className="mt-1 grid gap-0.5 text-sm">
				{lines.map((l) => (
					<li key={l}>{l}</li>
				))}
			</ul>
		</div>
	);
	const face = [t("cook.handsFree.helpWinkRight"), t("cook.handsFree.helpWinkLeft"), t("cook.handsFree.helpMouth")];
	const hand = [t("cook.handsFree.helpPointRight"), t("cook.handsFree.helpPointLeft"), t("cook.handsFree.helpThumbUp"), t("cook.handsFree.helpPalm")];
	if (mode === "face") return section(null, face);
	if (mode === "hand") return section(null, hand);
	return (
		<>
			{section(t("cook.handsFree.face"), face)}
			{section(t("cook.handsFree.hand"), hand)}
		</>
	);
}

/** why the camera is needed, before the browser asks; and what to do when it was refused */
export function HandsFreeDialogs({ status, onContinue, onTurnOff }: { status: HandsFreeStatus; onContinue: () => void; onTurnOff: () => void }) {
	const [dismissedDenied, setDismissedDenied] = React.useState(false);
	React.useEffect(() => {
		if (status !== "denied") setDismissedDenied(false);
	}, [status]);
	return (
		<>
			<Dialog open={status === "consent"} onOpenChange={(o) => !o && onTurnOff()}>
				<DialogContent size="sm" closeLabel={t("cook.handsFree.turnOff")}>
					<DialogHeader>
						<DialogTitle>{t("cook.handsFree.cameraTitle")}</DialogTitle>
						<DialogDescription>{t("cook.handsFree.cameraExplain")}</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline" onClick={onTurnOff}>
							{t("cook.handsFree.turnOff")}
						</Button>
						<Button onClick={onContinue}>{t("common.continue")}</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<Dialog open={status === "denied" && !dismissedDenied} onOpenChange={(o) => !o && setDismissedDenied(true)}>
				<DialogContent size="sm" closeLabel={t("common.close")}>
					<DialogHeader>
						<DialogTitle>{t("cook.handsFree.deniedTitle")}</DialogTitle>
						<DialogDescription>{t("cook.handsFree.denied")}</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline" onClick={onTurnOff}>
							{t("cook.handsFree.turnOff")}
						</Button>
						<Button onClick={() => setDismissedDenied(true)}>{t("common.ok")}</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
