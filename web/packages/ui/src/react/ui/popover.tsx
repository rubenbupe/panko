import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";
import { ButtonSizeContext } from "./button";

/**
 * shadcn/ui's Popover (Radix: anchoring, collisions, focus) as a floating
 * white sheet (.pop .pop-panel). With a Command inside (a combobox) the panel
 * drops its padding by itself and the Command drops its own sheet; with a
 * Calendar inside (a date picker) the panel drops its padding, fits the
 * calendar's width and clips it to its corner by itself. No className needed
 * (an older className="p-0" / "w-auto overflow-hidden p-0" still works).
 */
function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
	return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}
function PopoverTrigger(props: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
	return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}
function PopoverAnchor(props: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
	return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

function PopoverContent({ className, align = "center", sideOffset = 6, ...props }: React.ComponentProps<typeof PopoverPrimitive.Content>) {
	return (
		<ButtonSizeContext.Provider value={undefined}>
			{/* its own surface: buttons take their default size again, whatever opened it (a Section's actions, a TableSelectionBar: sm) */}
			<PopoverPrimitive.Portal>
				<PopoverPrimitive.Content
					data-slot="popover-content"
					align={align}
					sideOffset={sideOffset}
					className={cn(
						// the width is a utility here, so a CSS rule can't undo it: a calendar (or
						// DateRangePicker's panel) sets the width itself; one deeper in the panel (in
						// Tabs, next to other fields) lets it grow from the panel's width to fit;
						// padding and clipping are in .pop-panel
						"pop pop-panel z-50 w-72 has-[>[data-slot=calendar]]:w-auto has-[>[data-slot=date-range-picker-panel]]:w-auto has-[*_[data-slot=calendar]]:w-auto has-[*_[data-slot=calendar]]:min-w-72 origin-(--radix-popover-content-transform-origin) outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
						className,
					)}
					{...props}
				/>
			</PopoverPrimitive.Portal>
		</ButtonSizeContext.Provider>
	);
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="popover-header" className={cn("flex flex-col gap-1 text-sm", className)} {...props} />;
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
	return <div data-slot="popover-title" className={cn("popover-title font-display text-base font-bold text-navy", className)} {...props} />;
}

function PopoverDescription({ className, ...props }: React.ComponentProps<"p">) {
	return <p data-slot="popover-description" className={cn("text-muted", className)} {...props} />;
}

export { Popover, PopoverAnchor, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger };
