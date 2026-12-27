import * as React from "react";
import { IconChefHat, IconClock, IconUsers } from "@tabler/icons-react";
import { cn, useMode } from "@panko/ui/react";
import type { CoverCutout } from "@panko/core/domain";
import { t } from "../i18n";
import { minutesLabel } from "../core";
import { PHOTO_DESIGN, PLATE_INSET, designOverflow, useCardDesign, type CardDesign } from "../state/cardDesign";
import { useCardPrefs } from "../data/cutouts";
import { auraBase } from "@panko/core/domain";
import { CREAM, NIGHT, cardPalette, hexToOklch, mix, oklchToHex, readableOn, textOn, titleTint } from "../state/cardPalette";
import { CutoutCard, CutoutPendingBadge } from "./CutoutCard";
import { RecipeArt, RecipePhotoCard, relativeDay, useImageUrl } from "./common";

/**
 * One recipe card for every style of the card customiser (state/cardDesign.ts; web trial): the photo card, the "aura"
 * card (F1, CutoutCard) or a designed cutout card, all from one configuration. Styles never mix: with cutouts on,
 * every card has the design, and a recipe without a ready cutout shows its photo (or the app's placeholder art) as a
 * rounded square where the dish would sit (the "tile"); a cutout on its way keeps the reveal placeholder over the tile,
 * or the pending badge. Nothing here makes or regenerates a cutout.
 */
export type CardRecipe = {
	title: string;
	cover: string | null;
	/** the cover's cutout, or null when cutouts are off */
	cut: CoverCutout | null;
	/** an AI cutout of this device is on its way */
	busy: boolean;
	servings: number;
	minutes: number;
	cookedAt?: number;
};

export function RecipeCardView({
	recipe,
	design,
	dark,
	className,
	style,
	overlay,
	selecting,
	size = "large",
}: {
	recipe: CardRecipe;
	design: CardDesign;
	/**
	 * large: the library's card; square: the same design in the meal plan's week calendar (≈198:160, the dish large at
	 * the top-right); small: the same design as a row (the plan's agenda)
	 */
	size?: "large" | "square" | "small";
	/** the app's resolved theme (a design with its own scheme ignores it) */
	dark: boolean;
	className?: string;
	style?: React.CSSProperties;
	/** e.g. the selection mark */
	overlay?: React.ReactNode;
	selecting?: boolean;
}) {
	// a card showing a ready dish shares the dish with the recipe page (motion.ts), not the whole card
	const dishShown = design.kind !== "photo" && !recipe.busy && recipe.cut?.state === "ready";
	let dishStyle: React.CSSProperties | undefined;
	if (dishShown && style?.viewTransitionName) {
		const { viewTransitionName, ...rest } = style;
		dishStyle = { viewTransitionName };
		style = rest;
	}
	if (size !== "large") return <SmallRecipeCard recipe={recipe} design={design} dark={dark} shape={size === "square" ? "square" : "row"} className={className} />;
	// a designed list leaves the room the dish rises into above every card (photo ones too, so the rows line up)
	const rise = design.kind === "designed" ? designOverflow(design) : 0;
	const card = renderCard();
	if (rise <= 0) return card;
	return (
		<span className="design-frame">
			<span className="design-rise" style={{ height: `${(rise * 100).toFixed(2)}cqw` }} aria-hidden="true" />
			{card}
		</span>
	);

	function renderCard() {
		const { cut, busy } = recipe;
		const caption = (cls: string) => (
			<>
				<span className="card-title-box text-sm font-bold leading-snug">
					<span className="text-clamp-2">{recipe.title || t("common.untitled")}</span>
				</span>
				<CardMeta servings={design.showServings ? recipe.servings : 0} minutes={design.showTime ? recipe.minutes : 0} cookedAt={design.showCooked ? recipe.cookedAt : undefined} className={cls} />
			</>
		);
		const ready = !busy && cut?.state === "ready" ? cut.entry : null;
		const badge = !selecting && !busy && cut?.state === "pending" ? <CutoutPendingBadge /> : null;
		if (design.kind === "aura")
			return (
				<CutoutCard entry={ready} photo={recipe.cover} title={recipe.title} reveal={busy} badge={badge} style={style} dishStyle={dishStyle} className={className}>
					{overlay}
					{caption("text-xs font-semibold opacity-90")}
				</CutoutCard>
			);
		if (design.kind === "designed")
			return (
				<DesignedCard
					hash={ready?.hash ?? null}
					tint={ready ? ready.tint : titleTint(recipe.title)}
					tile={ready ? null : { cover: recipe.cover, title: recipe.title, reveal: busy }}
					badge={badge}
					design={design}
					dark={design.scheme === "system" ? dark : design.scheme === "dark"}
					style={style}
					dishStyle={dishStyle}
					className={className}
				>
					{overlay}
					<span className="design-title card-title-box font-bold leading-snug">
						<span className="text-clamp-2">{recipe.title || t("common.untitled")}</span>
					</span>
					<CardMeta
						servings={design.showServings ? recipe.servings : 0}
						minutes={design.showTime ? recipe.minutes : 0}
						cookedAt={design.showCooked ? recipe.cookedAt : undefined}
						className="design-meta font-semibold"
					/>
				</DesignedCard>
			);
		return (
			<RecipePhotoCard hash={recipe.cover} title={recipe.title} style={style} className={className}>
				{overlay}
				<span className="photo-caption">{caption("text-xs font-semibold opacity-90")}</span>
			</RecipePhotoCard>
		);
	}
}

