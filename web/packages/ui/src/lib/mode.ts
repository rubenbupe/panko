/**
 * Light / dark mode, framework-free. The look reads `data-mode="dark"` on an
 * element (dark.css); this module decides it and remembers it.
 *
 * - The user's choice is "light", "dark" or "system" (follow the OS).
 * - The choice is kept in localStorage (key "mode" by default), so it
 *   survives reloads, and other open tabs follow a change.
 * - With "system", the page follows the OS while it is open.
 * - Storage can fail (private mode, blocked cookies): everything still works,
 *   the choice just isn't remembered.
 *
 *   import { initMode, setMode } from "@panko/ui/mode";
 *   initMode();                 // once, at start-up
 *   setMode("dark");            // from a toggle
 *
 * To avoid a flash of the wrong mode on load, put `modeScript()` in an inline
 * <script> in <head>; initMode() then takes
 * over.
 */

export type Mode = "light" | "dark" | "system";
export type ResolvedMode = "light" | "dark";

export type ModeOptions = {
	/** localStorage key (default "mode") */
	storageKey?: string;
	/** the element that gets data-mode (default <html>) */
	target?: HTMLElement;
	/** the choice when nothing is stored (default "system") */
	defaultMode?: Mode;
	/** keep the choice in localStorage (default true) */
	persist?: boolean;
};

const DEFAULT_KEY = "mode";
const MODES: Mode[] = ["light", "dark", "system"];
const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

let current: Required<Omit<ModeOptions, "target">> & { target?: HTMLElement; mode: Mode } = {
	storageKey: DEFAULT_KEY,
	defaultMode: "system",
	persist: true,
	mode: "system",
};
const listeners = new Set<(mode: Mode, resolved: ResolvedMode) => void>();
let stopWatching: (() => void) | undefined;

function systemMode(): ResolvedMode {
	return isBrowser && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** "system" → what the OS says now; "light" / "dark" as they are */
export function resolveMode(mode: Mode): ResolvedMode {
	return mode === "system" ? systemMode() : mode;
}

/** the stored choice, or undefined (nothing stored, or storage unavailable) */
export function getStoredMode(storageKey = DEFAULT_KEY): Mode | undefined {
	if (!isBrowser) return undefined;
	try {
		const v = window.localStorage.getItem(storageKey);
		return MODES.includes(v as Mode) ? (v as Mode) : undefined;
	} catch {
		return undefined;
	}
}

function store(mode: Mode) {
	if (!isBrowser || !current.persist) return;
	try {
		window.localStorage.setItem(current.storageKey, mode);
	} catch {
		/* not remembered, still applied */
	}
}

/** paints a resolved mode on the target (data-mode + color-scheme for native UI) */
export function applyMode(resolved: ResolvedMode, target: HTMLElement | undefined = isBrowser ? document.documentElement : undefined) {
	if (!target) return;
	if (resolved === "dark") target.dataset.mode = "dark";
	else delete target.dataset.mode;
	target.style.colorScheme = resolved;
}

function update(mode: Mode) {
	current.mode = mode;
	const resolved = resolveMode(mode);
	applyMode(resolved, current.target ?? (isBrowser ? document.documentElement : undefined));
	listeners.forEach((fn) => fn(mode, resolved));
}

/**
 * Reads the stored choice (or the default), applies it, follows the OS while
 * the choice is "system" and other tabs' changes. Call once; returns a cleanup.
 */
export function initMode(options: ModeOptions = {}): () => void {
	current = {
		storageKey: options.storageKey ?? DEFAULT_KEY,
		defaultMode: options.defaultMode ?? "system",
		persist: options.persist ?? true,
		target: options.target,
		mode: "system",
	};
	stopWatching?.();
	if (!isBrowser) return () => {};

	update(getStoredMode(current.storageKey) ?? current.defaultMode);

	const media = window.matchMedia?.("(prefers-color-scheme: dark)");
	const onSystem = () => current.mode === "system" && update("system");
	media?.addEventListener?.("change", onSystem);
	// another tab changed the choice
	const onStorage = (e: StorageEvent) => {
		if (e.key !== current.storageKey) return;
		update(MODES.includes(e.newValue as Mode) ? (e.newValue as Mode) : current.defaultMode);
	};
	window.addEventListener("storage", onStorage);

	stopWatching = () => {
		media?.removeEventListener?.("change", onSystem);
		window.removeEventListener("storage", onStorage);
	};
	return stopWatching;
}

/** sets the user's choice: applies it and remembers it */
export function setMode(mode: Mode) {
	store(mode);
	update(mode);
}

/** light ↔ dark (from whatever is showing now; leaves "system") */
export function toggleMode() {
	setMode(resolveMode(current.mode) === "dark" ? "light" : "dark");
}

/** the current choice ("light" / "dark" / "system") */
export function getMode(): Mode {
	return current.mode;
}

/** called on every change with the choice and what it resolves to; returns an unsubscribe */
export function onModeChange(fn: (mode: Mode, resolved: ResolvedMode) => void): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

/**
 * The body of an inline <script> for <head>: applies the stored (or system)
 * mode before the page paints, so there is no flash of light on a dark page.
 */
export function modeScript({ storageKey = DEFAULT_KEY, defaultMode = "system" }: Pick<ModeOptions, "storageKey" | "defaultMode"> = {}): string {
	return `(function(){try{var m=localStorage.getItem(${JSON.stringify(storageKey)});}catch(e){}if(m!=="light"&&m!=="dark"&&m!=="system")m=${JSON.stringify(defaultMode)};var d=m==="dark"||(m==="system"&&window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;if(d)r.dataset.mode="dark";r.style.colorScheme=d?"dark":"light";})();`;
}
