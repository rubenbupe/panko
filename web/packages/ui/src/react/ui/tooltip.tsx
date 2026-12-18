import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Tooltip (Radix: hover, keyboard focus, collision handling)
 * dressed as an outline button (.tooltip). Wrap the app in
 * <TooltipProvider>; it waits 350 ms before showing, like a native tooltip.
 * Short labels stay on one line; longer text (a sentence of help) wraps
 * inside the bubble at 18rem or the room Radix has, so no max-w or
 * whitespace-normal is needed on the content.
 * It labels its trigger only: it closes once the pointer leaves the trigger,
 * even onto the bubble, which never catches the pointer (what is under it
 * stays clickable).
 */
function TooltipProvider({ delayDuration = 350, disableHoverableContent = true, ...props }: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
	return <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} disableHoverableContent={disableHoverableContent} {...props} />;
}
function Tooltip(props: React.ComponentProps<typeof TooltipPrimitive.Root>) {
	return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}
function TooltipTrigger(props: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
	return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({ className, sideOffset = 8, arrowPadding = 10, children, ...props }: React.ComponentProps<typeof TooltipPrimitive.Content>) {
	return (
		<TooltipPrimitive.Portal>
			<TooltipPrimitive.Content
				data-slot="tooltip-content"
				sideOffset={sideOffset}
				arrowPadding={arrowPadding}
				className={cn(
					"tooltip origin-(--radix-tooltip-content-transform-origin) animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
					className,
				)}
				{...props}
			>
				{children}
				<TooltipPrimitive.Arrow asChild width={12} height={6}>
					<svg className="tooltip-caret" viewBox="0 0 12 6" aria-hidden="true">
						<path className="caret-fill" d="M0 0 L6 6 L12 0 Z" />
						<path className="caret-rim" d="M0.5 0.5 L6 6 L11.5 0.5" />
					</svg>
				</TooltipPrimitive.Arrow>
			</TooltipPrimitive.Content>
		</TooltipPrimitive.Portal>
	);
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
