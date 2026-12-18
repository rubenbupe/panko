import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { fieldClass, type ControlSize } from "../../lib/classes";
import { Button } from "./button";
import { Input } from "./input";
import { Textarea } from "./textarea";

/**
 * shadcn/ui's InputGroup: the group is the sunken field (.field) and the
 * input inside has no chrome of its own, so icons, text (« € ») and small
 * buttons sit inside the same well. The well takes the focus ring, the
 * invalid rim and the disabled fill from the control inside. `size` (sm · md ·
 * lg) sets the well and the input together.
 */
const InputGroupContext = React.createContext<{ size: ControlSize; round: boolean }>({ size: "md", round: false });

const FOCUS_RING =
	"has-[[data-slot=input-group-control]:focus]:shadow-(--relief-well-focus)";
const INVALID_RIM =
	"has-[[data-slot=input-group-control][aria-invalid=true]]:shadow-(--relief-well-invalid)";

/** `round`: a capsule, with its buttons as capsules inset evenly so the corners stay concentric */
function InputGroup({
	className,
	size = "md",
	round = false,
	...props
}: React.ComponentProps<"div"> & { size?: ControlSize; round?: boolean }) {
	return (
		<InputGroupContext.Provider value={{ size, round }}>
			<div
				data-slot="input-group"
				data-size={size}
				data-round={round || undefined}
				role="group"
				className={cn(
					fieldClass(size),
					"group/input-group relative flex min-w-0 items-center p-0 has-[>textarea]:h-auto",
					// alignment
					"has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
					"has-[>[data-align=inline-end]]:[&>input]:pr-1.5",
					"has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>[data-align=block-start]]:[&>input]:pb-group",
					"has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-end]]:[&>input]:pt-group",
					// states, taken from the control inside
					FOCUS_RING,
					INVALID_RIM,
					className,
				)}
				{...props}
			/>
		</InputGroupContext.Provider>
	);
}

const inputGroupAddonVariants = cva(
	"flex h-auto cursor-text items-center justify-center gap-2 text-sm font-semibold text-muted select-none group-has-[[data-slot=input-group-control]:disabled]/input-group:opacity-50 [&>svg:not([class*='size-'])]:size-4",
	{
		variants: {
			align: {
				"inline-start": "order-first pl-3 has-[>button]:pl-1 has-[>kbd]:pl-2",
				"inline-end": "order-last pr-3 has-[>button]:pr-1 has-[>kbd]:pr-2",
				"block-start": "order-first w-full justify-start px-3 pt-3 group-has-[>input]/input-group:pt-2.5",
				"block-end": "order-last w-full justify-start px-3 pb-3 group-has-[>input]/input-group:pb-2.5",
			},
		},
		defaultVariants: { align: "inline-start" },
	},
);

function InputGroupAddon({
	className,
	align = "inline-start",
	...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
	return (
		<div
			role="group"
			data-slot="input-group-addon"
			data-align={align}
			className={cn(inputGroupAddonVariants({ align }), className)}
			onClick={(e) => {
				if ((e.target as HTMLElement).closest("button")) return;
				e.currentTarget.parentElement?.querySelector<HTMLElement>("input, textarea")?.focus();
			}}
			{...props}
		/>
	);
}

/** shadcn's sizes, on our buttons (xs ≈ 24px, sm ≈ 32px) */
const inputGroupButtonVariants = cva("shrink-0", {
	variants: {
		size: {
			xs: "h-6 gap-1 rounded-md px-2 text-xs [&>svg:not([class*='size-'])]:size-3.5",
			sm: "",
			"icon-xs": "size-6 rounded-md [&>svg:not([class*='size-'])]:size-3.5",
			"icon-sm": "",
		},
	},
	defaultVariants: { size: "xs" },
});
const BUTTON_SIZE = { xs: "sm", sm: "sm", "icon-xs": "icon-sm", "icon-sm": "icon-sm" } as const;

function InputGroupButton({
	className,
	type = "button",
	variant = "ghost",
	size = "xs",
	...props
}: Omit<React.ComponentProps<typeof Button>, "size"> & VariantProps<typeof inputGroupButtonVariants>) {
	const s = size ?? "xs";
	const { round } = React.useContext(InputGroupContext);
	return (
		<Button
			round={round}
			type={type}
			data-size={s}
			variant={variant}
			size={BUTTON_SIZE[s]}
			className={cn(inputGroupButtonVariants({ size: s }), className)}
			{...props}
		/>
	);
}

function InputGroupText({ className, ...props }: React.ComponentProps<"span">) {
	return (
		<span
			className={cn(
				"flex items-center gap-2 text-sm font-semibold text-muted [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
				className,
			)}
			{...props}
		/>
	);
}

/** the field inside the group: no well, no rim, no ring of its own */
const BARE = "min-w-0 flex-1 rounded-none bg-transparent shadow-none disabled:bg-transparent";

function InputGroupInput({ className, ...props }: Omit<React.ComponentProps<"input">, "size">) {
	const { size } = React.useContext(InputGroupContext);
	return <Input data-slot="input-group-control" size={size} className={cn(BARE, className)} {...props} />;
}

function InputGroupTextarea({ className, ...props }: React.ComponentProps<"textarea">) {
	const { size } = React.useContext(InputGroupContext);
	return <Textarea data-slot="input-group-control" size={size} className={cn(BARE, "resize-none", className)} {...props} />;
}

export { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupInput, InputGroupTextarea };
