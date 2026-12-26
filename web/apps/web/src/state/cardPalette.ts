/**
 * Recipe card colours derived from a cutout's tint (the customiser's "automatic" palette, docs/FEATURES.md, web trial).
 * Works in OKLCH so lightness is perceptual: every colour keeps the dish's hue and gets a fixed lightness and a clamped
 * chroma, then the ink colours are darkened until they read on their background (WCAG contrast ≥ 4.5).
 */

export type PaletteName = "pastel" | "natural" | "vivid" | "neutral";

export type CardPalette = {
	/** light background (tablecloth's top, plain pastel cards) */
	light: string;
	/** dark text on the light background; dark mode's gradient start */
	ink: string;
	/** the tablecloth's checks and stripes */
	checks: string;
	/** a saturated colour (sticker cards) */
	vivid: string;
	/** a deep background (close-up cards, dark mode) */
	deep: string;
};

/** the light end of a light gradient and the dark end of a dark one */
export const CREAM = "#fffcf4";
export const NIGHT = "#211f20";
/** when a cutout has no stored tint */
export const FALLBACK_TINT = "#b08060";

type Oklch = { l: number; c: number; h: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function hexToRgb(hex: string): [number, number, number] {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	const n = m ? parseInt(m[1]!, 16) : 0x808080;
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toLinear = (v: number) => {
	const s = v / 255;
	return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number) => {
	const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
	return Math.round(clamp(s, 0, 1) * 255);
};

export function hexToOklch(hex: string): Oklch {
	const [r, g, b] = hexToRgb(hex).map(toLinear) as [number, number, number];
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
	const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

function inGamut({ l, c, h }: Oklch): [number, number, number] | null {
	const a = c * Math.cos((h * Math.PI) / 180);
	const b = c * Math.sin((h * Math.PI) / 180);
	const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const rgb: [number, number, number] = [
		4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
		-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
		-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
	];
	return rgb.every((v) => v >= -0.0005 && v <= 1.0005) ? rgb : null;
}

/** OKLCH → hex, lowering the chroma until the colour fits in sRGB */
export function oklchToHex(color: Oklch): string {
	let c = color.c;
	let rgb = inGamut({ ...color, c });
	while (!rgb && c > 0) {
		c = Math.max(0, c - 0.005);
		rgb = inGamut({ ...color, c });
	}
	return `#${(rgb ?? [0, 0, 0]).map((v) => fromLinear(v).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(hex: string): number {
	const [r, g, b] = hexToRgb(hex).map(toLinear) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours (1…21) */
export function contrast(a: string, b: string): number {
	const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
	return (x + 0.05) / (y + 0.05);
}

/** `share` of a and the rest of b, in sRGB */
export function mix(a: string, b: string, share: number): string {
	const p = hexToRgb(a);
	const q = hexToRgb(b);
	return `#${p
		.map((v, i) =>
			Math.round(v * share + q[i]! * (1 - share))
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
}

/** the colour, darkened (lower OKLCH lightness) until it reads on every background with at least `ratio` */
export function readableOn(color: string, backgrounds: string[], ratio = 4.5): string {
	const o = hexToOklch(color);
	let out = color;
	for (let l = o.l; l > 0.05 && backgrounds.some((bg) => contrast(out, bg) < ratio); l -= 0.02) out = oklchToHex({ ...o, l });
	return out;
}

/** white or the ink, whichever reads better on the background */
export function textOn(background: string, ink: string): string {
	return contrast("#ffffff", background) >= contrast(ink, background) ? "#ffffff" : ink;
}

/** the card colours for a tint; `palette` sets the light background's character */
export function cardPalette(tint: string | null | undefined, palette: PaletteName = "pastel"): CardPalette {
	const o = hexToOklch(tint && /^#?[0-9a-f]{6}$/i.test(tint) ? tint : FALLBACK_TINT);
	// a near-grey dish keeps a faint warm hue instead of a random one
	const h = o.c < 0.02 ? 70 : o.h;
	const c = o.c < 0.02 ? 0.02 : o.c;
	const light =
		palette === "vivid"
			? oklchToHex({ l: 0.86, c: clamp(c * 1.2, 0.08, 0.14), h })
			: palette === "natural"
				? oklchToHex({ l: 0.88, c: clamp(c * 0.8, 0.03, 0.09), h })
				: palette === "neutral"
					? oklchToHex({ l: 0.95, c: 0.008, h })
					: oklchToHex({ l: 0.93, c: clamp(c * 0.9, 0.045, 0.085), h });
	const ink = readableOn(oklchToHex({ l: 0.38, c: clamp(c * 1.4, 0.07, 0.14), h }), [light, CREAM]);
	return {
		light,
		ink,
		checks: oklchToHex({ l: 0.66, c: clamp(c * 1.8, 0.1, 0.16), h }),
		vivid: oklchToHex({ l: 0.64, c: clamp(c * 1.6, 0.12, 0.2), h }),
		// dark cards: a deep tone that still reads as the dish's colour (like the dark tinted buttons), not a brown
		deep: oklchToHex({ l: 0.33, c: clamp(c * 1.5, 0.07, 0.13), h }),
	};
}

/** the customiser's fixed background colours */
export const FIXED_COLORS = [
	{ id: "cream", hex: "#f6ecda" },
	{ id: "sand", hex: "#e9d3b0" },
	{ id: "sage", hex: "#d5e3c4" },
	{ id: "blush", hex: "#f6d6d2" },
	{ id: "sky", hex: "#d3e4f2" },
	{ id: "charcoal", hex: "#3a3637" },
] as const;

/** the sticker outline's colours */
export const OUTLINE_COLORS = [
	{ id: "white", hex: "#ffffff" },
	{ id: "cream", hex: "#fff6e6" },
	{ id: "charcoal", hex: "#3a3637" },
] as const;

/** a card without a cutout has no dish colour: a stable hue from its title instead (the same on every platform:
 *  Σ code unit × position, mod 360, over the title's UTF-16 code units), so neighbouring cards still differ */
export function titleTint(title: string): string {
	let sum = 0;
	for (let i = 0; i < title.length; i++) sum += title.charCodeAt(i) * (i + 1);
	return oklchToHex({ l: 0.6, c: 0.08, h: sum % 360 });
}
