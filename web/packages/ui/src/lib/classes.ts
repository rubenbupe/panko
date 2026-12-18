/**
 * Class recipes shared by the React components and plain HTML, so both render
 * the same markup. Framework-free (class-variance-authority only).
 *
 * Sizes, the same scale for buttons, fields and segmented choices:
 *   sm ≈ 32px (tables, toolbars, filters) · md ≈ 40px (apps, the default)
 *   lg ≈ 52px (the largest size)
 */
import { cva, type VariantProps } from "class-variance-authority";

export const buttonVariants = cva(
	"btn [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
	{
		variants: {
			variant: {
				primary: "btn-primary",
				outline: "btn-outline",
				/** THE destructive action of a dialog (delete, cancel the service): the primary bevel in red */
				destructive: "btn-destructive",
				/** a secondary or in-page destructive action (a Delete beside Save, removing a row): the outline with a red label */
				"destructive-outline": "btn-destructive-outline",
				/** a tinted action on the accent's wash (Escalar, a filter chip's action): secondary, quieter than outline */
				soft: "btn-soft",
				/** text only, for low-emphasis actions next to a raised one */
				ghost: "bg-transparent text-navy shadow-none hover:bg-tint before:hidden",
				link: "bg-transparent px-0 text-accent-ink underline-offset-4 shadow-none hover:underline before:hidden",
			},
			size: {
				sm: "btn-sm",
				md: "btn-md",
				lg: "btn-lg",
				/** a tiny icon button inside a dense tile (a plan entry's «⋯») */
				"icon-xs": "btn-sm btn-icon btn-icon-xs",
				"icon-sm": "btn-sm btn-icon",
				icon: "btn-md btn-icon",
				"icon-lg": "btn-icon",
			},
			/** a circle (icon buttons) */
			round: { true: "btn-round", false: "" },
		},
		defaultVariants: { variant: "primary", size: "md", round: false },
	},
);
export type ButtonVariants = VariantProps<typeof buttonVariants>;

/** e.g. buttonClass({ variant: "outline", size: "lg" }, "w-full") */
export function buttonClass(v: ButtonVariants = {}, extra = ""): string {
	return [buttonVariants(v), extra].filter(Boolean).join(" ");
}

export type ControlSize = "sm" | "md" | "lg";

/** The sunken field at a size (input, textarea, select). */
export function fieldClass(size: ControlSize = "md", extra = ""): string {
	return ["field", size === "md" && "field-md", size === "sm" && "field-sm", extra].filter(Boolean).join(" ");
}

/** The segmented track at a size. */
export function segmentedClass(size: ControlSize = "md", extra = ""): string {
	return ["segmented", size === "md" && "segmented-md", size === "sm" && "segmented-sm", extra].filter(Boolean).join(" ");
}