/**
 * The library's cards: the stored design and the app's theme, and the grid's class and room. With Card photos on
 * Photo the grid is the photo grid whatever the design (cutouts are off); the aura design keeps its own grid.
 */
export function useLibraryCards(): {
	design: CardDesign;
	dark: boolean;
	gridClass: string | undefined;
	gridStyle: React.CSSProperties | undefined;
} {
	const { design } = useCardDesign();
	const { resolvedMode } = useMode();
	const cutouts = useCardPrefs().cardPhotos === "cutout";
	const dark = resolvedMode === "dark";
	// cutouts off: photo cards, and no room above them
	if (!cutouts || design.kind === "photo")
		return {
			design: PHOTO_DESIGN,
			dark,
			gridClass: undefined,
			gridStyle: undefined,
		};
	if (design.kind === "aura") return { design, dark, gridClass: "cutout-grid", gridStyle: undefined };
	return {
		design,
		dark,
		gridClass: "design-grid",
		gridStyle: designGridStyle(design),
	};
}

/** a designed grid's cards' shape (the room above each card is the card's own, RecipeCardView) */
export function designGridStyle(design: CardDesign): React.CSSProperties {
	return { "--design-aspect": design.aspect } as React.CSSProperties;
}

/** a card's servings, time and "cooked …" line: icon and number, no separator */
export function CardMeta({ servings, minutes, cookedAt, className }: { servings: number; minutes: number; cookedAt?: number; className?: string }) {
	return (
		<>
			{(servings > 0 || minutes > 0) && (
				<span className={cn("flex items-center gap-2", className)}>
					{servings > 0 && (
						<span className="flex items-center gap-1">
							<IconUsers className="size-3.5" aria-hidden="true" />
							<span aria-hidden="true">{servings}</span>
							<span className="sr-only">{t("library.recipe.servingsShort", { count: servings })}</span>
						</span>
					)}
					{minutes > 0 && (
						<span className="flex min-w-0 items-center gap-1">
							<IconClock className="size-3.5 shrink-0" aria-hidden="true" />
							{/* its own box, so a narrow card ends it with an ellipsis instead of cutting it */}
							<span className="truncate">{minutesLabel(minutes)}</span>
						</span>
					)}
				</span>
			)}
			{cookedAt && (
				<span className={cn("flex items-center gap-1 truncate", className)}>
					<IconChefHat className="size-3.5 shrink-0" aria-hidden="true" />
					{t("library.recipe.cooked", { when: relativeDay(cookedAt) })}
				</span>
			)}
		</>
	);
}

/* ── the designed cutout card ── */

/** the card's colours for a design, a tint and a scheme */
export function designColors(design: CardDesign, tint: string | null, dark: boolean) {
	const p = cardPalette(tint, design.palette);
	const fixed = design.colorSource === "fixed" ? design.fixedColor : null;
	const fixedChecks = fixed ? oklchToHex({ ...hexToOklch(fixed), l: 0.62 }) : null;
	const checks = fixedChecks ?? p.checks;
	const lightBase = fixed ?? (design.palette === "vivid" ? p.vivid : p.light);
	let bg: string;
	let bottom: string;
	// a key card's own colour: its relief is the accent buttons' (packages/ui tokens.css --relief-accent-*), in this colour
	let key: string;
	if (dark) {
		const top = fixed ? mix(fixed, NIGHT, 0.4) : design.background === "gradient" ? p.ink : p.deep;
		bg = design.background === "gradient" ? `linear-gradient(180deg, ${top} 0%, ${NIGHT} 79%)` : top;
		bottom = design.background === "gradient" ? NIGHT : top;
		key = top;
	} else {
		bg = design.background === "gradient" ? `linear-gradient(180deg, ${lightBase} 0%, ${CREAM} 78%)` : lightBase;
		bottom = design.background === "gradient" ? CREAM : lightBase;
		key = lightBase;
	}
	const ink = fixed ? readableOn(oklchToHex({ ...hexToOklch(fixed), l: 0.36 }), [bottom]) : readableOn(p.ink, [bottom]);
	let title: string;
	let meta: string;
	if (design.background === "aura" || design.textColor === "light") {
		title = meta = "#ffffff";
	} else if (design.textColor === "dark") {
		title = meta = readableOn(p.ink, [bottom]);
	} else if (dark) {
		title = fixed ? mix(fixed, "#ffffff", 0.35) : p.light;
		meta = "#ffffff";
	} else {
		title = meta = textOn(bottom, ink);
	}
	const shadowText = design.background === "aura" || (dark && design.textColor !== "dark") || title === "#ffffff";
	return {
		bg,
		bottom,
		checks,
		title,
		meta,
		shadowText,
		key,
		// the accent's ink for this colour: its own deep tone (light; dark mixes the colour with black instead)
		keyInk: fixed ? oklchToHex({ ...hexToOklch(fixed), l: 0.36 }) : p.ink,
		keyRgb: rgbTriplet(key),
		base: dark ? NIGHT : mix(p.ink, "#000000", 0.4),
		patternOpacity: Math.min(1, design.patternOpacity * (dark ? 1.6 : 1)),
	};
}

