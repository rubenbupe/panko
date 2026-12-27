import * as React from "react";
import { auraBase, coverCutout } from "@panko/core/domain";
import { useMode } from "@panko/ui/react";
import { useCardPrefs, useCutoutBusy } from "../data/cutouts";
import { coverHash, type Recipe } from "../data/recipes";
import { useCardDesign, type CardDesign } from "../state/cardDesign";
import { designColors, useSticker } from "./DesignCard";
import { useImageUrl } from "./common";
import { cachedDishBounds, loadDishBounds, type DishBounds } from "./dishBounds";

/**
 * The recipe page's cover in Cut-out dish mode (docs/FEATURES.md, "Recipe page cover"): when the library shows cut-out
 * dishes and the recipe has a ready cutout of its cover, the photo's box shows the library's card design (its colours,
 * pattern and light or dark look; never a key's border, lip or band) fading out top to bottom into the page, and the
 * dish whole and centred on it. Only the background fades: the dish stays sharp and opaque. The dish is the element
 * shared with the card (motion.ts); nothing here makes or regenerates a cutout.
 */

/** the recipe's ready cutout and the design it shows on, or null when its cover is a photo */
export function useDetailCutout(recipe: Recipe): { hash: string; tint: string | null; design: CardDesign; dark: boolean } | null {
	const prefs = useCardPrefs();
	const { design } = useCardDesign();
	const { resolvedMode } = useMode();
	const busy = useCutoutBusy(recipe.id);
	if (prefs.cardPhotos !== "cutout" || design.kind === "photo" || busy || !coverHash(recipe)) return null;
	const cut = coverCutout(recipe);
	if (cut.state !== "ready" || !cut.entry.hash) return null;
	const dark = design.scheme === "system" ? resolvedMode === "dark" : design.scheme === "dark";
	return { hash: cut.entry.hash, tint: cut.entry.tint ?? null, design, dark };
}

/** the dish's box: shares of the cover's width and height */
const BOX_W = 0.92;
const BOX_H = 0.88;
const BOX_H_CLOSEUP = 0.94;
/** the cover's shape (the page's photo box) */
const ASPECT = 4 / 3;
/** the pattern keeps the period it has on a library card this wide (px) */
const PATTERN_CARD = 180;

export function DetailCutoutCover({
	hash,
	tint,
	design: d,
	dark,
	dishStyle,
	alt,
	onDish,
}: {
	hash: string;
	tint: string | null;
	design: CardDesign;
	dark: boolean;
	/** the dish's view-transition-name (motion.ts heroStyle) */
	dishStyle?: React.CSSProperties;
	alt: string;
	/** the dish shown (an image URL), the photo viewer's first page */
	onDish?: (src: string) => void;
}) {
	// the card's copy at once (no blank first frame in the transition), then the recipe page's sharper one
	const thumb = useImageUrl(hash);
	const medium = useImageUrl(hash, "medium");
	const src = medium ?? thumb;
	const aura = d.kind === "aura";
	const share = !aura && d.outline ? d.outlineWidth / Math.max(d.size, 1) : 0;
	const made = useSticker(src?.src ?? null, share, d.outlineColor);
	// the dish swaps to the sharper copy only once that one is measured: it never blinks or jumps
	const measuredMade = useDishBounds(made);
	const shown = React.useRef<{ plate: string; bounds: DishBounds } | null>(null);
	if (made && measuredMade) shown.current = { plate: made, bounds: measuredMade };
	const plate = shown.current?.plate ?? null;
	const bounds = shown.current?.bounds ?? null;
	React.useEffect(() => {
		if (plate) onDish?.(plate);
	}, [plate, onDish]);

	const c = React.useMemo(() => (aura ? null : designColors(d, tint, dark)), [aura, d, tint, dark]);
	const vars: Record<string, string | number> = c
		? {
				"--card-bg": c.bg,
				"--card-base": c.base,
				"--card-checks": c.checks,
				"--card-pattern-opacity": c.patternOpacity,
				"--card-pattern-size": `${((d.patternScale * PATTERN_CARD) / 100).toFixed(1)}px`,
				"--card-pattern-fade": `${d.patternFade}%`,
			}
		: { "--cutout-base": tint ? auraBase(tint) : "#4d3a26" };

	// the visible dish (the image without its transparent margins) fitted in the box, in cqw of the cover's width
	let dish: React.CSSProperties | null = null;
	if (plate && bounds) {
		const shape = bounds.aspect;
		const H = 100 / ASPECT;
		const boxW = 100 * BOX_W;
		const boxH = H * (d.framing === "closeup" ? BOX_H_CLOSEUP : BOX_H);
		const contentAspect = (bounds.w * shape) / Math.max(0.001, bounds.h);
		const contentW = Math.min(boxW, boxH * contentAspect);
		const w = contentW / Math.max(0.001, bounds.w);
		const h = w / shape;
		const u = contentW / 100;
		const shadow =
			aura || d.shadow === "soft"
				? `drop-shadow(0 ${(2.6 * u).toFixed(2)}cqw ${(3.2 * u).toFixed(2)}cqw rgb(0 0 0 / ${aura ? 0.35 : (0.1 + 0.35 * d.shadowStrength).toFixed(2)}))`
				: d.shadow === "hard"
					? `drop-shadow(${(1.4 * u).toFixed(2)}cqw ${(1.8 * u).toFixed(2)}cqw 0 rgb(0 0 0 / ${(0.15 + 0.35 * d.shadowStrength).toFixed(2)}))`
					: "none";
		dish = {
			width: `${w.toFixed(2)}cqw`,
			height: `${h.toFixed(2)}cqw`,
			left: `${(50 - (bounds.x + bounds.w / 2) * w).toFixed(2)}cqw`,
			top: `${(H / 2 - (bounds.y + bounds.h / 2) * h).toFixed(2)}cqw`,
			filter: shadow,
		};
	}

	return (
		<span className="detail-cover" data-dark={dark ? "" : undefined} style={vars as React.CSSProperties}>
			{aura ? (
				<span className="cutout-aura detail-cover-bg" aria-hidden="true">
					{src && <span style={{ backgroundImage: `url("${src.src}")` }} />}
				</span>
			) : (
				<span className="design-bg detail-cover-bg" aria-hidden="true">
					{d.background === "aura" && src && <span className="design-aura" style={{ backgroundImage: `url("${src.src}")` }} />}
					{d.pattern !== "none" && <span className="design-pattern" data-pattern={d.pattern} />}
				</span>
			)}
			{plate && (
				<img
					src={plate}
					alt={alt}
					decoding="sync"
					className="detail-cover-dish"
					style={{ ...(dish ?? { visibility: "hidden" }), ...dishStyle }}
					onError={src?.fail}
				/>
			)}
		</span>
	);
}

function useDishBounds(src: string | null): DishBounds | null {
	const [state, setState] = React.useState<{ src: string; b: DishBounds } | null>(null);
	const hit = src ? cachedDishBounds(src) : null;
	React.useEffect(() => {
		if (!src || cachedDishBounds(src)) return;
		let live = true;
		void loadDishBounds(src).then((b) => live && b && setState({ src, b }));
		return () => {
			live = false;
		};
	}, [src]);
	if (!src) return null;
	return hit ?? (state?.src === src ? state.b : null);
}
