import * as React from "react";
import { applyFavicon } from "../parts/PankoLogo";
import { DEFAULT_PANKO_ACCENT, toPankoAccent, type PankoAccent } from "@panko/ui/react";
import { t, weekdayName } from "../i18n";

/**
 * Settings, as in the iOS and Android apps (Settings/SettingsView.swift,
 * MoreSettings): kept in this browser's localStorage. The theme (System,
 * Light, Dark) is the design system's own mode store (`panko-mode`); the
 * accent goes on <html data-accent>, which re-themes every token live.
 */

export type UnitSystem = "original" | "metric" | "imperial";
export type QuantityStyle = "fractions" | "decimals";
export type WeekStart = "monday" | "sunday" | "saturday";
export type DayTap = "recipes" | "notes";
export type HideChecked = "never" | "instant" | "delayed";
export type HandsFree = "off" | "face" | "hand";
/** face-control sensitivity range (as iOS; handsfree/gestures.ts scales the wink thresholds with it) */
export const HANDS_FREE_SENSITIVITY = { min: 0.6, max: 2.2, default: 1.2 } as const;
export type TabId = "plan" | "shopping" | "discover";
/** every tab of the navigation, in their default order (Recipes can move but never hides) */
export type NavTabId = "recipes" | TabId;
export const NAV_TAB_IDS: NavTabId[] = ["recipes", "plan", "shopping", "discover"];
/** a stored order → every known tab once, in that order, the missing ones at the end in their default order */
export const normalizeTabOrder = (order: readonly string[] | null | undefined): NavTabId[] => [
	...new Set([...(order ?? []).filter((id): id is NavTabId => NAV_TAB_IDS.includes(id as NavTabId)), ...NAV_TAB_IDS]),
];
export type TextSize = "normal" | "large" | "xlarge";
/** the text size steps, smallest first (cook mode's setting and the recipe detail's A−/A+) */
export const TEXT_SIZES: TextSize[] = ["normal", "large", "xlarge"];

export type Settings = {
	accent: PankoAccent;
	hiddenTabs: TabId[];
	tabOrder: NavTabId[];
	units: UnitSystem;
	showUnsorted: boolean;
	metricEquivalent: boolean;
	smartHighlights: boolean;
	quantityStyle: QuantityStyle;
	boldQuantity: boolean;
	showNotes: boolean;
	weekStart: WeekStart;
	dayTap: DayTap;
	keepScreenOn: boolean;
	cookDark: boolean;
	/** camera hands-free in cook mode (face winks or hand poses, handsfree/), as the apps */
	handsFree: HandsFree;
	/** face-control sensitivity: 0.6 pronounced … 2.2 subtle (handsfree/gestures.ts WINK) */
	handsFreeSensitivity: number;
	cookTextSize: TextSize;
	/** the recipe detail's text size (A−/A+ there), with the same steps as cook mode */
	detailTextSize: TextSize;
	/** a system notification when a timer ends (the browser's permission is asked when it's turned on) */
	timerNotifications: boolean;
	hideChecked: HideChecked;
	clipboard: boolean;
	detectFeeds: boolean;
	serverUrl: string;
	/** library cards: the photo, or the dish cut out (docs/ARCHITECTURE.md §4.6). Signed in, the account's value wins */
	cardPhotos: "full" | "cutout";
	cutoutMethod: "device" | "device+ai" | "ai";
	/** when this device's own method was last changed (only used with "Use these settings only on this device") */
	cutoutMethodAt: number;
};

export const DEFAULT_SETTINGS: Settings = {
	accent: DEFAULT_PANKO_ACCENT,
	hiddenTabs: [],
	tabOrder: NAV_TAB_IDS,
	units: "original",
	showUnsorted: true,
	metricEquivalent: true,
	smartHighlights: true,
	quantityStyle: "fractions",
	boldQuantity: true,
	showNotes: true,
	weekStart: "monday",
	dayTap: "recipes",
	keepScreenOn: true,
	cookDark: false,
	handsFree: "off",
	handsFreeSensitivity: HANDS_FREE_SENSITIVITY.default,
	cookTextSize: "large",
	detailTextSize: "normal",
	timerNotifications: true,
	hideChecked: "never",
	clipboard: true,
	detectFeeds: true,
	serverUrl: "",
	cardPhotos: "full",
	cutoutMethod: "device",
	cutoutMethodAt: 0,
};

