/**
 * Cooking timers (TimerCenter on iOS): started from a step's duration (or by hand), they live in the app shell,
 * keep running across screens and survive reloads (localStorage). When one ends it rings (beep + toast; a system
 * notification if permission was granted) and stays as "finished" until it is dismissed or given more time.
 */
import * as React from "react";
import { toast } from "@panko/ui/react";
import { timerLabel } from "../core";
import { t as tr } from "../i18n";
import { getSettings } from "./settings";

export type Timer = {
	id: string;
	/** the recipe it was started from (for its photo and title), if any */
	recipeId: string | null;
	recipeTitle: string | null;
	/** cover photo hash of that recipe (the thumbnail) */
	cover: string | null;
	/** step number (1…) if started from a specific step */
	step: number | null;
	/** length of the current interval in seconds (the bar refills when time is added) */
	duration: number;
	/** the duration asked for when it was created: a step's chip doesn't start the same timer twice */
	requested: number;
	endsAt: number;
	/** ms left while paused */
	pausedLeft: number | null;
	/** when it rang (finished timers stay until dismissed) */
	finishedAt: number | null;
	createdAt: number;
};

const KEY = "panko-timers";
const listeners = new Set<() => void>();
let tick: number | undefined;

function load(): Timer[] {
	try {
		const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as Timer[];
		return Array.isArray(raw) ? raw.filter((x) => x && typeof x.id === "string" && typeof x.endsAt === "number") : [];
	} catch {
		return [];
	}
}

let timers: Timer[] = typeof window !== "undefined" ? load() : [];
/** the timer to show expanded and highlighted (a step's chip pressed again) */
let revealed: string | null = null;

function save() {
	try {
		window.localStorage.setItem(KEY, JSON.stringify(timers));
	} catch {
		/* not persisted: still runs in this tab */
	}
}

const emit = () => {
	timers = [...timers];
	save();
	listeners.forEach((fn) => fn());
	ensureTick();
};

function beep() {
	try {
		const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
		const ctx = new Ctx();
		for (let i = 0; i < 3; i++) {
			const o = ctx.createOscillator();
			const g = ctx.createGain();
			o.frequency.value = 880;
			o.connect(g);
			g.connect(ctx.destination);
			const at = ctx.currentTime + i * 0.4;
			g.gain.setValueAtTime(0.25, at);
			g.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
			o.start(at);
			o.stop(at + 0.3);
		}
		window.setTimeout(() => void ctx.close(), 1600);
	} catch {
		/* no audio */
	}
}

/** "Step 3 · Omelette", "Omelette" or "Timer" */
export function timerTitle(x: Timer): string {
	if (x.step && x.recipeTitle) return tr("timer.stepOf", { n: x.step, title: x.recipeTitle });
	if (x.step) return tr("timer.step", { n: x.step });
	return x.recipeTitle || tr("timer.title");
}

function ring(x: Timer) {
	beep();
	const title = tr("timer.done", { label: timerLabel(x.requested) });
	toast(title, { description: timerTitle(x), duration: 15_000 });
	try {
		if (document.hidden && getSettings().timerNotifications && "Notification" in window && Notification.permission === "granted") new Notification(title, { body: timerTitle(x) });
	} catch {
		/* no notifications */
	}
}

function loop() {
	const now = Date.now();
	const done = timers.filter((x) => x.finishedAt === null && x.pausedLeft === null && x.endsAt <= now);
	if (done.length) {
		// another tab may have rung it already (it shares the storage)
		const stored = new Map(load().map((x) => [x.id, x]));
		for (const x of done) {
			const already = stored.get(x.id)?.finishedAt;
			x.finishedAt = already ?? now;
			if (!already && now - x.endsAt < 60_000) ring(x);
		}
		emit();
	} else listeners.forEach((fn) => fn());
}

function ensureTick() {
	const running = timers.some((x) => x.finishedAt === null && x.pausedLeft === null);
	if (running && tick === undefined) tick = window.setInterval(loop, 500);
	if (!running && tick !== undefined) {
		window.clearInterval(tick);
		tick = undefined;
	}
}

if (typeof window !== "undefined") {
	// timers that ended while the app was closed show as finished (without ringing late)
	const now = Date.now();
	for (const x of timers) if (x.finishedAt === null && x.pausedLeft === null && x.endsAt <= now) x.finishedAt = x.endsAt;
	ensureTick();
	// another tab started, changed or removed one
	window.addEventListener("storage", (e) => {
		if (e.key !== KEY) return;
		timers = load();
		listeners.forEach((fn) => fn());
		ensureTick();
	});
}

