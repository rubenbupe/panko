import * as React from "react";
import { IconSparkles } from "@tabler/icons-react";
import { cn } from "@panko/ui/react";
import { auraBase, type CutoutEntry } from "@panko/core/domain";
import { t } from "../i18n";
import { RecipeArt, useImageUrl } from "./common";

/**
 * A recipe card with its dish cut out (docs/ARCHITECTURE.md §4.6, "aura"): the card's background is the cutout itself,
 * scaled to cover it with 30 % overscan, heavily blurred, saturated and darkened, over the darkened tint (`auraBase`,
 * also shown while it loads); the plate overflows the top edge and sits on the bottom of its box, just above the white
 * title (same type as the photo card) and meta. Same in light and dark mode. `reveal` is the placeholder while an AI
 * cutout of this device is on its way: the photo, sharp, in a circle where the plate goes, with an indeterminate
 * accent arc around it, over an aura of the photo; the plate then fades and scales in. Without a cutout (none yet, or
 * it failed) the photo, or the app's placeholder art, sits where the plate goes as a rounded square, over its aura.
 */
export function CutoutCard({
	entry,
	photo,
	title,
	reveal,
	badge,
	className,
	style,
	dishStyle,
	children,
}: {
	entry: CutoutEntry | null;
	/** the cover photo's hash (shown while revealing) */
	photo: string | null;
	/** the recipe's title, for the placeholder art when there's no photo */
	title?: string;
	reveal: boolean;
	/** e.g. the pending-cutout badge, in the card's corner */
	badge?: React.ReactNode;
	className?: string;
	style?: React.CSSProperties;
	/** the dish's own style (its view-transition-name when it is the shared one) */
	dishStyle?: React.CSSProperties;
	/** the caption (title and meta) */
	children?: React.ReactNode;
}) {
	const cut = useImageUrl(reveal ? null : entry?.hash);
	// the photo: while revealing, and as the tile when there is no cutout
	const src = useImageUrl(reveal || !entry ? photo : null);
	// the plate arrives after a reveal: animate it in once
	const [arrive, setArrive] = React.useState(false);
	const wasRevealing = React.useRef(reveal);
	React.useEffect(() => {
		if (wasRevealing.current && !reveal) setArrive(true);
		wasRevealing.current = reveal;
	}, [reveal]);
	const base = entry?.tint ? auraBase(entry.tint) : null;
	return (
		<span className={cn("cutout-card", className)} style={{ ...style, ...(base ? ({ "--cutout-base": base } as React.CSSProperties) : {}) }} data-hero="">
			<span className="cutout-aura" aria-hidden="true">
				{(cut ?? src) && <span style={{ backgroundImage: `url("${(cut ?? src)!.src}")` }} />}
			</span>
			<span className="cutout-plate">
				{reveal ? (
					<span className="cutout-reveal" role="status" aria-label={t("library.cutout.preparing")}>
						{src && <img src={src.src} onError={src.fail} alt="" className="cutout-reveal-photo" />}
						<svg className="cutout-reveal-arc" viewBox="0 0 100 100" aria-hidden="true">
							<circle cx="50" cy="50" r="46" />
							<circle className="arc" cx="50" cy="50" r="46" />
						</svg>
					</span>
				) : entry ? (
					cut && <img src={cut.src} onError={cut.fail} alt="" decoding="async" loading="lazy" className={cn(arrive && "cutout-arrive")} style={dishStyle} data-hero-dish="" />
				) : (
					<span className="cutout-tile">{src ? <img src={src.src} onError={src.fail} alt="" decoding="async" loading="lazy" /> : <RecipeArt title={title} />}</span>
				)}
			</span>
			{badge}
			<span className="cutout-caption">{children}</span>
		</span>
	);
}

/** the small badge on a photo card whose cutout is on its way (a batch, or waiting to be finished) */
export function CutoutPendingBadge() {
	return (
		<span className="cutout-pending" title={t("library.cutout.pending")} aria-label={t("library.cutout.pending")}>
			<IconSparkles aria-hidden="true" />
		</span>
	);
}
