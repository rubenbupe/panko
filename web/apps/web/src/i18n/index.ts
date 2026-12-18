/**
 * Web translations (docs/I18N.md). No dependencies: one JSON catalog per language and area
 * (`./locales/<lang>/<area>.json`, flat keys, ICU MessageFormat values; `es` is the source), parsed by `./icu.ts`;
 * dates/numbers with `Intl`.
 *
 * - The language: `?lang=` (forced, not remembered) → the one chosen in Settings → the browser's. Only the active
 *   language and the fallback (`en`, for a key a catalog lacks) are downloaded: call `loadLanguage()` before
 *   rendering (main.tsx). `t()` is synchronous afterwards.
 * - `t("key", { count: 3 })` reads the current language. When the language changes, main.tsx remounts the whole app,
 *   so screens only call `t()` while rendering: no hooks.
 * - Every API request sends `Accept-Language: <localeTag()>` (api.ts).
 */
import { defaultRegion, FALLBACK_LANGUAGE, languageName, primaryLanguage, setDisplayLocale, UI_LANGUAGES, uiLanguageOf } from "@panko/core/domain";
import { formatIcuParts, parseIcu, type IcuNode } from "./icu";

/** Catalog areas: one file per language and area in ./locales/<lang>/<area>.json. */
export const AREAS = ["account", "common", "cook", "discover", "history", "importer", "library", "plan", "recipe", "settings", "timer"] as const;
export type Area = (typeof AREAS)[number];

type Source = typeof import("./locales/es/account.json") &
	typeof import("./locales/es/common.json") &
	typeof import("./locales/es/cook.json") &
	typeof import("./locales/es/discover.json") &
	typeof import("./locales/es/history.json") &
	typeof import("./locales/es/importer.json") &
	typeof import("./locales/es/library.json") &
	typeof import("./locales/es/plan.json") &
	typeof import("./locales/es/recipe.json") &
	typeof import("./locales/es/settings.json") &
	typeof import("./locales/es/timer.json");
/** Every message key: the keys of the source (Spanish) catalogs. */
export type MessageKey = Exclude<keyof Source, "default">;
export type Catalog = Record<string, string>;
export type Params = Record<string, string | number>;

/** A UI language of shared/data/languages.json (`es`, `pt-BR`…). */
export type Lang = string;
export const LANGS: Lang[] = [...UI_LANGUAGES];
const FALLBACK: Lang = FALLBACK_LANGUAGE;

/**
 * The UI languages whose catalogs this build ships (main.tsx registers them from ./locales with import.meta.glob);
 * null = all of LANGS (tests). A UI language without catalogs here is never picked: it falls back to English.
 */
let shipped: Set<Lang> | null = null;
export const isLang = (l: string | null | undefined): l is Lang => !!l && LANGS.includes(l) && (!shipped || shipped.has(l));
/** The languages the Settings picker offers: the shipped ones, in the order of shared/data/languages.json */
export const availableLangs = (): Lang[] => LANGS.filter((l) => isLang(l));

/** A tag (es-MX, pt-BR, fr…) → its UI language; any other language (or none) → the fallback (English) */
export const langOf = (tag: string | null | undefined): Lang => {
	const l = uiLanguageOf(tag) ?? FALLBACK;
	return isLang(l) ? l : FALLBACK;
};
/** Name of a language in itself, for the picker */
export const langName = (l: Lang): string => languageName(l);

const browserTag = () => (typeof navigator !== "undefined" ? navigator.languages?.[0] || navigator.language || "" : "");
export const browserLang = (): Lang => langOf(browserTag());

// ?lang=en|es… forces a language without remembering it (screenshots, tests), like ?mode= and ?accent=
const forced = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("lang") : null;
const PREF_KEY = "panko-lang";

/** The language chosen in Settings, or null to follow the browser */
export function languagePreference(): Lang | null {
	try {
		const v = typeof localStorage !== "undefined" ? localStorage.getItem(PREF_KEY) : null;
		return isLang(v) ? v : null;
	} catch {
		return null;
	}
}