const mutate = (id: string, fn: (x: Timer) => void) => {
	const x = timers.find((y) => y.id === id);
	if (!x) return;
	fn(x);
	emit();
};

export type TimerSource = { recipeId?: string | null; recipeTitle?: string | null; cover?: string | null; step?: number | null };

/** starts a timer; a step's chip pressed again (same recipe, step and duration, still running) reveals the existing one */
export function startTimer(seconds: number, source: TimerSource = {}) {
	const secs = Math.max(1, Math.round(seconds));
	const existing = timers.find(
		(x) => x.finishedAt === null && (x.recipeId ?? null) === (source.recipeId ?? null) && (x.step ?? null) === (source.step ?? null) && x.requested === secs,
	);
	if (existing && source.step != null) {
		revealTimer(existing.id);
		return existing.id;
	}
	const now = Date.now();
	const x: Timer = {
		id: crypto.randomUUID?.() ?? `${now}-${Math.random()}`,
		recipeId: source.recipeId ?? null,
		recipeTitle: source.recipeTitle?.trim() || null,
		cover: source.cover ?? null,
		step: source.step ?? null,
		duration: secs,
		requested: secs,
		endsAt: now + secs * 1000,
		pausedLeft: null,
		finishedAt: null,
		createdAt: now,
	};
	timers = [x, ...timers];
	try {
		if (getSettings().timerNotifications && "Notification" in window && Notification.permission === "default") void Notification.requestPermission();
	} catch {
		/* nothing */
	}
	emit();
	return x.id;
}

export function cancelTimer(id: string) {
	timers = timers.filter((x) => x.id !== id);
	emit();
}

export function togglePause(id: string) {
	mutate(id, (x) => {
		if (x.finishedAt !== null) return;
		if (x.pausedLeft === null) x.pausedLeft = Math.max(0, x.endsAt - Date.now());
		else {
			x.endsAt = Date.now() + x.pausedLeft;
			x.pausedLeft = null;
		}
	});
}

/** sets the time left (Edit); a finished timer starts again */
export function setRemaining(id: string, seconds: number) {
	if (seconds <= 0) return;
	mutate(id, (x) => {
		x.duration = seconds;
		x.finishedAt = null;
		if (x.pausedLeft !== null) x.pausedLeft = seconds * 1000;
		else x.endsAt = Date.now() + seconds * 1000;
	});
}

/** +N minutes; a finished timer restarts with N minutes */
export function addMinutes(id: string, minutes = 1) {
	const x = timers.find((y) => y.id === id);
	if (!x) return;
	if (x.finishedAt !== null) return setRemaining(id, minutes * 60);
	const left = (x.pausedLeft ?? Math.max(0, x.endsAt - Date.now())) / 1000;
	mutate(id, (y) => {
		y.duration = Math.max(y.duration, Math.ceil(left) + minutes * 60);
		if (y.pausedLeft !== null) y.pausedLeft += minutes * 60_000;
		else y.endsAt += minutes * 60_000;
	});
}

export function revealTimer(id: string | null) {
	revealed = id;
	listeners.forEach((fn) => fn());
}

export const isFinished = (x: Timer, now = Date.now()) => x.finishedAt !== null || (x.pausedLeft === null && x.endsAt <= now);
export const leftSeconds = (x: Timer, now = Date.now()) => (isFinished(x, now) ? 0 : Math.max(0, Math.ceil((x.pausedLeft ?? x.endsAt - now) / 1000)));
/** remaining fraction (1 = just started, 0 = done) */
export const fractionLeft = (x: Timer, now = Date.now()) => (x.duration > 0 ? Math.min(1, Math.max(0, leftSeconds(x, now) / x.duration)) : 0);

const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};
export const useTimers = () => React.useSyncExternalStore(subscribe, () => timers, () => timers);

/** whether a step's timer of `seconds` is running for a recipe (a step's time starts it only once, as in the apps) */
export function useStepTimerRunning(recipeId: string): (step: number, seconds: number) => boolean {
	const all = useTimers();
	return (step, seconds) => {
		const secs = Math.max(1, Math.round(seconds));
		return all.some((x) => !isFinished(x) && x.recipeId === recipeId && x.step === step && x.requested === secs);
	};
}
export const useRevealedTimer = () => React.useSyncExternalStore(subscribe, () => revealed, () => revealed);
/** a clock that ticks while any timer runs (the countdowns re-render twice a second) */
export function useNow(active: boolean) {
	const [now, setNow] = React.useState(() => Date.now());
	React.useEffect(() => {
		if (!active) return;
		const id = window.setInterval(() => setNow(Date.now()), 500);
		return () => window.clearInterval(id);
	}, [active]);
	return active ? now : Date.now();
}
