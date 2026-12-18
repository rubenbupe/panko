import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Card on our white card (.card: hairline rim, a soft long
 * shadow, superellipse corners). The title is in the display face, heavy and
 * tight; a header or footer with `border-b` / `border-t` gets a hairline.
 * The spacing inside comes from `size` (--space-card / --space-card-sm), never
 * from padding classes.
 */
function Card({
	className,
	size = "md",
	...props
}: React.ComponentProps<"div"> & {
	/** the spacing inside: md (--space-card, default) or sm (--space-card-sm, dense dashboards) */
	size?: "md" | "sm";
}) {
	return (
		<div
			data-slot="card"
			data-size={size}
			className={cn(
				"card flex flex-col gap-(--card-pad) py-(--card-pad)",
				size === "sm" ? "[--card-pad:var(--space-card-sm)]" : "[--card-pad:var(--space-card)]",
				className,
			)}
			{...props}
		/>
	);
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="card-header"
			className={cn(
				"@container/card-header grid auto-rows-min grid-rows-[auto_auto] items-start gap-1.5 px-(--card-pad) has-data-[slot=card-action]:grid-cols-[1fr_auto] [.border-b]:border-line-soft [.border-b]:pb-(--card-pad)",
				className,
			)}
			{...props}
		/>
	);
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="card-title" className={cn("card-title font-display text-lg leading-tight font-extrabold text-navy", className)} {...props} />;
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="card-description" className={cn("text-sm font-medium text-muted", className)} {...props} />;
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="card-action" className={cn("col-start-2 row-span-2 row-start-1 self-start justify-self-end", className)} {...props} />;
}

/**
 * The card's body. `flush` drops its side inset so what's inside (a Table)
 * runs edge to edge, just inside the card's rim: the table's outer columns
 * keep the card's inset as their padding, and as the card's first or last part
 * it also reaches the top or bottom edge, its corners concentric with the
 * card's; under a `CardHeader` with `border-b` (or over a `CardFooter` with
 * `border-t`) it meets that hairline instead of leaving the card's gap
 * (components.css).
 */
function CardContent({
	className,
	flush = false,
	...props
}: React.ComponentProps<"div"> & {
	/** edge to edge: no side inset, for a Table (or a list) whose rows reach the card's rim */
	flush?: boolean;
}) {
	return <div data-slot="card-content" data-flush={flush || undefined} className={cn(!flush && "px-(--card-pad)", className)} {...props} />;
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="card-footer" className={cn("flex items-center gap-2 px-(--card-pad) [.border-t]:border-line-soft [.border-t]:pt-(--card-pad)", className)} {...props} />;
}

export { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle };
