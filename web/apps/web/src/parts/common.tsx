import * as React from "react";
import { IconChevronLeft, IconChevronRight, IconToolsKitchen2 } from "@tabler/icons-react";
import { AspectRatio, Dialog, DialogContent, DialogTitle, Doodle, cn } from "@panko/ui/react";
import { releaseFull, useBlobUrl, type PhotoSize } from "../data/blobs";
import { formatDate, formatTime, t, upperFirst } from "../i18n";

/** a person's drawn avatar (the system's doodles), named for screen readers */
export function PersonAvatar({ name, size = "sm", label = true }: { name: string; size?: "xs" | "sm" | "md"; label?: boolean }) {
	return <Doodle seed={name} label={label ? name : undefined} className={{ xs: "size-5", sm: "size-6", md: "size-9" }[size]} />;
}

/** the blob's URL, or null when there is none or the browser can't decode it (a broken photo shows the placeholder);
 *  an app path ("/…", e.g. the card customiser's bundled samples) is used as it is */
export function useImageUrl(hash: string | null | undefined, size: PhotoSize = "thumb"): { src: string; fail: () => void } | null {
	const path = hash?.startsWith("/") ? hash : null;
	const blob = useBlobUrl(path ? null : hash, size);
	const url = path ?? blob;
	const [broken, setBroken] = React.useState<string | null>(null);
	if (!url || broken === url) return null;
	return { src: url, fail: () => setBroken(url) };
}

/** the app icon's sparkles («sparkles» layer of the icon artwork), drawn in its own coordinates */
const SPARKS = "M1604.4 660C1604.9 674.1 1582.5 719 1575.9 734.2C1572.4 742.2 1569.6 754 1563.5 760.2C1561.4 762.3 1558.5 763.4 1555.9 764.7C1543.4 770.9 1531.8 768.1 1523.9 756.4C1521.8 753.2 1519.9 750.2 1519.6 746.2C1517.9 726.5 1532.9 691.6 1538 671.3C1540 663.1 1542.3 648 1547.9 641.8C1567.1 620.7 1603.3 629.5 1604.4 660ZM1617.1 816.3C1600.7 816.5 1590.3 795.5 1596.3 781.5C1600.4 771.9 1608.8 765 1615.7 757.5C1619.6 753.2 1622.9 748.4 1626.7 744C1633.4 736.3 1640.6 729.4 1647.3 721.8C1649.7 719.2 1651.4 716 1653.8 713.5C1659.3 707.3 1670.5 701.6 1679 701.9C1702.7 702.9 1713.9 729.4 1703.8 749.2C1698.9 758.8 1689.3 764.8 1681.3 771.4C1675.9 776 1671.2 781.4 1665.7 785.9C1663.3 787.9 1660.2 788.9 1657.8 790.9C1656 792.5 1654.7 794.7 1652.8 796.3C1644 803.7 1629.1 816.1 1617.1 816.3ZM1724.5 821.4C1728.2 821.6 1731.7 823.5 1735 825C1749.9 832.1 1757.3 849.3 1750.8 864.9C1749.6 867.8 1748.4 871.1 1746.2 873.5C1734.5 886.1 1705.4 888.9 1689 892.5C1683.3 893.8 1667.6 898.2 1662.7 897.8C1645.2 896.4 1635.6 882.5 1639 865.7C1639.6 862.4 1640.6 858.9 1642.9 856.3C1654 844.1 1672.4 840.2 1687.5 834.8C1692.9 832.9 1697.8 830 1703.3 828.2C1709.7 826.1 1717.4 821.1 1724.5 821.4Z";

/** the first letter or digit of a title, uppercased; null when it has none */
function initialOf(title: string | undefined): string | null {
	const m = title?.match(/[\p{L}\p{N}]/u);
	return m ? upperFirst(m[0]) : null;
}

/** what a recipe without a photo shows: the app icon's gradient (follows the accent and dark mode) with the title's
 *  initial and the icon's sparkles; the cutlery when the title has no letter */
export function RecipeArt({ title }: { title?: string }) {
	const initial = initialOf(title);
	return (
		<span className="recipe-art" aria-hidden="true">
			<span className="recipe-art-glyph">
				{initial ?? <IconToolsKitchen2 className="recipe-art-icon" />}
				<svg className="recipe-art-sparks" viewBox="1500 615 265 290" fill="currentColor">
					<path d={SPARKS} />
				</svg>
			</span>
		</span>
	);
}

/** a recipe's photo (a blob by hash), 4:3 with the theme's corner; RecipeArt (from `title`) when it has none.
 *  `size`: the thumbnail for cards (default), the medium one for the recipe's own page */
export function RecipeImage({
	hash,
	title,
	ratio = 4 / 3,
	className,
	alt = "",
	size = "thumb",
	style,
}: {
	hash: string | null | undefined;
	/** the recipe's title, for the initial when there's no photo */
	title?: string;
	ratio?: number;
	className?: string;
	alt?: string;
	size?: Exclude<PhotoSize, "full">;
	/** e.g. the shared photo's view-transition-name (motion.ts heroStyle) */
	style?: React.CSSProperties;
}) {
	const url = useImageUrl(hash, size);
	return (
		<div className={cn("relative overflow-hidden rounded-2xl", className)} style={style} data-hero="">
			<AspectRatio ratio={ratio}>
				{url ? (
					<img src={url.src} onError={url.fail} alt={alt} className="size-full object-cover transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none" />
				) : (
					<RecipeArt title={title} />
				)}
			</AspectRatio>
		</div>
	);
}

