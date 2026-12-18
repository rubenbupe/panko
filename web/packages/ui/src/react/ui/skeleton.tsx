import * as React from "react";
import { cn } from "../../lib/utils";

type SkeletonShape = "text" | "title" | "control" | "block" | "circle";
type SkeletonSize = "sm" | "md" | "lg";

/**
 * shadcn/ui's Skeleton: a warm grey placeholder with a hairline and a light
 * sweeping across it (.skeleton), not a pulse. Its `shape` and `size` give it
 * the height and corner of what will replace it, so a loading page keeps its
 * layout; only its width is set with utilities (`w-1/2`, `w-24`, `flex-1`).
 *
 * - `text` (default): one line of text, as tall as the line (sm 12px · md 14px
 *   body · lg 16px); `lines={3}` makes a paragraph whose last line is shorter.
 *   Table cells, labels, captions.
 * - `title`: a heading or a figure (sm a section title · md a page title or a
 *   KPI value · lg a big figure).
 * - `control`: a button, input or select of that size (sm 32px · md 40px ·
 *   lg 52px), with its corner.
 * - `block`: a chart or card area (sm 16rem · md 20rem · lg 24rem).
 * - `circle`: an avatar (sm 32px · md 36px, the Avatar · lg 48px).
 */
function Skeleton({
	shape = "text",
	size = "md",
	lines,
	className,
	...props
}: React.ComponentProps<"div"> & {
	/** what it stands in for: a line of text, a title or figure, a control, a chart or card area, an avatar */
	shape?: SkeletonShape;
	/** the size of that shape (see above); md matches the app defaults */
	size?: SkeletonSize;
	/** text only: a paragraph of this many lines, the last one shorter */
	lines?: number;
}) {
	if (shape === "text" && lines && lines > 1)
		return (
			<div data-slot="skeleton-lines" aria-hidden="true" className={cn("skeleton-lines", className)} {...props}>
				{Array.from({ length: lines }, (_, i) => (
					<div key={i} data-slot="skeleton" data-shape="text" data-size={size} className="skeleton" />
				))}
			</div>
		);
	return <div data-slot="skeleton" data-shape={shape} data-size={size} aria-hidden="true" className={cn("skeleton", className)} {...props} />;
}

export { Skeleton };
export type { SkeletonShape, SkeletonSize };