const KEY = "panko-settings";
// ?accent=sky previews an accent without remembering it (screenshots, links)
const forcedAccent = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("accent") : null;

function read(): Settings {
	let stored: Partial<Settings> = {};
	try {
		stored = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
	} catch {
		/* private mode, or a broken value: the defaults */
	}
	const s = { ...DEFAULT_SETTINGS, ...stored };
	// only known values (a broken or hand-edited value is dropped)
	// the per-device hidden sections are gone: sections are shared by the space now (ARCHITECTURE §4.5)
	delete (s as Partial<Settings> & { hiddenMeals?: unknown }).hiddenMeals;
	const TAB_IDS: TabId[] = ["plan", "shopping", "discover"];
	s.hiddenTabs = [...new Set((s.hiddenTabs ?? []).filter((id): id is TabId => TAB_IDS.includes(id as TabId)))];
	s.tabOrder = normalizeTabOrder(s.tabOrder);
	if (!TEXT_SIZES.includes(s.detailTextSize)) s.detailTextSize = DEFAULT_SETTINGS.detailTextSize;
	if (!["off", "face", "hand"].includes(s.handsFree)) s.handsFree = DEFAULT_SETTINGS.handsFree;
	if (typeof s.handsFreeSensitivity !== "number" || !Number.isFinite(s.handsFreeSensitivity)) s.handsFreeSensitivity = DEFAULT_SETTINGS.handsFreeSensitivity;
	// earlier palettes (amber, blue…) → their pastel
	s.accent = toPankoAccent(forcedAccent ?? s.accent);
	return s;
}

let current: Settings = typeof window !== "undefined" ? read() : DEFAULT_SETTINGS;
const listeners = new Set<() => void>();

/** puts the accent on <html>: every token follows (packages/ui/src/styles/accents.css) */
export function applyAccent(accent: string = current.accent) {
	document.documentElement.dataset.accent = accent;
	applyFavicon(accent);
}

export function setSettings(patch: Partial<Settings>) {
	current = { ...current, ...patch };
	if (!forcedAccent || !("accent" in patch)) {
		try {
			window.localStorage.setItem(KEY, JSON.stringify(current));
		} catch {
			/* not saved: still applies until reload */
		}
	}
	if ("accent" in patch) applyAccent();
	listeners.forEach((fn) => fn());
}

export function resetSettings() {
	try {
		window.localStorage.removeItem(KEY);
	} catch {
		/* nothing stored */
	}
	current = { ...DEFAULT_SETTINGS };
	applyAccent();
	listeners.forEach((fn) => fn());
}

/** the current settings, outside React (timers) */
export const getSettings = (): Settings => current;

const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};

/** the settings and a setter, re-rendering when any of them changes */
export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
	const s = React.useSyncExternalStore(
		subscribe,
		() => current,
		() => DEFAULT_SETTINGS,
	);
	return [s, setSettings];
}

/* -------------------------------------------------- labels (as the apps), in the current language */

export const unitOptions = (): { value: UnitSystem; label: string }[] => [
	{ value: "original", label: t("settings.units.original") },
	{ value: "metric", label: t("settings.units.metric") },
	{ value: "imperial", label: t("settings.units.imperial") },
];

export const weekStartOptions = (): { value: WeekStart; label: string }[] => [
	{ value: "monday", label: weekdayName(1) },
	{ value: "sunday", label: weekdayName(0) },
	{ value: "saturday", label: weekdayName(6) },
];

export const dayTapOptions = (): { value: DayTap; label: string }[] => [
	{ value: "recipes", label: t("settings.dayTap.recipes") },
	{ value: "notes", label: t("settings.dayTap.notes") },
];

export const hideCheckedOptions = (): { value: HideChecked; label: string }[] => [
	{ value: "never", label: t("settings.hideChecked.never") },
	{ value: "instant", label: t("settings.hideChecked.instant") },
	{ value: "delayed", label: t("settings.hideChecked.delayed") },
];

export const handsFreeOptions = (): { value: HandsFree; label: string }[] => [
	{ value: "off", label: t("settings.handsFree.off") },
	{ value: "face", label: t("settings.handsFree.face") },
	{ value: "hand", label: t("settings.handsFree.hand") },
];
