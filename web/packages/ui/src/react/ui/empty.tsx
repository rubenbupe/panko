import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Empty state: a dashed, faintly sunken area (.empty) with its
 * icon on a raised white tile (.icon-tile, variant "icon"), the title in the
 * display face and the action below.
 */
function Empty({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="empty"
			className={cn("empty flex min-w-0 flex-1 flex-col items-center justify-center gap-section text-center text-balance", className)}
			{...props}
		/>
	);
}

function EmptyHeader({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="empty-header" className={cn("flex max-w-sm flex-col items-center gap-2 text-center", className)} {...props} />;
}

const emptyMediaVariants = cva("mb-2 flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0", {
	variants: {
		variant: {
			default: "bg-transparent",
			icon: "icon-tile size-12 [&_svg:not([class*='size-'])]:size-6",
		},
	},
	defaultVariants: { variant: "default" },
});

function EmptyMedia({ className, variant = "default", ...props }: React.ComponentProps<"div"> & VariantProps<typeof emptyMediaVariants>) {
	return <div data-slot="empty-icon" data-variant={variant} className={cn(emptyMediaVariants({ variant, className }))} {...props} />;
}

function EmptyTitle({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="empty-title" className={cn("empty-title font-display text-xl leading-tight font-extrabold text-navy", className)} {...props} />;
}

function EmptyDescription({ className, ...props }: React.ComponentProps<"p">) {
	return (
		<div
			data-slot="empty-description"
			className={cn(
				"text-sm/relaxed font-medium text-muted [&>a]:font-semibold [&>a]:text-accent-ink [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-accent-dark",
				className,
			)}
			{...props}
		/>
	);
}

function EmptyContent({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div data-slot="empty-content" className={cn("empty-content flex w-full max-w-sm min-w-0 flex-col items-center text-sm text-balance", className)} {...props} />
	);
}

export { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle };
