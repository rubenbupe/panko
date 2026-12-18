import * as React from "react";
import { IconBell, IconClock, IconPencil, IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlus, IconTrash } from "@tabler/icons-react";
import {
	Button,
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	Input,
	Popover,
	PopoverContent,
	PopoverTrigger,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	cn,
} from "@panko/ui/react";
import { timerClock, timerLabel } from "../core";
import { useBlobUrl } from "../data/blobs";
import { t } from "../i18n";
import {
	addMinutes,
	cancelTimer,
	fractionLeft,
	isFinished,
	leftSeconds,
	revealTimer,
	setRemaining,
	startTimer,
	timerTitle,
	togglePause,
	useNow,
	useRevealedTimer,
	useTimers,
	type Timer,
	type TimerSource,
} from "../state/timers";

/* «New timer» from anywhere (a recipe's page, the search): the mounted dock opens its duration dialog */
const newTimerListeners = new Set<(source: TimerSource) => void>();
/** opens the «New timer» dialog; the timer started from it carries `source` (a recipe's id, title and photo) */
export function requestNewTimer(source: TimerSource = {}) {
	for (const l of newTimerListeners) l(source);
}

/**
 * The running timers (TimerStackView on iOS): a pill in a corner of the app with the most urgent timer (its
 * recipe's photo, title, countdown and a thin bar; more timers peek out behind it) that opens into a list of
 * cards with pause/resume, +1 min, edit and remove. `corner`: floating over the app (the shell); `inline`: a
 * pill inside a bar (cook mode, which covers the shell).
 */
export function TimerDock({ placement = "corner", className }: { placement?: "corner" | "inline"; className?: string }) {
	const timers = useTimers();
	const revealed = useRevealedTimer();
	const [open, setOpen] = React.useState(false);
	const [editing, setEditing] = React.useState<Timer | "new" | null>(null);
	const [source, setSource] = React.useState<TimerSource>({});
	const now = useNow(timers.length > 0);
	const startNew = React.useCallback((from: TimerSource = {}) => {
		setOpen(false);
		setSource(from);
		setEditing("new");
	}, []);
	React.useEffect(() => {
		newTimerListeners.add(startNew);
		return () => void newTimerListeners.delete(startNew);
	}, [startNew]);

	// a step's chip pressed again: open the list with that timer highlighted
	React.useEffect(() => {
		if (!revealed) return;
		setOpen(true);
		const id = window.setTimeout(() => revealTimer(null), 1600);
		return () => window.clearTimeout(id);
	}, [revealed]);
	React.useEffect(() => {
		if (!timers.length) setOpen(false);
	}, [timers.length]);

	const dialog = editing && <DurationDialog editing={editing} source={source} onClose={() => setEditing(null)} />;
	if (!timers.length) return dialog || null;
	// ringing first, then running (soonest first), then paused
	const rank = (x: Timer) => (isFinished(x, now) ? 0 : x.pausedLeft === null ? 1 : 2);
	const sorted = [...timers].sort((a, b) => rank(a) - rank(b) || leftSeconds(a, now) - leftSeconds(b, now));
	const top = sorted[0]!;

	return (
		<>
			<Popover open={open} onOpenChange={setOpen}>
				<div
					className={cn("flex items-center gap-2", placement === "corner" && "timer-dock", className)}
					// the countdown is read by its label; the list announces itself when opened
				>
					<PopoverTrigger asChild>
						<button type="button" className="timer-pill" data-finished={isFinished(top, now) ? "" : undefined} aria-label={pillLabel(top, now, timers.length - 1)}>
							{timers.length > 1 && (
								<span aria-hidden="true" className="timer-peek" data-depth={Math.min(2, timers.length - 1)} />
							)}
							<TimerThumb timer={top} size="md" paused={top.pausedLeft !== null} />
							<span className="grid min-w-0 text-left">
								<span className="max-w-32 truncate text-xs font-semibold opacity-80">{top.recipeTitle ?? t("timer.title")}</span>
								<span className="font-display text-lg leading-tight font-bold tabular-nums">{isFinished(top, now) ? "00:00" : timerClock(leftSeconds(top, now))}</span>
								{!isFinished(top, now) && <TimerBar fraction={fractionLeft(top, now)} paused={top.pausedLeft !== null} thin />}
							</span>
							{isFinished(top, now) && <IconBell className="timer-bell size-5" aria-hidden="true" />}
						</button>
					</PopoverTrigger>
					{/* «+»: another timer by hand, without opening the list */}
					{placement === "corner" && (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button variant="outline" size="icon" round aria-label={t("timer.new")} onClick={() => startNew()}>
									<IconPlus />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{t("timer.new")}</TooltipContent>
						</Tooltip>
					)}
				</div>
				<PopoverContent align="end" side={placement === "corner" ? "top" : "bottom"} className="timer-list grid max-h-[70vh] w-80 gap-2 overflow-y-auto" aria-label={t("timer.list")}>
					{sorted.map((x) => (
						<TimerCard key={x.id} timer={x} now={now} highlighted={revealed === x.id} onEdit={() => setEditing(x)} />
					))}
					{/* in the corner the «+» beside the pill already adds one; inline (cook mode) there is no «+» */}
					{placement !== "corner" && (
						<Button variant="ghost" size="sm" className="justify-self-start" onClick={() => startNew()}>
							<IconPlus />
							{t("timer.new")}
						</Button>
					)}
				</PopoverContent>
			</Popover>
			{dialog}
		</>
	);
}

function pillLabel(x: Timer, now: number, more: number) {
	const base = `${timerTitle(x)}, ${isFinished(x, now) ? t("timer.finished") : timerLabel(leftSeconds(x, now))}`;
	return `${base}${more > 0 ? ` ${t("timer.more", { count: more })}` : ""}. ${t("timer.show")}`;
}

/** the recipe's photo, or a neutral clock for a timer without one */
function TimerThumb({ timer, size, paused }: { timer: Timer; size: "sm" | "md"; paused?: boolean }) {
	const url = useBlobUrl(timer.cover, "thumb");
	const box = size === "md" ? "size-9 rounded-xl" : "size-6 rounded-lg";
	if (!url)
		return (
			<span aria-hidden="true" className={cn("grid shrink-0 place-items-center bg-tint text-navy", box)}>
				<IconClock className={size === "md" ? "size-5" : "size-4"} />
			</span>
		);
	return <img src={url} alt="" aria-hidden="true" className={cn("shrink-0 object-cover", box, paused && "grayscale")} />;
}

function TimerBar({ fraction, paused, thin, finished }: { fraction: number; paused?: boolean; thin?: boolean; finished?: boolean }) {
	return (
		<span aria-hidden="true" className={cn("block w-full overflow-hidden rounded-full bg-tint", thin ? "h-1" : "h-1.5")}>
			<span
				className={cn("block h-full rounded-full transition-[width] duration-500 ease-linear", finished ? "bg-success" : paused ? "bg-muted" : "bg-accent")}
				style={{ width: `${Math.max(2, fraction * 100)}%` }}
			/>
		</span>
	);
}

function TimerCard({ timer: x, now, highlighted, onEdit }: { timer: Timer; now: number; highlighted: boolean; onEdit: () => void }) {
	const finished = isFinished(x, now);
	const paused = x.pausedLeft !== null;
	return (
		<article className={cn("timer-card grid gap-2 border border-line bg-paper", highlighted && "ring-2 ring-accent")} data-finished={finished ? "" : undefined}>
			<header className="flex min-w-0 items-center gap-2">
				{(x.cover || x.recipeId) && <TimerThumb timer={x} size="sm" paused={paused} />}
				{x.step && (
					<span className={cn("grid h-5 min-w-5 place-items-center rounded-md px-1 text-xs font-extrabold text-on-accent tabular-nums", finished ? "bg-success" : "bg-accent")}>{x.step}</span>
				)}
				<span className="min-w-0 truncate text-sm font-semibold text-muted">{x.recipeTitle ?? t("timer.title")}</span>
			</header>
			<div className="flex items-center gap-2" aria-label={`${timerTitle(x)}, ${finished ? t("timer.finished") : timerLabel(leftSeconds(x, now))}`} role="group">
				<span className={cn("font-display text-3xl font-bold tabular-nums", paused ? "text-muted" : "text-navy")}>{finished ? "00:00" : timerClock(leftSeconds(x, now))}</span>
				<span className="flex-1" />
				{finished ? (
					<span className="timer-bell grid size-8 place-items-center rounded-full bg-success text-on-success" aria-hidden="true">
						<IconBell className="size-4" />
					</span>
				) : paused ? (
					<IconPlayerPauseFilled className="size-4 text-muted" aria-hidden="true" />
				) : null}
			</div>
			<TimerBar fraction={finished ? 1 : fractionLeft(x, now)} paused={paused} finished={finished} />
			{/* one segmented bar: pause/resume · +1 min · edit · remove */}
			<div className="timer-controls flex h-9 items-stretch overflow-hidden bg-tint">
				{!finished && (
					<Segment label={paused ? t("timer.resume") : t("timer.pause")} onClick={() => togglePause(x.id)}>
						{paused ? <IconPlayerPlayFilled className="size-4" /> : <IconPlayerPauseFilled className="size-4" />}
					</Segment>
				)}
				<Segment label={t("timer.addMinute")} onClick={() => addMinutes(x.id, 1)}>
					<span className="text-sm font-bold">+1</span>
				</Segment>
				<Segment label={t("timer.edit")} onClick={onEdit}>
					<IconPencil className="size-4" />
				</Segment>
				<Segment label={finished ? t("timer.dismiss") : t("timer.cancel")} onClick={() => cancelTimer(x.id)} destructive>
					<IconTrash className="size-4" />
				</Segment>
			</div>
		</article>
	);
}

