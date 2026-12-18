import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../lib/utils";
import { Separator } from "./separator";

/**
 * shadcn/ui's Item: a row of a list (media, title and description, actions).
 * default = flat (a link row, or a button row that opens something — `asChild`
 * with a `<button>` —, washes soft accent on hover), outline = a raised
 * white row with the relief's lip, rim and foot (the rim and foot go to the
 * accent on hover), muted = the warm grey well. The icon sits on
 * a small raised tile (.icon-tile), like the empty states.
 */
function ItemGroup({ className, ...props }: React.ComponentProps<"div">) {
	return <div role="list" data-slot="item-group" className={cn("group/item-group flex flex-col gap-2", className)} {...props} />;
}

function ItemSeparator({ className, ...props }: React.ComponentProps<typeof Separator>) {
	return <Separator data-slot="item-separator" orientation="horizontal" className={cn("my-0", className)} {...props} />;
}

const itemVariants = cva(
	"group/item flex flex-wrap items-center rounded-2xl text-sm transition-[background-color,box-shadow] duration-150 outline-none focus-visible:ring-4 focus-visible:ring-accent/20 [a]:hover:bg-accent-soft [button]:w-auto [button]:cursor-pointer [button]:text-left [button]:hover:bg-accent-soft",
	{
		variants: {
			variant: {
				default: "bg-transparent",
				outline:
					"bg-paper shadow-[var(--relief-surface),var(--relief-drop)] [a]:hover:bg-paper [button]:hover:bg-paper [a]:hover:shadow-[var(--relief-lip),inset_0_-2px_0_var(--relief-foot-hover),inset_0_0_0_1px_var(--relief-rim-hover),var(--relief-drop)] [button]:hover:shadow-[var(--relief-lip),inset_0_-2px_0_var(--relief-foot-hover),inset_0_0_0_1px_var(--relief-rim-hover),var(--relief-drop)]",
				muted: "well",
			},
			size: {
				default: "gap-4 p-4",
				sm: "gap-2.5 px-4 py-3",
			},
		},
		defaultVariants: { variant: "default", size: "default" },
	},
);

function Item({
	className,
	variant = "default",
	size = "default",
	asChild = false,
	...props
}: React.ComponentProps<"div"> & VariantProps<typeof itemVariants> & { asChild?: boolean }) {
	const Comp = asChild ? Slot.Root : "div";
	return <Comp data-slot="item" data-variant={variant} data-size={size} className={cn(itemVariants({ variant, size, className }))} {...props} />;
}

const itemMediaVariants = cva(
	"flex shrink-0 items-center justify-center gap-2 group-has-[[data-slot=item-description]]/item:translate-y-0.5 group-has-[[data-slot=item-description]]/item:self-start [&_svg]:pointer-events-none",
	{
		variants: {
			variant: {
				default: "bg-transparent",
				icon: "icon-tile size-9 rounded-[calc(0.7rem*var(--radius-scale))] [&_svg:not([class*='size-'])]:size-[1.125rem]",
				image: "size-10 overflow-hidden rounded-xl shadow-[0_0_0_1px_var(--color-line)] [&_img]:size-full [&_img]:object-cover",
				/** a recipe's photo in a list row: larger, 4:3 */
				thumb: "h-14 w-[4.75rem] overflow-hidden rounded-xl shadow-[0_0_0_1px_var(--color-line)] [&_img]:size-full [&_img]:object-cover",
			},
		},
		defaultVariants: { variant: "default" },
	},
);

function ItemMedia({ className, variant = "default", ...props }: React.ComponentProps<"div"> & VariantProps<typeof itemMediaVariants>) {
	return <div data-slot="item-media" data-variant={variant} className={cn(itemMediaVariants({ variant, className }))} {...props} />;
}

function ItemContent({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="item-content" className={cn("flex flex-1 flex-col gap-1 [&+[data-slot=item-content]]:flex-none", className)} {...props} />;
}

function ItemTitle({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="item-title" className={cn("flex w-fit items-center gap-2 text-sm leading-snug font-bold text-navy", className)} {...props} />;
}

function ItemDescription({ className, ...props }: React.ComponentProps<"p">) {
	return (
		<p
			data-slot="item-description"
			className={cn(
				"line-clamp-2 text-sm leading-normal font-medium text-balance text-muted",
				"[&>a]:text-accent-ink [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-accent-dark",
				className,
			)}
			{...props}
		/>
	);
}

function ItemActions({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="item-actions" className={cn("flex items-center gap-2", className)} {...props} />;
}

function ItemHeader({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="item-header" className={cn("flex basis-full items-center justify-between gap-2", className)} {...props} />;
}

function ItemFooter({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="item-footer" className={cn("flex basis-full items-center justify-between gap-2", className)} {...props} />;
}

export { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemGroup, ItemHeader, ItemMedia, ItemSeparator, ItemTitle };
