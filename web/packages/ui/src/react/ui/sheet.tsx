import * as React from "react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { IconX } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { useScrollFade } from "./scroll-fade";
import { Button, ButtonSizeContext } from "./button";

/**
 * shadcn/ui's Sheet (a Radix Dialog that slides in from a side) as the raised
 * white sheet of the Dialog (.dialog over .overlay), floating: set in from the
 * screen edges with every corner rounded. Its scrolling content (SheetBody)
 * fades out at an edge only when there is more to scroll that way. Close (×) =
 * a small round raised button.
 *
 * A left/right sheet is 24rem wide by default (`size="sm"`: filters, a short
 * form). Details that need room take a wider size instead of a className:
 * `md` 32rem (facts and a few-column table), `lg` 48rem (a workday timeline,
 * a call transcript), `xl` 64rem (wide tables). On any screen from the `sm`
 * breakpoint up it never goes past 75% of the screen, so the page behind stays
 * in sight. On a phone (below `sm`) `sm` keeps that 75% — filters, with the
 * results still showing beside them — while `md`, `lg` and `xl` take the whole
 * width but the floating inset: a details panel or a form two fields across
 * has no room to spare at 75% of a phone. Top/bottom sheets span the width and
 * ignore it.
 */
function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
	return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}
function SheetTrigger(props: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
	return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}
function SheetClose(props: React.ComponentProps<typeof SheetPrimitive.Close>) {
	return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}
function SheetPortal(props: React.ComponentProps<typeof SheetPrimitive.Portal>) {
	return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
	return (
		<SheetPrimitive.Overlay
			data-slot="sheet-overlay"
			className={cn(
				"overlay data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
				className,
			)}
			{...props}
		/>
	);
}

// a left/right sheet's width: from the sm breakpoint up, 75% of the screen up
// to the size's width, so a wide size shrinks on a laptop instead of covering
// it; on a phone, 75% for sm (filters) and the full width less the floating
// inset for the wider ones (details, forms)
const THREE_QUARTERS = "w-[calc(75%-0.5rem)]";
const PHONE_FULL = "w-[calc(100%-1rem)] sm:w-[calc(75%-0.5rem)]";
const SHEET_WIDTH = {
	sm: `${THREE_QUARTERS} sm:max-w-sm`, // 24rem
	md: `${PHONE_FULL} sm:max-w-lg`, // 32rem
	lg: `${PHONE_FULL} sm:max-w-3xl`, // 48rem
	xl: `${PHONE_FULL} sm:max-w-5xl`, // 64rem
} as const;

function SheetContent({
	className,
	children,
	side = "right",
	size = "sm",
	showCloseButton = true,
	closeLabel = "Close",
	...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
	side?: "top" | "right" | "bottom" | "left";
	/** a left/right sheet's width: sm 24rem (filters), md 32rem, lg 48rem, xl 64rem (wide details); on a phone sm is 75% of the screen and md–xl the full width; top/bottom ignore it */
	size?: "sm" | "md" | "lg" | "xl";
	showCloseButton?: boolean;
	/** the close button's screen-reader label (set it in the app's language) */
	closeLabel?: string;
}) {
	return (
		<ButtonSizeContext.Provider value={undefined}>
			{/* its own surface: buttons take their default size again, whatever opened it (a Section's actions, a TableSelectionBar: sm) */}
			<SheetPortal>
				<SheetOverlay />
				<SheetPrimitive.Content
					data-slot="sheet-content"
					data-side={side}
					data-size={size}
					className={cn(
						"dialog fixed z-50 flex flex-col gap-(--dialog-gap) outline-none transition data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=closed]:ease-in data-[state=open]:animate-in data-[state=open]:duration-350 data-[state=open]:ease-(--ease-spring)",
						// a floating sheet: set in from the screen edges, every corner rounded,
						// sliding from just past the edge (animate-in/out read these offsets) so no
						// sliver shows while it moves
						side === "right" &&
							"inset-y-2 right-2 [--tw-enter-translate-x:calc(100%+0.5rem)] [--tw-exit-translate-x:calc(100%+0.5rem)]",
						side === "left" &&
							"inset-y-2 left-2 [--tw-enter-translate-x:calc(-100%-0.5rem)] [--tw-exit-translate-x:calc(-100%-0.5rem)]",
						(side === "right" || side === "left") && SHEET_WIDTH[size],
						side === "top" &&
							"inset-x-2 top-2 max-h-[calc(100%-1rem)] [--tw-enter-translate-y:calc(-100%-0.5rem)] [--tw-exit-translate-y:calc(-100%-0.5rem)]",
						side === "bottom" &&
							"inset-x-2 bottom-2 max-h-[calc(100%-1rem)] [--tw-enter-translate-y:calc(100%+0.5rem)] [--tw-exit-translate-y:calc(100%+0.5rem)]",
						className,
					)}
					{...props}
				>
					{children}
					{showCloseButton && (
						<SheetPrimitive.Close data-slot="sheet-close" asChild>
							<Button variant="outline" size="icon-sm" round className="absolute top-4 right-4">
								<IconX stroke={2.5} />
								<span className="sr-only">{closeLabel}</span>
							</Button>
						</SheetPrimitive.Close>
					)}
				</SheetPrimitive.Content>
			</SheetPortal>
		</ButtonSizeContext.Provider>
	);
}

/** the sheet's scrolling content: fades out under the top and bottom edges instead of being cut */
function SheetBody({ className, ref, ...props }: React.ComponentProps<"div">) {
	const fadeRef = useScrollFade<HTMLDivElement>(ref);
	return <div ref={fadeRef} data-slot="sheet-body" className={cn("scroll-fade flex-1 px-(--dialog-pad)", className)} {...props} />;
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="sheet-header" className={cn("flex flex-col gap-1.5 p-(--dialog-pad) pr-(--sheet-close-room) pb-0", className)} {...props} />;
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="sheet-footer" className={cn("mt-auto flex flex-col gap-2 p-(--dialog-pad) pt-0", className)} {...props} />;
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
	return <SheetPrimitive.Title data-slot="sheet-title" className={cn("dialog-title", className)} {...props} />;
}

function SheetDescription({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Description>) {
	return <SheetPrimitive.Description data-slot="sheet-description" className={cn("dialog-description", className)} {...props} />;
}

export {
	SheetBody,
	Sheet,
	SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger };
