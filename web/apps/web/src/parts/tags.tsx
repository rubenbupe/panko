import { IconTagFilled } from "@tabler/icons-react";
import { cn } from "@panko/ui/react";
import type { TagColor } from "../core";

/** static class names (Tailwind scans them): the apps' tag palette, tokens --color-tag-* */
const FILL: Record<TagColor, string> = {
	red: "bg-tag-red",
	orange: "bg-tag-orange",
	yellow: "bg-tag-yellow",
	green: "bg-tag-green",
	teal: "bg-tag-teal",
	blue: "bg-tag-blue",
	indigo: "bg-tag-indigo",
	purple: "bg-tag-purple",
	pink: "bg-tag-pink",
	gray: "bg-tag-gray",
};
const INK: Record<TagColor, string> = {
	red: "text-tag-red!",
	orange: "text-tag-orange!",
	yellow: "text-tag-yellow!",
	green: "text-tag-green!",
	teal: "text-tag-teal!",
	blue: "text-tag-blue!",
	indigo: "text-tag-indigo!",
	purple: "text-tag-purple!",
	pink: "text-tag-pink!",
	gray: "text-tag-gray!",
};

/** a tag's marker everywhere it's shown: the filled tag shape in the tag's color (folders lead with the folder icon); important, so menus that tint their icons keep the tag's color */
export function TagIcon({ color, className }: { color: TagColor; className?: string }) {
	return <IconTagFilled aria-hidden="true" className={cn("size-4 shrink-0", INK[color] ?? INK.blue, className)} />;
}

/** a round swatch of a tag color, only for the color picker */
export function TagSwatch({ color, className }: { color: TagColor; className?: string }) {
	return <span aria-hidden="true" className={cn("inline-block size-2.5 shrink-0 rounded-full", FILL[color] ?? FILL.blue, className)} />;
}
