import * as React from "react";
import type { PaletteName } from "./cardPalette";

/**
 * The recipe card customiser (docs/ARCHITECTURE.md §4.7, the same on every platform): every card style is one
 * configuration of one card component (parts/DesignCard.tsx). The presets are named configurations; changing any
 * control turns the design into "custom". Synced with the account by default (`cardDesign` of `/v1/me`, wired by
 * data/cardDesignSync.ts): the account's design is the one shown, and every change is uploaded. "Use this design only on
 * this device" keeps this browser's own copy (localStorage `panko-card-design`) and ignores the account's. The local copy
 * always mirrors what's shown, so signing out or an older server keeps it; a device whose account has no design yet
 * uploads the one it had. It never touches Card photos nor makes cutouts.
 */

export type PresetId = "aura" | "pastel" | "pastelKeys" | "closeup" | "sticker" | "tablecloth" | "stickerTablecloth" | "closeupTablecloth";
export const PRESET_IDS: PresetId[] = ["aura", "pastel", "pastelKeys", "closeup", "sticker", "tablecloth", "stickerTablecloth", "closeupTablecloth"];

export type Framing = "centred" | "closeup" | "side";
export type Background = "solid" | "gradient" | "aura";
export type Pattern = "none" | "tablecloth" | "stripes" | "dots" | "grid";
export type ShadowKind = "none" | "soft" | "hard";
export type Align = "start" | "center";
export type Scheme = "system" | "light" | "dark";
export type TextColor = "auto" | "light" | "dark";
export type Corners = "none" | "small" | "medium" | "large";
/** flat card, or a key: the app's buttons' relief exactly (rim, lit lip, foot band, drop; pressed, it sinks 1 px) */
export type CardStyle = "flat" | "key";

export type CardDesign = {
	/** which card: the photo filling it, the "aura" card (F1), or a designed cutout card */
	kind: "photo" | "aura" | "designed";
	framing: Framing;
	/** the plate's width (centred, side) or its square's side (close-up), % of the card's width */
	size: number;
	/** extra offset of the plate, % of the card's width */
	offsetX: number;
	offsetY: number;
	/** degrees */
	rotation: number;
	/** the dish may leave the card through its top edge (the lists leave that room above each card) */
	popOut: boolean;
	/** how far the dish may rise above the card when it pops out, % of the card's width */
	overflow: number;
	background: Background;
	/** the background's colours: the recipe's palette, or one fixed colour */
	colorSource: "auto" | "fixed";
	palette: PaletteName;
	fixedColor: string;
	pattern: Pattern;
	/** stripe period, % of the card's width */
	patternScale: number;
	/** 0…1 */
	patternOpacity: number;
	/** where the pattern has faded out, % of the card's height (100 = no fade) */
	patternFade: number;
	scheme: Scheme;
	outline: boolean;
	/** % of the card's width */
	outlineWidth: number;
	outlineColor: string;
	shadow: ShadowKind;
	/** 0…1 */
	shadowStrength: number;
	align: Align;
	/** 0.85…1.3 */
	textScale: number;
	textColor: TextColor;
	showServings: boolean;
	showTime: boolean;
	showCooked: boolean;
	/** width / height */
	aspect: number;
	corners: Corners;
	border: boolean;
	cardStyle: CardStyle;
};

const BASE: CardDesign = {
	kind: "designed",
	framing: "centred",
	size: 92,
	offsetX: 0,
	offsetY: 0,
	rotation: 0,
	popOut: true,
	overflow: 10,
	background: "solid",
	colorSource: "auto",
	palette: "pastel",
	fixedColor: "#f3e6d3",
	pattern: "none",
	patternScale: 14,
	patternOpacity: 0.2,
	patternFade: 76,
	scheme: "system",
	outline: false,
	outlineWidth: 2,
	outlineColor: "#ffffff",
	shadow: "soft",
	shadowStrength: 0.6,
	align: "start",
	textScale: 1,
	textColor: "auto",
	showServings: true,
	showTime: true,
	showCooked: true,
	aspect: 1,
	corners: "large",
	border: false,
	cardStyle: "flat",
};

const TABLECLOTH: Partial<CardDesign> = {
	background: "gradient",
	pattern: "tablecloth",
	patternScale: 14,
	patternOpacity: 0.2,
	patternFade: 76,
	palette: "pastel",
};

/** the photo card: what the library shows with Card photos on Photo (not a preset: that choice is the account's) */
export const PHOTO_DESIGN: CardDesign = { ...BASE, kind: "photo" };