const detectLang = (): Lang => (isLang(forced) ? forced : (languagePreference() ?? browserLang()));
let lang: Lang = detectLang();
const listeners = new Set<() => void>();

export const getLang = () => lang;

/** main.tsx, before loadLanguage(): the languages with catalogs in this build */
export function setShippedLanguages(list: Lang[]) {
	shipped = new Set(list);
	lang = detectLang();
}

/** BCP 47 locale for Intl, `Accept-Language` and imports: the browser's if it is the UI language, else its default region (`es-ES`). */
export function localeTag(): string {
	const b = browserTag();
	if (b && langOf(b) === lang && b.includes("-")) return b;
	return defaultRegion(lang);
}

function applyDocument() {
	if (typeof document !== "undefined") document.documentElement.lang = localeTag();
	// the shared core writes unit names («2 cups», «1 bunch») and decimals in the UI locale
	setDisplayLocale(localeTag());
}

export function subscribeLang(fn: () => void) {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

/* ------------------------------------------------------------------ catalogs */

const catalogs = new Map<Lang, Catalog>();
const parsed = new Map<string, IcuNode[]>();

/** Registers a loaded catalog (the loader below; tests register them from disk). */
export function registerCatalog(l: Lang, messages: Catalog) {
	catalogs.set(l, { ...catalogs.get(l), ...messages });
	for (const k of [...parsed.keys()]) if (k.startsWith(`${l}\u0000`)) parsed.delete(k);
}

async function fetchCatalog(l: Lang): Promise<void> {
	if (catalogs.has(l)) return;
	const parts = await Promise.all(AREAS.map((a) => import(`./locales/${l}/${a}.json`) as Promise<{ default: Catalog }>));
	registerCatalog(l, Object.assign({}, ...parts.map((p) => p.default)));
}

/** Downloads the current language (and the fallback) before rendering. */
export async function loadLanguage(): Promise<void> {
	await Promise.all([fetchCatalog(lang), fetchCatalog(FALLBACK)]);
	applyDocument();
}

async function switchTo(next: Lang) {
	if (next === lang) return;
	await fetchCatalog(next);
	lang = next;
	applyDocument();
	resetFormatters();
	listeners.forEach((fn) => fn());
}

/** Settings → Language: a language, or null to follow the browser. */
export async function setLanguagePreference(l: Lang | null): Promise<void> {
	try {
		if (l) localStorage.setItem(PREF_KEY, l);
		else localStorage.removeItem(PREF_KEY);
	} catch {
		/* private mode: only for this session */
	}
	await switchTo(isLang(forced) ? forced : (l ?? browserLang()));
}

if (typeof window !== "undefined") {
	// the browser changed language
	window.addEventListener("languagechange", () => void switchTo(detectLang()));
}

/* ------------------------------------------------------------------ messages */

let number: Intl.NumberFormat | null = null;
function resetFormatters() {
	number = null;
	collator = null;
}

/** the parsed message of `key` in `l`, or in the fallback language if `l` lacks it; null if neither has it */
function message(l: Lang, key: string): { nodes: IcuNode[]; lang: Lang } | null {
	for (const from of [l, FALLBACK]) {
		const text = catalogs.get(from)?.[key];
		if (text === undefined) continue;
		const id = `${from}\u0000${key}`;
		let nodes = parsed.get(id);
		if (!nodes) {
			try {
				nodes = parseIcu(text);
			} catch {
				nodes = [text];
			}
			parsed.set(id, nodes);
		}
		return { nodes, lang: from };
	}
	return null;
}

/** Formats `key` into parts; React nodes among `params` are kept as parts (rich.tsx). */
export function formatParts<T>(l: Lang, key: MessageKey, params?: Record<string, string | number | T>): (string | T)[] {
	const m = message(l, key);
	if (!m) return [key];
	const locale = m.lang === lang ? localeTag() : defaultRegion(m.lang);
	const fmt = m.lang === lang ? (n: number) => formatNumber(n) : (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n);
	return formatIcuParts<T>(m.nodes, params, { locale, formatNumber: fmt });
}

/** the text of `key` in the current language, with its ICU arguments (numbers formatted for the language) */
export function t(key: MessageKey, params?: Params): string {
	return formatParts<never>(lang, key, params).join("");
}

/** the same in a specific language (tests, texts that don't follow the UI); the catalog must be loaded */
export function tIn(l: Lang, key: MessageKey, params?: Params): string {
	return formatParts<never>(l, key, params).join("");
}

/**
 * First letter in upper case, with the UI locale's casing rules: only for user data shown at the start of a line
 * (ingredient names) and for standalone Intl output that starts a label (a weekday heading). Never on catalog texts:
 * those are written with the casing each language needs.
 */
export const upperFirst = (s: string, locale: string = localeTag()) => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);

/** primary language subtag of the UI language (`pt-BR` → `pt`), to compare with content languages */
export const contentLang = () => primaryLanguage(lang);

/* ------------------------------------------------------------------ formats (Intl) */

export function formatNumber(n: number, opts?: Intl.NumberFormatOptions): string {
	if (opts) return new Intl.NumberFormat(localeTag(), opts).format(n);
	number ??= new Intl.NumberFormat(localeTag(), { maximumFractionDigits: 2 });
	return number.format(n);
}

export function formatDate(d: Date | number, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }): string {
	return new Intl.DateTimeFormat(localeTag(), opts).format(d);
}

export const formatTime = (d: Date | number) => formatDate(d, { hour: "2-digit", minute: "2-digit" });
export const formatDateTime = (d: Date | number) => formatDate(d, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** «hace 3 días», «in 2 hours»… relative to now */
export function formatRelative(ms: number, now = Date.now()): string {
	const rtf = new Intl.RelativeTimeFormat(localeTag(), { numeric: "auto" });
	const diff = ms - now;
	const abs = Math.abs(diff);
	const units: [Intl.RelativeTimeFormatUnit, number][] = [
		["year", 365 * 86_400_000],
		["month", 30 * 86_400_000],
		["week", 7 * 86_400_000],
		["day", 86_400_000],
		["hour", 3_600_000],
		["minute", 60_000],
	];
	for (const [unit, size] of units) if (abs >= size) return rtf.format(Math.round(diff / size), unit);
	return rtf.format(0, "minute");
}

export const formatList = (items: string[], type: "conjunction" | "disjunction" = "conjunction") => new Intl.ListFormat(localeTag(), { style: "long", type }).format(items);

/** file sizes: «1,2 MB» / «1.2 MB» / «1,2 Mo» (units from the catalog) */
export function formatBytes(bytes: number): string {
	const u: MessageKey[] = ["common.bytes.b", "common.bytes.kb", "common.bytes.mb", "common.bytes.gb", "common.bytes.tb"];
	let i = 0;
	let v = bytes;
	while (v >= 1024 && i < u.length - 1) {
		v /= 1024;
		i++;
	}
	return t(u[i]!, { size: formatNumber(v, { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 }) });
}

let collator: Intl.Collator | null = null;
/** sorts texts for people (replaces `localeCompare(b, "es")`) */
export function compareText(a: string, b: string): number {
	collator ??= new Intl.Collator(localeTag(), { sensitivity: "base", numeric: true });
	return collator.compare(a, b);
}

/** weekday names (0 = Sunday), short or long */
export function weekdayName(day: number, width: "long" | "short" | "narrow" = "long"): string {
	// 2023-01-01 was a Sunday
	return formatDate(new Date(2023, 0, 1 + day), { weekday: width });
}

export function monthName(month: number, width: "long" | "short" = "long"): string {
	return formatDate(new Date(2023, month, 1), { month: width });
}