function Segment({ label, onClick, destructive, children }: { label: string; onClick: () => void; destructive?: boolean; children: React.ReactNode }) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={onClick}
			className={cn(
				"grid flex-1 place-items-center border-l border-line first:border-l-0 hover:bg-line-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
				destructive ? "text-destructive" : "text-navy",
			)}
		>
			{children}
		</button>
	);
}

const PRESETS = [1, 3, 5, 10, 15, 20, 30, 45, 60];

/** «Edit» (time left) or a new timer by hand: hours, minutes and seconds, plus quick durations */
export function DurationDialog({ editing, source, onClose }: { editing: Timer | "new"; source?: TimerSource; onClose: () => void }) {
	const initial = editing === "new" ? 300 : Math.max(60, leftSeconds(editing));
	const [h, setH] = React.useState(Math.floor(initial / 3600));
	const [m, setM] = React.useState(Math.floor((initial % 3600) / 60));
	const [s, setS] = React.useState(initial % 60);
	const total = h * 3600 + m * 60 + s;
	const set = (secs: number) => {
		setH(Math.floor(secs / 3600));
		setM(Math.floor((secs % 3600) / 60));
		setS(secs % 60);
	};
	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		if (total <= 0) return;
		if (editing === "new") startTimer(total, source);
		else setRemaining(editing.id, total);
		onClose();
	};
	const num = (v: string, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent size="sm" closeLabel={t("common.close")}>
				<form onSubmit={submit} className="contents">
					<DialogHeader>
						<DialogTitle>{editing === "new" ? t("timer.newTitle") : t("timer.editTitle")}</DialogTitle>
						{editing === "new" && source?.recipeTitle && <DialogDescription>{source.recipeTitle}</DialogDescription>}
					</DialogHeader>
					<DialogBody>
						<div className="grid gap-group">
							<div className="grid grid-cols-3 gap-item">
								<Field label={t("timer.hours")} htmlFor="timer-h">
									<Input id="timer-h" type="number" inputMode="numeric" min={0} max={23} value={h} onChange={(e) => setH(num(e.target.value, 23))} className="text-center tabular-nums" />
								</Field>
								<Field label={t("timer.minutes")} htmlFor="timer-m">
									<Input id="timer-m" type="number" inputMode="numeric" min={0} max={59} value={m} onChange={(e) => setM(num(e.target.value, 59))} className="text-center tabular-nums" autoFocus />
								</Field>
								<Field label={t("timer.seconds")} htmlFor="timer-s">
									<Input id="timer-s" type="number" inputMode="numeric" min={0} max={59} value={s} onChange={(e) => setS(num(e.target.value, 59))} className="text-center tabular-nums" />
								</Field>
							</div>
							<div role="group" aria-label={t("timer.presets")} className="flex flex-wrap gap-2">
								{PRESETS.map((p) => (
									<Button key={p} type="button" size="sm" variant={total === p * 60 ? "primary" : "outline"} onClick={() => set(p * 60)}>
										{timerLabel(p * 60)}
									</Button>
								))}
							</div>
						</div>
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>
							{t("common.cancel")}
						</Button>
						<Button type="submit" disabled={total <= 0}>
							{editing === "new" ? t("timer.start") : t("timer.save")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