export const PRESETS: Record<PresetId, CardDesign> = {
	aura: {
		...BASE,
		kind: "aura",
		background: "aura",
		overflow: 14,
		shadow: "soft",
	},
	pastel: { ...BASE, size: 88, overflow: 8 },
	pastelKeys: { ...BASE, size: 88, overflow: 8, cardStyle: "key" },
	closeup: {
		...BASE,
		framing: "closeup",
		size: 121,
		rotation: -14,
		overflow: 14,
		scheme: "dark",
		shadow: "soft",
	},
	sticker: {
		...BASE,
		size: 86,
		rotation: -3,
		overflow: 8,
		palette: "vivid",
		outline: true,
		outlineWidth: 2.2,
		shadow: "hard",
		shadowStrength: 0.5,
		scheme: "light",
	},
	tablecloth: {
		...BASE,
		...TABLECLOTH,
		size: 97,
		overflow: 9,
		align: "center",
	},
	stickerTablecloth: {
		...BASE,
		...TABLECLOTH,
		size: 92,
		rotation: -2,
		overflow: 10,
		outline: true,
		outlineWidth: 2,
		align: "center",
	},
	closeupTablecloth: {
		...BASE,
		...TABLECLOTH,
		framing: "closeup",
		size: 121,
		rotation: -14,
		overflow: 14,
	},
};

export type StoredDesign = { preset: PresetId | "custom"; design: CardDesign };

export const DEFAULT_DESIGN: StoredDesign = {
	preset: "aura",
	design: PRESETS.aura,
};

const KEY = "panko-card-design";

const ENUMS: { [K in keyof CardDesign]?: readonly string[] } = {
	kind: ["photo", "aura", "designed"],
	framing: ["centred", "closeup", "side"],
	background: ["solid", "gradient", "aura"],
	colorSource: ["auto", "fixed"],
	palette: ["pastel", "natural", "vivid", "neutral"],
	pattern: ["none", "tablecloth", "stripes", "dots", "grid"],
	scheme: ["system", "light", "dark"],
	shadow: ["none", "soft", "hard"],
	align: ["start", "center"],
	textColor: ["auto", "light", "dark"],
	corners: ["none", "small", "medium", "large"],
	cardStyle: ["flat", "key"],
};
const RANGES: { [K in keyof CardDesign]?: [number, number] } = {
	size: [70, 150],
	offsetX: [-40, 40],
	offsetY: [-40, 40],
	rotation: [-45, 45],
	overflow: [0, 30],
	patternScale: [6, 30],
	patternOpacity: [0, 1],
	patternFade: [30, 100],
	outlineWidth: [0.5, 5],
	shadowStrength: [0, 1],
	textScale: [0.85, 1.3],
	aspect: [0.6, 1.4],
};
const HEX = /^#[0-9a-f]{6}$/i;

/** a stored or hand-edited value → a valid design (unknown or broken fields take the base's value) */
export function normalizeDesign(value: unknown, base: CardDesign = BASE): CardDesign {
	const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
	const out = { ...base } as Record<string, unknown>;
	for (const k of Object.keys(base) as (keyof CardDesign)[]) {
		const x = v[k];
		const b = base[k];
		if (typeof b === "number") {
			const r = RANGES[k];
			if (typeof x === "number" && Number.isFinite(x)) out[k] = r ? Math.min(r[1], Math.max(r[0], x)) : x;
		} else if (typeof b === "boolean") {
			if (typeof x === "boolean") out[k] = x;
		} else if (ENUMS[k]) {
			if (typeof x === "string" && ENUMS[k]!.includes(x)) out[k] = x;
		} else if (typeof x === "string" && HEX.test(x)) out[k] = x;
	}
	return out as CardDesign;
}

export function readDesign(raw: string | null): StoredDesign {
	try {
		const v = JSON.parse(raw ?? "null") as {
			preset?: unknown;
			design?: unknown;
		} | null;
		if (!v) return DEFAULT_DESIGN;
		const preset = PRESET_IDS.includes(v.preset as PresetId) ? (v.preset as PresetId) : "custom";
		if (preset !== "custom") return { preset, design: PRESETS[preset] };
		// the former "original" preset (photo cards) is now Card photos → Photo: a stored one reads as the default
		if (v.preset === "original") return DEFAULT_DESIGN;
		const design = normalizeDesign(v.design);
		return design.kind === "photo" ? DEFAULT_DESIGN : { preset, design };
	} catch {
		return DEFAULT_DESIGN;
	}
}

/** the design after a control changed: a preset becomes "custom" unless the result is still exactly a preset */
export function editDesign(current: CardDesign, patch: Partial<CardDesign>): StoredDesign {
	const design = normalizeDesign({ ...current, ...patch }, current);
	// a cutout control on the photo or aura card turns it into a designed card with an aura background
	if (design.kind !== "designed" && Object.keys(patch).some((k) => k !== "kind")) {
		design.kind = "designed";
		if (current.kind === "photo") design.background = patch.background ?? "solid";
	}
	const same = PRESET_IDS.find((id) => JSON.stringify(PRESETS[id]) === JSON.stringify(design));
	return { preset: same ?? "custom", design };
}

const DEVICE_ONLY_KEY = "panko-card-design-device-only";

/** what the account side gives (data/cardDesignSync.ts): its stored design (null: none yet; undefined: signed out or
 *  a server without the field), saving one, and its changes */
export type CardDesignAccount = {
	design(): unknown;
	save(value: object): Promise<void>;
	subscribe(f: () => void): () => void;
};

