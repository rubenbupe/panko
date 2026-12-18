/**
 * Drawn avatars ("doodles") for reviews without a photo: a line-art
 * character in the brand's colours, picked from a seed (the name), so a person
 * always gets the same one. The look (`neutral`, `woman`, `man`) is set by
 * whoever adds the review — never guessed from the name. Neutral draws only
 * short or curly hair, no beard. Returns SVG markup (no requests), used by the
 * React <Doodle>.
 */
export type DoodleLook = "neutral" | "woman" | "man";
/** The Spanish values the Strapi reviews store (neutro / mujer / hombre). */
export const DOODLE_LOOK_FROM_ES: Record<string, DoodleLook> = { neutro: "neutral", mujer: "woman", hombre: "man" };

const hash = (s: string) => {
	let h = 2166136261;
	for (const c of s) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
	h ^= h >>> 13;
	h = Math.imul(h, 0x5bd1e995);
	return (h ^ (h >>> 15)) >>> 0;
};

const BG = ["var(--color-accent-pale)", "#dbe9f6", "#f6e7d3", "#e7e1f5", "#f8dfe0", "#dff1ec"];
const SKIN = ["#f6d7bf", "#eac09f", "#d39a72", "#a8704a", "#7a4e33"];
const HAIR = ["#2b2321", "#5a3a26", "#a4683a", "#d9b06a", "#8f8f8f", "#3d2a4e"];
const SHIRT = ["var(--color-accent)", "#3d7fc4", "#e0a23b", "#7d6bd1", "var(--color-navy)", "#e46f6f"];
// hair styles: 0 short, 1 swept, 2 long, 3 bun, 4 bald, 5 curly
type HairStyle = 0 | 1 | 2 | 3 | 4 | 5;
const STYLES: Record<DoodleLook, HairStyle[]> = { woman: [2, 3, 5, 2], man: [0, 1, 4, 5], neutral: [0, 1, 5] };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function doodleSvg(seed: string, look: DoodleLook = "neutral", opts: { className?: string; label?: string } = {}): string {
	const pick = (n: number, salt: number) => hash(`${seed}#${salt}`) % n;
	// pick(list.length) is always a valid index of a non-empty list
	const pickFrom = <T>(list: readonly T[], salt: number): T => list[pick(list.length, salt)]!;
	const bg = pickFrom(BG, 1);
	const skin = pickFrom(SKIN, 2);
	const hair = pickFrom(HAIR, 3);
	const shirt = pickFrom(SHIRT, 4);
	const styles = STYLES[look] ?? STYLES.neutral;
	const style = pickFrom(styles, 5);
	const eyes = pick(3, 6);
	const mouth = pick(3, 7);
	const glasses = pick(4, 8) === 0;
	const beard = look === "man" && pick(3, 9) === 0;
	const earrings = look === "woman" && pick(2, 10) === 0;
	const ink = "var(--color-navy)";

	const parts: string[] = [`<rect width="64" height="64" fill="${bg}" stroke="none"/>`];
	if (style === 2) parts.push(`<path d="M17 30c-2 10-1 20 3 26h24c4-6 5-16 3-26" fill="${hair}"/>`);
	parts.push(
		`<path d="M12 66c1-10 9-16 20-16s19 6 20 16" fill="${shirt}"/>`,
		`<path d="M27 50c1 3 3 4 5 4s4-1 5-4"/>`,
		`<path d="M28 44v6M36 44v6"/>`,
		`<ellipse cx="32" cy="31" rx="13" ry="15" fill="${skin}"/>`,
		`<path d="M19 31c-2.5-1-3.5 4 0 4.5M45 31c2.5-1 3.5 4 0 4.5" fill="${skin}"/>`,
	);
	const HAIRS: Record<HairStyle, string> = {
		0: `<path d="M19 28c0-10 6-14 13-14s14 4 13 14c-3-4-8-6-13-6s-10 2-13 6z" fill="${hair}"/>`,
		1: `<path d="M18.5 30c-1-11 6-16 14-16 7 0 13 4 13 12-6 0-11-2-14-6-2 5-7 8-13 10z" fill="${hair}"/>`,
		2: `<path d="M18 32c-1-12 6-18 14-18s15 6 14 18c-4-6-6-9-7-12-4 4-11 6-21 12z" fill="${hair}"/>`,
		3: `<circle cx="32" cy="10" r="5" fill="${hair}"/><path d="M19 29c0-9 6-14 13-14s13 5 13 14c-4-3-8-5-13-5s-9 2-13 5z" fill="${hair}"/>`,
		4: `<path d="M20 24c2-6 7-9 12-9s10 3 12 9"/>`,
		5: `<path d="M18 30c-3-5-1-12 3-13 1-4 6-6 9-4 3-3 9-2 10 2 5 0 7 7 5 11-2-2-4-3-6-3-4 1-12 1-16 0-2 0-4 2-5 7z" fill="${hair}"/>`,
	};
	parts.push(HAIRS[style]);
	if (beard) parts.push(`<path d="M20 35c1 8 6 12 12 12s11-4 12-12c-3 3-7 4-12 4s-9-1-12-4z" fill="${hair}"/>`);
	if (earrings) parts.push(`<circle cx="18.5" cy="38" r="1.6" fill="#e0a23b"/><circle cx="45.5" cy="38" r="1.6" fill="#e0a23b"/>`);
	if (eyes === 0)
		parts.push(`<circle cx="26.5" cy="31" r="1.3" fill="${ink}" stroke="none"/><circle cx="37.5" cy="31" r="1.3" fill="${ink}" stroke="none"/>`);
	if (eyes === 1) parts.push(`<path d="M24.5 31.5c1-1.5 3-1.5 4 0M35.5 31.5c1-1.5 3-1.5 4 0"/>`);
	if (eyes === 2)
		parts.push(
			`<path d="M24 27.5c1.5-1 3.5-1 5 0M35 27.5c1.5-1 3.5-1 5 0"/><circle cx="26.5" cy="31.5" r="1.3" fill="${ink}" stroke="none"/><circle cx="37.5" cy="31.5" r="1.3" fill="${ink}" stroke="none"/>`,
		);
	if (glasses) parts.push(`<circle cx="26.5" cy="31" r="4"/><circle cx="37.5" cy="31" r="4"/><path d="M30.5 31h3"/>`);
	parts.push(`<path d="M32 33.5v3h-1.5"/>`);
	if (mouth === 0) parts.push(`<path d="M28 40c2 2 6 2 8 0"/>`);
	if (mouth === 1) parts.push(`<path d="M27.5 39.5c1 3 8 3 9 0z" fill="#ffffff"/>`);
	if (mouth === 2) parts.push(`<path d="M29 40.5c1.5 1 4.5 1 6 0"/>`);

	const a11y = opts.label ? `role="img" aria-label="${esc(opts.label)}"` : `aria-hidden="true"`;
	return `<svg viewBox="0 0 64 64" class="${esc(["shrink-0 rounded-full", opts.className].filter(Boolean).join(" "))}" ${a11y} fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${parts.join("")}</svg>`;
}
