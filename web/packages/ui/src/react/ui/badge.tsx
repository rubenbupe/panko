import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Badge as a small capsule (.badge): secondary (the default) =
 * the warm grey, for most states and categories; primary = the raised accent
 * bead, soft = a pale accent tint — the accent, for the one badge that should
 * stand out among the rest (emphasis is relative: six accent badges are six
 * that nobody sees); outline = a raised white chip, success = a pale
 * green tint that stays green whatever the accent (a good state or a positive
 * figure), destructive = red, warning = the amber bead (a caution: needs a
 * look, not an error).
 * size: md (22px, default) or sm (18px, for dense tables).
 * `asChild` makes a link badge (it brightens on hover).
 */
const badgeVariants = cva(
	"badge transition-[filter,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [a&]:hover:brightness-[1.04]",
	{
		variants: {
			variant: {
				primary: "badge-primary",
				soft: "badge-soft",
				secondary: "badge-secondary",
				outline: "badge-outline",
				success: "badge-success",
				destructive: "badge-destructive",
				warning: "badge-warning",
			},
			size: {
				md: "",
				sm: "badge-sm",
			},
		},
		defaultVariants: { variant: "secondary", size: "md" },
	},
);

function Badge({
	className,
	variant = "secondary",
	size = "md",
	asChild = false,
	...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
	const Comp = asChild ? Slot.Root : "span";
	return <Comp data-slot="badge" data-variant={variant} data-size={size} className={cn(badgeVariants({ variant, size }), className)} {...props} />;
}

export { Badge, badgeVariants };