/** "#rrggbb" → "r g b", for rgb(var(--x) / a) like the design system's --accent-rgb */
function rgbTriplet(hex: string): string {
	const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
	return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

const CORNERS: Record<CardDesign["corners"], string> = {
	none: "0",
	small: "0.75rem",
	medium: "1.25rem",
	large: "var(--radius-3xl)",
};

function DesignedCard({
	hash,
	tint,
	tile,
	badge,
	design: d,
	dark,
	className,
	style,
	dishStyle,
	children,
}: {
	hash: string | null;
	tint: string | null;
	/** no ready cutout: the photo (or the placeholder art) as a rounded square where the dish would sit */
	tile?: { cover: string | null; title: string; reveal: boolean } | null;
	/** e.g. the pending-cutout badge, in the card's corner */
	badge?: React.ReactNode;
	design: CardDesign;
	dark: boolean;
	className?: string;
	style?: React.CSSProperties;
	/** the dish's own style (its view-transition-name when it is the shared one) */
	dishStyle?: React.CSSProperties;
	children?: React.ReactNode;
}) {
	const img = useImageUrl(tile ? tile.cover : hash);
	const plate = useSticker(tile ? null : (img?.src ?? null), d.outline ? d.outlineWidth / Math.max(d.size, 1) : 0, d.outlineColor);
	const [shape, setShape] = React.useState(1);
	const captionRef = React.useRef<HTMLSpanElement>(null);
	// the caption's height (cqw), as if the title took its two lines, so every card in a row gets the same plate
	const [captionH, setCaptionH] = React.useState(30);
	const centred = d.framing === "centred";
	React.useLayoutEffect(() => {
		const el = captionRef.current;
		const card = el?.parentElement;
		if (centred || !el || !card) return;
		const measure = () => {
			const w = card.clientWidth;
			const title = el.querySelector<HTMLElement>(".design-title");
			if (w <= 0) return;
			const line = title ? parseFloat(getComputedStyle(title).lineHeight) || title.offsetHeight : 0;
			const h = el.offsetHeight + (title ? 2 * line - title.offsetHeight : 0);
			setCaptionH(Math.round((h / w) * 1000) / 10);
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		ro.observe(card);
		return () => ro.disconnect();
	}, [centred]);
	const c = React.useMemo(() => designColors(d, tint, dark), [d, tint, dark]);
	const H = 100 / d.aspect;
	const vars: Record<string, string | number> = {
		"--card-aspect": d.aspect,
		"--card-radius": CORNERS[d.corners],
		"--card-bg": c.bg,
		"--card-base": c.base,
		"--card-checks": c.checks,
		"--card-pattern-opacity": c.patternOpacity,
		"--card-pattern-size": `${d.patternScale}cqw`,
		"--card-pattern-fade": `${d.patternFade}%`,
		"--card-key": c.key,
		"--card-key-ink": c.keyInk,
		"--card-key-rgb": c.keyRgb,
		"--card-title": c.title,
		"--card-meta": c.meta,
		"--card-text-scale": d.textScale,
		"--card-text-shadow": c.shadowText ? "0 1px 8px rgb(0 0 0 / 0.3)" : "none",
	};
	const a = tile ? 1 : shape || 1;
	const shadow =
		d.shadow === "none"
			? "none"
			: d.shadow === "hard"
				? `drop-shadow(1.4cqw 1.8cqw 0 rgb(0 0 0 / ${(0.15 + 0.35 * d.shadowStrength).toFixed(2)}))`
				: `drop-shadow(0 2.6cqw 3.2cqw rgb(0 0 0 / ${(0.1 + 0.35 * d.shadowStrength).toFixed(2)}))`;
	// the plate's box (cqw of the card's width): its content is the cutout, already cropped to the dish
	let plateStyle: React.CSSProperties;
	// Where the dish may go: from the card's top inset, or up to `overflow` above the card when it pops out, down to the
	// caption. It is never cut by the card: not at the sides, not at the top.
	const top = d.popOut ? -d.overflow : PLATE_INSET;
	if (d.framing === "centred") {
		// Every dish gets about the same visual weight whatever its shape: a square one fills the room's height, a wider
		// one is scaled down by √aspect (same area) and never wider than the size; all are centred on the room's middle,
		// so a wide tray lines up with the bowls instead of sinking to the caption.
		const fill = (a > 1 ? 1 / Math.sqrt(a) : 1) * Math.min(1, d.size / 97);
		plateStyle = {
			height: `${(fill * 100).toFixed(2)}%`,
			maxWidth: `${Math.min(d.size, 100 - PLATE_INSET)}cqw`,
			top: "50%",
			transform: `translate(calc(-50% + ${d.offsetX}cqw), calc(-50% - ${d.offsetY}cqw)) rotate(${d.rotation}deg)`,
			filter: shadow,
		};
	} else {
		// close-up: a big dish against the card's right inset, resting on the caption; side: a smaller one, centred in the
		// room. Its rotated box always fits between the insets and between `top` and the caption (never over the title).
		const room = H - captionH - 1.5;
		const S = d.size;
		const maxW = d.framing === "closeup" ? 100 - 2 * PLATE_INSET : 62;
		const turn = (Math.abs(d.rotation) * Math.PI) / 180;
		const spreadW = (w0: number) => w0 * Math.cos(turn) + (w0 / a) * Math.sin(turn);
		const spreadH = (w0: number) => w0 * Math.sin(turn) + (w0 / a) * Math.cos(turn);
		let w = Math.min(S, maxW);
		w = Math.min(w, (w * maxW) / spreadW(w), (w * (room - top)) / spreadH(w));
		const h = w / a;
		const boxW = spreadW(w);
		const boxH = spreadH(w);
		const cx = 100 - PLATE_INSET - boxW / 2;
		const cy = d.framing === "closeup" ? room - boxH / 2 : Math.max(top + boxH / 2, Math.min((top + room) / 2, room - boxH / 2));
		plateStyle = {
			width: `${w}cqw`,
			height: `${h}cqw`,
			left: `${cx - w / 2 + d.offsetX}cqw`,
			top: `${cy - h / 2 - d.offsetY}cqw`,
			transform: `rotate(${d.rotation}deg)`,
			filter: shadow,
		};
	}
	const dish = tile ? (
		<span className="design-plate design-tile" style={plateStyle} data-reveal={tile.reveal ? "" : undefined}>
			<span className="design-tile-face">{img ? <img src={img.src} onError={img.fail} alt="" decoding="async" loading="lazy" /> : <RecipeArt title={tile.title} />}</span>
			{tile.reveal && (
				<span className="design-tile-reveal" role="status" aria-label={t("library.cutout.preparing")}>
					<svg className="cutout-reveal-arc" viewBox="0 0 100 100" aria-hidden="true">
						<circle cx="50" cy="50" r="46" />
						<circle className="arc" cx="50" cy="50" r="46" />
					</svg>
				</span>
			)}
		</span>
	) : (
		plate && (
			<img
				src={plate}
				alt=""
				decoding="async"
				className="design-plate"
				style={{ ...plateStyle, ...dishStyle }}
				data-hero-dish=""
				onLoad={(e) => setShape(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight))}
				onError={img?.fail}
			/>
		)
	);
	return (
		<span
			className={cn("design-card", className)}
			data-framing={d.framing}
			data-align={d.align}
			data-border={d.border ? "" : undefined}
			data-key={d.cardStyle === "key" ? "" : undefined}
			data-dark={dark ? "" : undefined}
			style={{ ...style, ...(vars as React.CSSProperties) }}
			data-hero=""
		>
			<span className="design-bg" aria-hidden="true">
				{d.background === "aura" && img && <span className="design-aura" style={{ backgroundImage: `url("${img.src}")` }} />}
				{d.pattern !== "none" && <span className="design-pattern" data-pattern={d.pattern} />}
			</span>
			{d.framing === "centred" ? (
				<span className="design-room" style={{ marginTop: `${top}cqw` }}>
					{dish}
				</span>
			) : (
				<span className="design-layer">{dish}</span>
			)}
			{badge}
			<span ref={captionRef} className="design-caption">
				{children}
			</span>
		</span>
	);
}

/* ── the meal plan's sizes: the same design, square or as a row ── */

/**
 * The library card's plan sizes (docs/ARCHITECTURE.md §4.8), in the same design (the photo card, the aura card or the
 * designed card: background, pattern, colours, key style, border, outline, shadow, text), radius 15 px:
 * - square (the web week calendar): ≈198:160, the dish large at the top-right, partly out of the frame and rotated −10°
 *   (a photo card: the photo fills it under a dark fade), the title (two lines) and meta at the bottom-left;
 * - row (everywhere else): the dish (or the photo, or the no-photo art) on the left, the title and meta beside it, the
 *   pattern fading out towards the text.
 * Nothing here makes a cutout.
 */
export function SmallRecipeCard({
	recipe,
	design: d,
	dark: appDark,
	shape = "row",
	className,
}: {
	recipe: CardRecipe;
	design: CardDesign;
	dark: boolean;
	shape?: "row" | "square";
	className?: string;
}) {
	const kind = d.kind;
	const ready = kind !== "photo" && !recipe.busy && recipe.cut?.state === "ready" ? recipe.cut.entry : null;
	const dark = kind === "designed" ? (d.scheme === "system" ? appDark : d.scheme === "dark") : appDark;
	const tint = ready ? ready.tint : titleTint(recipe.title);
	const c = React.useMemo(() => designColors(d, tint, dark), [d, tint, dark]);
	const cut = useImageUrl(ready?.hash);
	const photo = useImageUrl(ready && cut ? null : recipe.cover);
	const outline = kind === "designed" && d.outline ? d.outlineWidth / Math.max(d.size, 1) : 0;
	const plate = useSticker(ready && cut ? cut.src : null, outline, d.outlineColor);
	const designed = kind === "designed";
	const shadow =
		kind === "aura"
			? "drop-shadow(0 4px 5px rgb(0 0 0 / 0.35))"
			: !designed || d.shadow === "none"
				? "none"
				: d.shadow === "hard"
					? `drop-shadow(3px 4px 0 rgb(0 0 0 / ${(0.15 + 0.35 * d.shadowStrength).toFixed(2)}))`
					: `drop-shadow(0 5px 7px rgb(0 0 0 / ${(0.1 + 0.35 * d.shadowStrength).toFixed(2)}))`;
	const vars: Record<string, string | number> = { "--small-dish-shadow": shadow };
	if (designed)
		Object.assign(vars, {
			"--card-bg": c.bg,
			"--card-base": c.base,
			"--card-checks": c.checks,
			"--card-pattern-opacity": c.patternOpacity,
			// the pattern's period as on a library card about 12rem wide, so the small card keeps the big one's checks
			"--card-pattern-size": `calc(12rem * ${d.patternScale} / 100)`,
			"--card-pattern-fade": `${d.patternFade}%`,
			"--card-key": c.key,
			"--card-key-ink": c.keyInk,
			"--card-key-rgb": c.keyRgb,
			"--card-title": c.title,
			"--card-meta": c.meta,
			"--card-text-scale": d.textScale,
			"--card-text-shadow": c.shadowText ? "0 1px 8px rgb(0 0 0 / 0.3)" : "none",
		});
	if (kind === "aura" && ready?.tint) vars["--cutout-base"] = auraBase(ready.tint);
	const auraSrc = kind === "aura" || (designed && d.background === "aura") ? (cut ?? photo) : null;
	return (
		<span
			className={cn("small-card", designed && "design-card", className)}
			data-look={kind}
			data-shape={shape}
			data-key={designed && d.cardStyle === "key" ? "" : undefined}
			data-border={designed && d.border ? "" : undefined}
			data-dark={dark ? "" : undefined}
			style={vars as React.CSSProperties}
		>
			{designed && (
				<span className="design-bg" aria-hidden="true">
					{auraSrc && <span className="design-aura" style={{ backgroundImage: `url("${auraSrc.src}")` }} />}
					{d.pattern !== "none" && <span className={cn("design-pattern", shape === "row" && "small-pattern")} data-pattern={d.pattern} />}
				</span>
			)}
			{kind === "aura" && (
				<span className="cutout-aura" aria-hidden="true">
					{auraSrc && <span style={{ backgroundImage: `url("${auraSrc.src}")` }} />}
				</span>
			)}
			<span className="small-card-media" aria-hidden="true">
				{ready && cut && plate ? (
					<img src={plate} onError={cut.fail} alt="" decoding="async" loading="lazy" className="small-card-dish" />
				) : (
					<span className="small-card-tile">{photo ? <img src={photo.src} onError={photo.fail} alt="" decoding="async" loading="lazy" /> : <RecipeArt title={recipe.title} />}</span>
				)}
			</span>
			<span className="small-card-text">
				<span className="small-card-title font-bold leading-snug">
					<span className="text-clamp-2">{recipe.title || t("common.untitled")}</span>
				</span>
				<CardMeta
					servings={!designed || d.showServings ? recipe.servings : 0}
					minutes={!designed || d.showTime ? recipe.minutes : 0}
					className="small-card-meta font-semibold"
				/>
			</span>
		</span>
	);
}

/* ── sticker outline: computed once per cutout, width and colour, on a canvas (nothing is filtered while scrolling) ── */

const stickers = new Map<string, Promise<string>>();
/** the stickers already made, so a card (or the recipe page's cover) shows one on its first frame */
const madeStickers = new Map<string, string>();
const STICKER_CACHE = 120;

/** the cutout with a solid outline following its silhouette; `share` = outline width ÷ the plate's width */
export function useSticker(src: string | null, share: number, color: string): string | null {
	const key = src && share > 0 ? `${src}|${share.toFixed(4)}|${color}` : null;
	const [url, setUrl] = React.useState<{ key: string; url: string } | null>(null);
	React.useEffect(() => {
		if (!key || !src) return;
		let live = true;
		let p = stickers.get(key);
		if (!p) {
			p = makeSticker(src, share, color);
			stickers.set(key, p);
			if (stickers.size > STICKER_CACHE) {
				const [oldest] = stickers.keys();
				const old = stickers.get(oldest!);
				stickers.delete(oldest!);
				madeStickers.delete(oldest!);
				void old?.then(
					(u) => URL.revokeObjectURL(u),
					() => {},
				);
			}
		}
		p.then(
			(u) => {
				madeStickers.set(key, u);
				if (live) setUrl({ key, url: u });
			},
			() => live && setUrl({ key, url: src }),
		);
		return () => {
			live = false;
		};
	}, [key, src, share, color]);
	if (!src) return null;
	if (!key) return src;
	return url?.key === key ? url.url : (madeStickers.get(key) ?? null);
}

async function makeSticker(src: string, share: number, color: string): Promise<string> {
	const image = new Image();
	image.decoding = "async";
	image.src = src;
	await image.decode();
	const w = image.naturalWidth;
	const h = image.naturalHeight;
	const r = Math.max(1, Math.round(w * share));
	const canvas = document.createElement("canvas");
	canvas.width = w + 2 * r;
	canvas.height = h + 2 * r;
	const g = canvas.getContext("2d")!;
	// the silhouette in the outline colour…
	const sil = document.createElement("canvas");
	sil.width = w;
	sil.height = h;
	const s = sil.getContext("2d")!;
	s.drawImage(image, 0, 0);
	s.globalCompositeOperation = "source-in";
	s.fillStyle = color;
	s.fillRect(0, 0, w, h);
	// …stamped around a circle of the outline's radius (dilation), then the dish on top
	const steps = 32;
	for (let i = 0; i < steps; i++) {
		const t = (i / steps) * Math.PI * 2;
		g.drawImage(sil, r + Math.cos(t) * r, r + Math.sin(t) * r);
	}
	g.drawImage(sil, r, r);
	g.drawImage(image, r, r);
	const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
	if (!blob) throw new Error("sticker");
	return URL.createObjectURL(blob);
}