/** a recipe's photo filling a .photo-card (190px, the theme's corner), with `children` over it (a .photo-caption,
 *  a selection mark); without a photo, RecipeArt as in RecipeImage */
export function RecipePhotoCard({
	hash,
	title,
	className,
	style,
	children,
}: {
	hash: string | null | undefined;
	/** the recipe's title, for the initial when there's no photo */
	title?: string;
	className?: string;
	/** e.g. the shared photo's view-transition-name (motion.ts heroStyle) */
	style?: React.CSSProperties;
	children?: React.ReactNode;
}) {
	const url = useImageUrl(hash);
	return (
		<span className={cn("photo-card", className)} style={style} data-empty={url ? undefined : ""} data-hero="">
			{url ? (
				<span className="photo-media">
					{/* no zoom on hover: it made scrolling over the cards stutter. The caption's progressive blur is the
					    backdrop-filter one in Firefox and these blurred copies elsewhere (components.css says why) */}
					<img src={url.src} onError={url.fail} alt="" decoding="async" loading="lazy" />
					{[1, 2, 3].map((n) => (
						<span key={n} className={`photo-blur photo-blur-${n}`} aria-hidden="true">
							<img src={url.src} alt="" decoding="async" loading="lazy" />
						</span>
					))}
				</span>
			) : (
				<RecipeArt title={title} />
			)}
			{children}
		</span>
	);
}

/** a page of the photo viewer: the cut-out dish (an image URL already in memory) or a stored photo */
export type ViewerPage = { dish: string } | { hash: string };

/** the photos at full size, over everything, one page at a time (← → or the arrows); in Cut-out dish mode the cover's
    dish comes first. Photos are downloaded only while shown and never kept in the browser */
export function PhotoViewer({
	pages,
	index,
	alt,
	onIndex,
	onClose,
}: {
	pages: ViewerPage[];
	/** the page shown, or null when closed */
	index: number | null;
	alt: string;
	onIndex: (index: number) => void;
	onClose: () => void;
}) {
	const open = index !== null && pages.length > 0;
	const at = open ? Math.min(Math.max(index, 0), pages.length - 1) : 0;
	const page = open ? pages[at] : null;
	const hash = page && "hash" in page ? page.hash : null;
	const url = useBlobUrl(hash, "full");
	React.useEffect(() => (hash ? () => releaseFull(hash) : undefined), [hash]);
	const go = (step: number) => {
		const next = at + step;
		if (next >= 0 && next < pages.length) onIndex(next);
	};
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent
				size="xl"
				closeLabel={t("common.close")}
				onKeyDown={(e) => {
					if (e.key === "ArrowLeft") go(-1);
					else if (e.key === "ArrowRight") go(1);
				}}
			>
				<DialogTitle className="sr-only">{alt}</DialogTitle>
				<div className="relative">
					{page && "dish" in page ? (
						<img src={page.dish} alt={alt} className="max-h-[80vh] w-full object-contain" />
					) : url ? (
						<img src={url} alt={alt} className="max-h-[80vh] w-full rounded-xl object-contain" />
					) : (
						<div className="grid aspect-4/3 w-full place-items-center text-muted" role="status">
							{t("library.photo.loading")}
						</div>
					)}
					{pages.length > 1 && (
						<>
							<button type="button" className="viewer-step" data-side="start" disabled={at === 0} onClick={() => go(-1)} aria-label={t("common.previous")}>
								<IconChevronLeft />
							</button>
							<button type="button" className="viewer-step" data-side="end" disabled={at === pages.length - 1} onClick={() => go(1)} aria-label={t("common.next")}>
								<IconChevronRight />
							</button>
						</>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}

/** a thumbnail for lists (ItemMedia variant="thumb") */
export function RecipeThumb({ hash, title }: { hash: string | null | undefined; title?: string }) {
	const url = useImageUrl(hash);
	return url ? (
		<img src={url.src} onError={url.fail} alt="" />
	) : (
		<span className="relative block size-full">
			<RecipeArt title={title} />
		</span>
	);
}

/** «5 min ago», «yesterday», «on Tuesday», «Mar 3» (in the current language) */
export function relativeDay(ms: number, now = Date.now()): string {
	const d = new Date(ms);
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	const day = new Date(d);
	day.setHours(0, 0, 0, 0);
	const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000);
	if (diff === 0) {
		const mins = Math.round((now - ms) / 60_000);
		if (mins < 1) return t("library.when.now");
		if (mins < 60) return t("library.when.minutesAgo", { count: mins });
		return t("library.when.today", { time: formatTime(d) });
	}
	if (diff === 1) return t("library.when.yesterday");
	if (diff > 1 && diff < 7) return t("library.when.weekday", { day: formatDate(d, { weekday: "long" }) });
	return formatDate(d, { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function useDebounced<T>(value: T, ms: number): T {
	const [v, setV] = React.useState(value);
	React.useEffect(() => {
		const id = window.setTimeout(() => setV(value), ms);
		return () => window.clearTimeout(id);
	}, [value, ms]);
	return v;
}
