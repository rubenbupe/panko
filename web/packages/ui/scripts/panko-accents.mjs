#!/usr/bin/env node
/**
 * Generates src/styles/accents.css: Panko's accent palette (Settings → App
 * color, the same ten colours as the iOS and Android apps) as token sets on
 * `<html data-theme="panko" data-accent="…">`. Every token derived
 * from its accent is recomputed per colour — the washes (soft, pale, glow), the
 * darker press shade, the text ink (a livelier deep tone, 3:1 on white) and the text on the
 * accent (white or a dark ink of the same hue, whichever reads better) — so a
 * change of accent re-themes the whole UI live.
 *
 *   node packages/ui/scripts/panko-accents.mjs   (no dependencies)
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** id, label (the English name the comments use), light and dark hex — ios/Panko/App/Theme.swift. Nine pastels: on
 * a fill they take dark ink (`--color-on-accent`), as text a deeper shade of their hue (`--color-accent-ink`). */
export const ACCENTS = [
	["peach", "Peach", "#ffb08a", "#ffb08a"],
	["apricot", "Apricot", "#ffc67a", "#ffc67a"],
	["butter", "Butter", "#f3d774", "#f3d774"],
	["pistachio", "Pistachio", "#b6d98c", "#b6d98c"],
	["mint", "Mint", "#93d6be", "#93d6be"],
	["sky", "Sky", "#94c6f0", "#94c6f0"],
	["lavender", "Lavender", "#bfaeef", "#bfaeef"],
	["blush", "Blush", "#f3a5bf", "#f3a5bf"],
	["coral", "Coral", "#f79a8c", "#f79a8c"],
];

const PAPER = "#fffdf9"; // the base paper (light, tokens.css)

/**
 * The base light neutrals (tokens.css), tinted by amber. Every accent re-tints them with its own
 * hue, keeping each neutral's lightness and its chroma relative to the accent's (as Android's M3 scheme does:
 * neutrals = the seed's hue at a low chroma). So the page, the sidebar, the cards and the text all change with
 * the accent; graphite (no chroma) gives plain greys. Dark mode already mixes the accent into its neutrals
 * (dark.css).
 */
const AMBER = "#e08a1e";
const NEUTRALS = {
	"--color-background": "#fffdf9",
	"--color-surface": "#fbf7f1",
	"--color-paper": "#fffdf9",
	"--color-ink-soft": "#f5eee4",
	"--color-navy": "#2c1e10",
	"--color-ink": "#2c1e10",
	"--color-body": "#5e4d3c",
	"--color-muted": "#86735f",
	"--color-line": "#ece2d4",
	"--color-line-soft": "#f3ebe0",
	"--color-line-strong": "#dfcfba",
	"--color-panel": "#3b2812",
};

/* ---------------------------------------------------------------- colour */
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (rgb) => "#" + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const delin = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const luminance = (rgb) => {
	const [r, g, b] = rgb.map(lin);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
	const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (l1 + 0.05) / (l2 + 0.05);
};
function toOklch(rgb) {
	const [r, g, b] = rgb.map(lin);
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
	const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	return [L, Math.hypot(A, B), Math.atan2(B, A)];
}
function fromOklch([L, C, H]) {
	const A = C * Math.cos(H);
	const B = C * Math.sin(H);
	const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
	const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
	const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	].map(delin);
}
const shade = (hex, dL, cScale = 1) => {
	const [L, C, H] = toOklch(hexToRgb(hex));
	return rgbToHex(fromOklch([Math.max(0, Math.min(1, L + dL)), C * cScale, H]));
};
const mix = (hex, base, amount) => {
	const a = hexToRgb(hex);
	const b = hexToRgb(base);
	return rgbToHex(a.map((v, i) => v * amount + b[i] * (1 - amount)));
};
/**
 * the accent as text/icon colour on a light background: a livelier, deeper tone of the same hue that reaches 3:1
 * on white. Plain darkening turns warm pastels brown, so yellows and oranges lean towards orange at full
 * saturation and violets stay soft. Same rule as the apps (iOS AccentContrast.deepInk, Android accentInk).
 */
function accentInk(hex) {
	const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
	const max = Math.max(r, g, b);
	const d = max - Math.min(r, g, b);
	const s = max === 0 ? 0 : d / max;
	if (s < 0.08) return hex;
	let h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	h = ((h * 60 + 360) % 360) / 360;
	let sat;
	if (h > 0.08 && h < 0.2) {
		h = 0.08 + (h - 0.08) * 0.55;
		sat = 1;
	} else if (h > 0.6 && h < 0.85) sat = 0.6;
	else sat = Math.max(s, 0.75);
	const hsv = (v) => {
		const f = (n) => {
			const k = (n + h * 6) % 6;
			return (v - v * sat * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
		};
		return [f(5), f(3), f(1)];
	};
	let v = max;
	let rgb = hsv(v);
	while (contrast(rgb, [255, 255, 255]) < 3 && v > 0.05) {
		v -= 0.01;
		rgb = hsv(v);
	}
	return rgbToHex(rgb);
}
/** text on the accent: dark ink on light accents (pastels), white on dark ones — as the apps do (AccentContrast) */
const DARK_INK = "#1d1b18";
function onAccent(hex) {
	return luminance(hexToRgb(hex)) > 0.4 ? DARK_INK : "#ffffff";
}
const rgbTriplet = (hex) => hexToRgb(hex).join(" ");

/** a neutral of the amber base moved to `accent`'s hue, its chroma scaled by the accents' chroma ratio */
function retint(neutral, accent) {
	const [, ca, ha] = toOklch(hexToRgb(AMBER));
	const [, cx, hx] = toOklch(hexToRgb(accent));
	const [L, C, H] = toOklch(hexToRgb(neutral));
	// a faint warmth only: at amber's full chroma the dark neutrals (text, panels) read brown
	const ratio = Math.min(1, cx / ca) * 0.35;
	return rgbToHex(fromOklch([L, C * ratio, H - ha + hx]));
}

/* ------------------------------------------------------------------ css */
let css = `/*
 * Panko's accent colours (Settings → App color), generated by
 * scripts/panko-accents.mjs — don't edit by hand. Set on <html>:
 *   <html data-theme="panko" data-accent="blue">
 * Without data-accent the base amber (tokens.css) applies. Each set holds
 * every token derived from the accent — the neutrals too (page,
 * sidebar, cards, lines, text take the accent's hue, as in the apps); dark
 * mode recomputes the neutrals, washes and ink from --color-accent, as
 * dark.css does.
 */
`;
for (const [id, label, light, dark] of ACCENTS) {
	const tinted = Object.fromEntries(Object.entries(NEUTRALS).map(([k, v]) => [k, retint(v, light)]));
	const paper = tinted["--color-paper"];
	const soft = mix(light, paper, 0.08);
	const t = {
		...tinted,
		"--ink-rgb": rgbTriplet(retint("#34200a", light)),
		"--accent-rgb": rgbTriplet(light),
		"--glow-rgb": rgbTriplet(shade(light, 0.06)),
		"--color-accent": light,
		"--color-accent-dark": shade(light, -0.07),
		"--color-accent-ink": accentInk(light),
		"--color-accent-soft": soft,
		"--color-accent-pale": mix(light, paper, 0.24),
		"--color-accent-glow": mix(light, paper, 0.16),
		"--color-on-accent": onAccent(light),
	};
	const d = {
		"--accent-rgb": rgbTriplet(dark),
		"--color-accent": dark,
		"--color-accent-dark": shade(dark, -0.07),
		"--color-on-accent": onAccent(dark),
		// the light set's neutrals, washes and ink would outweigh dark.css's: derive them again, as dark.css does
		"--ink-rgb": "0 0 0",
		"--color-background": "color-mix(in oklab, #0d1015 92%, var(--color-accent))",
		"--color-surface": "color-mix(in oklab, #0b0e12 92%, var(--color-accent))",
		"--color-paper": "color-mix(in oklab, #161a21 92%, var(--color-accent))",
		"--color-ink-soft": "color-mix(in oklab, #1c212a 92%, var(--color-accent))",
		"--color-panel": "color-mix(in oklab, #10141b 88%, var(--color-accent))",
		"--color-navy": "#eef1f5",
		"--color-ink": "#e7ebf0",
		"--color-body": "#b8c1cc",
		"--color-muted": "#8c97a5",
		"--color-line": "color-mix(in oklab, #2b313b 90%, var(--color-accent))",
		"--color-line-soft": "color-mix(in oklab, #232831 90%, var(--color-accent))",
		"--color-line-strong": "color-mix(in oklab, #48515f 88%, var(--color-accent))",
		"--color-accent-soft": "color-mix(in oklab, var(--color-accent) 13%, var(--color-paper))",
		"--color-accent-pale": "color-mix(in oklab, var(--color-accent) 24%, var(--color-paper))",
		"--color-accent-glow": "color-mix(in oklab, var(--color-accent) 18%, var(--color-paper))",
		"--color-accent-ink": "color-mix(in oklab, var(--color-accent) 62%, white)",
	};
	const body = (o) => Object.entries(o).map(([k, v]) => `  ${k}: ${v};`).join("\n");
	css += `
/* ${label} · on-accent ${t["--color-on-accent"]} ${contrast(hexToRgb(light), hexToRgb(t["--color-on-accent"])).toFixed(1)}:1 · ink ${contrast(hexToRgb(t["--color-accent-ink"]), hexToRgb(paper)).toFixed(1)}:1 · muted ${contrast(hexToRgb(t["--color-muted"]), hexToRgb(t["--color-surface"])).toFixed(1)}:1 */
:root[data-theme="panko"][data-accent="${id}"],
[data-theme="panko"][data-accent="${id}"] {
${body(t)}
}
:root[data-theme="panko"][data-accent="${id}"][data-mode="dark"],
[data-theme="panko"][data-accent="${id}"][data-mode="dark"],
[data-mode="dark"] [data-theme="panko"][data-accent="${id}"],
[data-mode="dark"][data-theme="panko"] [data-accent="${id}"],
[data-theme="panko"][data-accent="${id}"] [data-mode="dark"] {
${body(d)}
}
`;
}

const out = fileURLToPath(new URL("../src/styles/accents.css", import.meta.url));
writeFileSync(out, css);
console.log(`wrote ${out}`);
