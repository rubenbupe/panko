import * as React from "react";
import { cn } from "@panko/ui/react";
import { LOGO_ART, LOGO_BOX, LOGO_GRADIENT, LOGO_CRUMB, LOGO_STOPS, WORDMARK } from "./brand-art";

const SIZES = { sm: 32, md: 40, lg: 56 } as const;

/**
 * the Panko icon (the croquette with a chef's hat) on an accent-coloured background: the gradient comes from the
 * --logo-0…5 variables (styles.css), which change with the accent and with dark mode
 */
export function PankoMark({ size = "md", className, title }: { size?: keyof typeof SIZES; className?: string; title?: string }) {
	const id = React.useId().replace(/:/g, "");
	const art = React.useMemo(() => LOGO_ART.replaceAll("url(#CRUMB)", `url(#${id}-crumb)`), [id]);
	const crumb = React.useMemo(() => LOGO_CRUMB.replace('id="CRUMB"', `id="${id}-crumb"`), [id]);
	const { x, y, size: s } = LOGO_BOX;
	const px = SIZES[size];
	return (
		<svg
			viewBox={`${x} ${y} ${s} ${s}`}
			width={px}
			height={px}
			className={cn("shrink-0", className)}
			role={title ? "img" : undefined}
			aria-label={title}
			aria-hidden={title ? undefined : true}
		>
			<defs dangerouslySetInnerHTML={{ __html: crumb }} />
			<defs>
				<linearGradient id={`${id}-background`} gradientUnits="userSpaceOnUse" x1={LOGO_GRADIENT.x1} y1={LOGO_GRADIENT.y1} x2={LOGO_GRADIENT.x2} y2={LOGO_GRADIENT.y2}>
					{LOGO_GRADIENT.offsets.map((o, i) => (
						<stop key={o} offset={o} style={{ stopColor: `var(--logo-${i})` }} />
					))}
				</linearGradient>
			</defs>
			<rect x={x} y={y} width={s} height={s} rx={s * 0.225} fill={`url(#${id}-background)`} />
			<g dangerouslySetInnerHTML={{ __html: art }} />
		</svg>
	);
}

/** «panko» as in the logo (follows the text colour) */
// the wordmark's sparks (orange in the original) take the accent colour
const WORDMARK_ACCENT = WORDMARK.replace('fill="#F5A729"', 'style="fill: var(--color-accent)"');

export function PankoWordmark({ className }: { className?: string }) {
	return <svg viewBox="140 800 960 340" className={className} aria-hidden fill="currentColor" dangerouslySetInnerHTML={{ __html: WORDMARK_ACCENT }} />;
}

/**
 * the logo: icon and name. In the sidebar collapsed to icons only the icon remains (like the
 * design system's sidebar rows); the name stays for screen readers.
 */
export function PankoLogo({ size = "md", className }: { size?: keyof typeof SIZES; className?: string }) {
	return (
		<span data-slot="app-logo" className={cn("inline-flex items-center gap-item", className)}>
			<PankoMark size={size} className="transition-[width,height] duration-200 ease-linear group-data-[collapsible=icon]:size-8! motion-reduce:transition-none" />
			<span className="grid text-navy transition-opacity duration-200 ease-linear group-data-[collapsible=icon]:max-h-8 group-data-[collapsible=icon]:overflow-hidden group-data-[collapsible=icon]:opacity-0">
				<span className="sr-only">Panko</span>
				<PankoWordmark className={{ sm: "h-7", md: "h-8", lg: "h-11" }[size]} />
			</span>
		</span>
	);
}

/** the favicon in the current accent colour (light) */
export function applyFavicon(accent: string) {
	const stops = LOGO_STOPS[accent] ?? LOGO_STOPS.apricot!;
	const { x, y, size: s } = LOGO_BOX;
	const g = LOGO_GRADIENT;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${s} ${s}"><defs>${LOGO_CRUMB}<linearGradient id="f" gradientUnits="userSpaceOnUse" x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}">${g.offsets.map((o, i) => `<stop offset="${o}" stop-color="${stops.light[i]}"/>`).join("")}</linearGradient></defs><rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${s * 0.225}" fill="url(#f)"/>${LOGO_ART}</svg>`;
	const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
	if (link) link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
