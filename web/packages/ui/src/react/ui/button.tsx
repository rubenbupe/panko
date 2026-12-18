import * as React from "react";
import type { VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../lib/utils";
import { buttonVariants } from "../../lib/classes";

/**
 * shadcn/ui's Button on the system's raised, bevelled buttons (components.css:
 * .btn, .btn-primary, .btn-outline, .btn-destructive, .btn-destructive-outline,
 *; recipe in lib/classes.ts).
 * Destructive actions: `destructive` for THE destructive action of a dialog,
 * `destructive-outline` for a secondary or in-page one. `asChild` renders a
 * link with the same look.
 */
/**
 * the size a Button takes when it sets none, where a part of a page decides it
 * (a Section's title row: sm, so its actions never move the title)
 */
const ButtonSizeContext = React.createContext<VariantProps<typeof buttonVariants>["size"] | undefined>(undefined);

function Button({
	className,
	variant = "primary",
	size: sizeProp,
	round = false,
	asChild = false,
	loading = false,
	children,
	...props
}: React.ComponentProps<"button"> &
	VariantProps<typeof buttonVariants> & {
		asChild?: boolean;
		/** shows the spinner in place of the label (the size stays) */
		loading?: boolean;
	}) {
	const size = sizeProp ?? React.useContext(ButtonSizeContext) ?? "md";
	const Comp = asChild ? Slot.Root : "button";
	return (
		<Comp
			data-slot="button"
			data-variant={variant}
			data-size={size}
			aria-busy={loading || undefined}
			className={cn(buttonVariants({ variant, size, round }), loading && "is-loading", className)}
			{...props}
		>
			{children}
		</Comp>
	);
}

export { Button, ButtonSizeContext, buttonVariants };