let local: StoredDesign = typeof window !== "undefined" ? readDesign(safeGet(KEY)) : DEFAULT_DESIGN;
let current: StoredDesign = local;
let currentRaw: string | null = null;
let deviceOnly = typeof window !== "undefined" && safeGet(DEVICE_ONLY_KEY) === "1";
let account: CardDesignAccount | null = null;
/** a change made while the account couldn't take it: uploaded before the account's copy is adopted again */
let unsent = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

function safeGet(key: string): string | null {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function safeSet(key: string, value: string | null) {
	try {
		if (value === null) window.localStorage.removeItem(key);
		else window.localStorage.setItem(key, value);
	} catch {
		/* private mode: kept for this visit */
	}
}

/** the stored form: a preset by its id, a custom design in full */
export function serializeDesign(d: StoredDesign): { preset: string; design?: CardDesign } {
	return d.preset === "custom" ? { preset: "custom", design: d.design } : { preset: d.preset };
}

/** the account's design when it is the one shown (synced, signed in, a server that keeps it), else undefined */
function accountValue(): unknown {
	if (!account || deviceOnly) return undefined;
	const v = account.design();
	return v && typeof v === "object" ? v : undefined;
}

/** recomputes what's shown: the account's design (also mirrored into the local copy) or this device's own */
function refresh() {
	const v = accountValue();
	if (v !== undefined && !unsent) {
		const raw = JSON.stringify(v);
		if (raw === currentRaw) return;
		currentRaw = raw;
		current = readDesign(raw);
		local = current;
		safeSet(KEY, JSON.stringify(serializeDesign(current)));
	} else {
		if (currentRaw === null && current === local) return;
		currentRaw = null;
		current = local;
	}
	emit();
}

let sending = false;
let edits = 0;

/** uploads this device's design when the account has none yet (first run after the update), or a change it hasn't
 *  taken yet (also one made offline); until it has, the account's older copy isn't adopted */
function upload() {
	if (!account || deviceOnly || sending) return;
	const v = account.design();
	if (v === undefined) return;
	// first run: only a design chosen here goes up (a fresh device leaves the account's default to the others)
	if (!unsent && (v !== null || safeGet(KEY) === null)) return;
	unsent = true;
	sending = true;
	const at = edits;
	account
		.save(serializeDesign(local))
		.then(
			() => {
				if (at === edits) unsent = false;
			},
			() => {},
		)
		.finally(() => {
			sending = false;
			if (unsent && at !== edits) upload();
			else refresh();
		});
}

/** wires the account side (data/cardDesignSync.ts, once at start) */
export function connectCardDesignAccount(a: CardDesignAccount): void {
	account = a;
	a.subscribe(() => {
		upload();
		refresh();
	});
	upload();
	refresh();
}

export function getCardDesign(): StoredDesign {
	return current;
}

export function setCardDesign(next: StoredDesign): void {
	local = next;
	current = next;
	safeSet(KEY, JSON.stringify(serializeDesign(next)));
	if (account && !deviceOnly && account.design() !== undefined) {
		edits++;
		currentRaw = null;
		unsent = true;
		upload();
	}
	emit();
}

export function resetCardDesign(): void {
	setCardDesign(DEFAULT_DESIGN);
}

/** "Use these settings only on this device" (also covers Card photos and the cutout method: data/cutouts.ts): on, this
 *  device keeps its own design and ignores the account's; off, it
 *  adopts the account's (or uploads its own when the account has none) */
export function setCardDesignDeviceOnly(on: boolean): void {
	deviceOnly = on;
	safeSet(DEVICE_ONLY_KEY, on ? "1" : null);
	unsent = false;
	currentRaw = null;
	if (!on) upload();
	refresh();
	emit();
}

export function getCardDesignDeviceOnly(): boolean {
	return deviceOnly;
}

function subscribe(f: () => void) {
	listeners.add(f);
	const onStorage = (e: StorageEvent) => {
		if (e.key === DEVICE_ONLY_KEY) deviceOnly = e.newValue === "1";
		else if (e.key === KEY) local = readDesign(e.newValue);
		else return;
		currentRaw = null;
		refresh();
		f();
	};
	window.addEventListener("storage", onStorage);
	return () => {
		listeners.delete(f);
		window.removeEventListener("storage", onStorage);
	};
}

export function useCardDesign(): StoredDesign {
	return React.useSyncExternalStore(subscribe, getCardDesign, () => DEFAULT_DESIGN);
}

export function useCardDesignDeviceOnly(): boolean {
	return React.useSyncExternalStore(subscribe, getCardDesignDeviceOnly, () => false);
}

/** the room a list leaves above each card for a dish that rises above it, a share of the card's width (every framing:
 *  the dish is never clipped, so a list that shows designed cards must reserve it) */
export function designOverflow(d: CardDesign): number {
	if (d.kind === "photo") return 0;
	if (d.kind === "aura") return 0.14;
	return (d.popOut ? d.overflow + Math.max(0, d.offsetY) : Math.max(0, d.offsetY - PLATE_INSET)) / 100;
}

/** the gap kept between a dish that stays inside the card and the card's edges, % of its width */
export const PLATE_INSET = 4;
