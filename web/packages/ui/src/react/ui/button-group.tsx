import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../lib/utils";
import { Separator } from "./separator";

/**
 * shadcn/ui's ButtonGroup: raised buttons joined into one bar. The inner
 * corners are squared and each button overlaps the previous one by the rim's
 * width, so neighbours share a single hairline instead of drawing two (each
 * overlapped member is cut 1px short on that side in components.css, so a
 * translucent disabled neighbour shows no second line). Fields and selects can
 * join too; ButtonGroupText is a sunken label in the bar.
 */
const buttonGroupVariants = cva(
	"flex w-fit items-stretch has-[>[data-slot=button-group]]:gap-2 [&>*]:focus-visible:relative [&>*]:focus-visible:z-10 [&>*:hover]:relative [&>*:hover]:z-[1] has-[select[aria-hidden=true]:last-child]:[&>[data-slot=select-trigger]:last-of-type]:rounded-r-[calc(0.625rem*var(--radius-scale))] [&>[data-slot=select-trigger]:not([class*='w-'])]:w-fit [&>input]:flex-1",
	{
		variants: {
			orientation: {
				horizontal:
					"[&>*:not(:first-child)]:rounded-l-none [&>*:not(:last-child)]:rounded-r-none [&>*:not(:first-child):not([data-slot=button-group])]:-ml-px",
				vertical:
					"flex-col [&>*:not(:first-child)]:rounded-t-none [&>*:not(:last-child)]:rounded-b-none [&>*:not(:first-child):not([data-slot=button-group])]:-mt-px",
			},
		},
		defaultVariants: { orientation: "horizontal" },
	},
);

function ButtonGroup({ className, orientation, ...props }: React.ComponentProps<"div"> & VariantProps<typeof buttonGroupVariants>) {
	return (
		<div
			role="group"
			data-slot="button-group"
			data-orientation={orientation}
			className={cn(buttonGroupVariants({ orientation }), className)}
			{...props}
		/>
	);
}

function ButtonGroupText({ className, asChild = false, ...props }: React.ComponentProps<"div"> & { asChild?: boolean }) {
	const Comp = asChild ? Slot.Root : "div";
	return (
		<Comp
			className={cn(
				"button-group-text flex items-center gap-2 rounded-xl bg-tint text-sm font-semibold text-navy [&_svg]:pointer-events-none [&_svg]:text-muted [&_svg:not([class*='size-'])]:size-4",
				className,
			)}
			{...props}
		/>
	);
}

function ButtonGroupSeparator({ className, orientation = "vertical", ...props }: React.ComponentProps<typeof Separator>) {
	return (
		<Separator
			data-slot="button-group-separator"
			orientation={orientation}
			// Separator's own vertical h-full would make it 0px tall in this auto-height
			// row (self-stretch can't apply over a set height): back to auto, so it
			// stretches between the buttons. ds-check-ignore: a utility only beats a utility
			className={cn("relative z-[2] m-0! self-stretch data-[orientation=vertical]:h-auto", className)}
			{...props}
		/>
	);
}

export { ButtonGroup, ButtonGroupSeparator, ButtonGroupText, buttonGroupVariants };
