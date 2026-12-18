import * as React from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { IconX } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { useScrollFade } from "./scroll-fade";
import { Button, ButtonSizeContext } from "./button";

/**
 * shadcn/ui's Dialog (Radix: focus trap, Esc, scroll lock) as the system's
 * raised white sheet (.dialog) over the ink dim with a light blur (.overlay).
 * The title is in the display face; the close (×) is a small round raised
 * button in the corner.
 *
 * Content that may outgrow the screen (a long form, a preview) goes in a
 * DialogBody between DialogHeader and DialogFooter: the dialog then stops at
 * the screen's height (less the same 1rem inset it keeps at the sides), the
 * body scrolls with header and footer fixed, and it fades out at an edge only
 * when there is more to scroll that way. Without a DialogBody the dialog grows
 * with its content as before. A side column that stays in view while the body
 * scrolls (a Stepper): DialogLayout with a DialogAside and the DialogBody.
 *
 * A dialog is 32rem wide by default (`size="md"`: a short form, a decision).
 * One that needs more or less room takes another size instead of a className,
 * on the same scale as SheetContent: `sm` 24rem (a single field, a rename),
 * `lg` 48rem (two things side by side, a form two fields across with room to
 * spare), `xl` 64rem (a document preview, a wide table). Whatever the size it
 * keeps a 1rem inset from the screen's sides, so on a phone every size is the
 * screen's width less that inset.
 */
function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
	return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}
function DialogTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
	return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}
function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
	return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}
function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
	return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
	return (
		<DialogPrimitive.Overlay
			data-slot="dialog-overlay"
			className={cn(
				"overlay data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
				className,
			)}
			{...props}
		/>
	);
}

// the dialog's width from the sm breakpoint up (below it, the screen's width less
// the 1rem inset); lg and xl are held to that inset too, as the screens between
// sm and their width are narrower than they are
const DIALOG_WIDTH = {
	sm: "sm:max-w-sm", // 24rem
	md: "sm:max-w-lg", // 32rem
	lg: "sm:max-w-[min(48rem,calc(100%-2rem))]",
	xl: "sm:max-w-[min(64rem,calc(100%-2rem))]",
} as const;

function DialogContent({
	className,
	children,
	size = "md",
	showCloseButton = true,
	closeLabel = "Close",
	...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
	/** the dialog's width: sm 24rem, md 32rem (default), lg 48rem (side by side), xl 64rem (a preview, a wide table); on a phone, the screen's width less a 1rem inset */
	size?: "sm" | "md" | "lg" | "xl";
	showCloseButton?: boolean;
	/** the close button's screen-reader label (set it in the app's language) */
	closeLabel?: string;
}) {
	return (
		<ButtonSizeContext.Provider value={undefined}>
			{/* its own surface: buttons take their default size again, whatever opened it (a Section's actions, a TableSelectionBar: sm) */}
			<DialogPortal>
				<DialogOverlay />
				<DialogPrimitive.Content
					data-slot="dialog-content"
					data-size={size}
					className={cn(
						"dialog fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-(--dialog-gap) p-(--dialog-pad) outline-none duration-250 ease-(--ease-spring) data-[state=closed]:duration-150 data-[state=closed]:ease-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
						DIALOG_WIDTH[size],
						// holding a DialogBody (straight in it, or in the <form> around header, body
						// and footer): a column held to the screen's height, the body takes what is
						// left and scrolls
						"has-[>[data-slot=dialog-body]]:flex has-[>[data-slot=dialog-body]]:max-h-[calc(100dvh-2rem)] has-[>[data-slot=dialog-body]]:flex-col",
						"has-[>form>[data-slot=dialog-body]]:flex has-[>form>[data-slot=dialog-body]]:max-h-[calc(100dvh-2rem)] has-[>form>[data-slot=dialog-body]]:flex-col",
						// holding a DialogLayout (an aside beside the body): the same column
						"has-[>[data-slot=dialog-layout]]:flex has-[>[data-slot=dialog-layout]]:max-h-[calc(100dvh-2rem)] has-[>[data-slot=dialog-layout]]:flex-col",
						"has-[>form>[data-slot=dialog-layout]]:flex has-[>form>[data-slot=dialog-layout]]:max-h-[calc(100dvh-2rem)] has-[>form>[data-slot=dialog-layout]]:flex-col",
						className,
					)}
					{...props}
				>
					{children}
					{showCloseButton && (
						<DialogPrimitive.Close data-slot="dialog-close" asChild>
							<Button variant="outline" size="icon-sm" round className="absolute top-4 right-4">
								<IconX stroke={2.5} />
								<span className="sr-only">{closeLabel}</span>
							</Button>
						</DialogPrimitive.Close>
					)}
				</DialogPrimitive.Content>
			</DialogPortal>
		</ButtonSizeContext.Provider>
	);
}

/**
 * a dialog with no sheet of its own: the overlay, the focus trap, Esc and the
 * scroll lock of a Dialog, but its content lays out its own surfaces (a
 * command palette's floating search capsule over a separate results card).
 * It is placed and sized by the class it is given; give it a DialogTitle
 * (sr-only when there is no visible one).
 */
function DialogBareContent({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Content>) {
	return (
		<ButtonSizeContext.Provider value={undefined}>
			<DialogPortal>
				<DialogOverlay />
				<DialogPrimitive.Content data-slot="dialog-bare-content" className={cn("fixed z-50 outline-none", className)} {...props} />
			</DialogPortal>
		</ButtonSizeContext.Provider>
	);
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="dialog-header" className={cn("flex flex-col gap-1.5 pr-(--dialog-close-room) text-left", className)} {...props} />;
}

/**
 * the dialog's scrolling content, between DialogHeader and DialogFooter: fades
 * out under the top and bottom edges only when there is more to scroll that
 * way. It reaches the dialog's sides (its scrollbar sits at the rim) and its
 * fade sits in the gaps by the header and footer, so the content keeps the
 * place it has without a body.
 */
function DialogBody({ className, ref, ...props }: React.ComponentProps<"div">) {
	const fadeRef = useScrollFade<HTMLDivElement>(ref);
	return <div ref={fadeRef} data-slot="dialog-body" className={cn("dialog-body scroll-fade", className)} {...props} />;
}

/**
 * a dialog in two parts: a DialogAside (a Stepper, a summary) and the
 * DialogBody, between DialogHeader and DialogFooter. From md up the aside is
 * a 15rem column on the left with a hairline at its side; on a phone it goes
 * above the body with a hairline under it. Only the body scrolls, so the
 * aside stays in view. Give the dialog room for both: `size="lg"` or `xl`.
 *
 *   <DialogContent size="lg">
 *     <DialogHeader>…</DialogHeader>
 *     <DialogLayout>
 *       <DialogAside><Stepper variant="responsive" steps={steps} /></DialogAside>
 *       <DialogBody>…the step's form</DialogBody>
 *     </DialogLayout>
 *     <DialogFooter>…</DialogFooter>
 *   </DialogContent>
 */
function DialogLayout({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="dialog-layout" className={cn("dialog-layout", className)} {...props} />;
}

/** the side column of a DialogLayout: stays in view while the DialogBody beside it scrolls; above it on a phone */
function DialogAside({ className, ...props }: React.ComponentProps<"aside">) {
	return <aside data-slot="dialog-aside" className={cn("dialog-aside", className)} {...props} />;
}

function DialogFooter({
	className,
	showCloseButton = false,
	children,
	...props
}: React.ComponentProps<"div"> & {
	showCloseButton?: boolean;
}) {
	return (
		<div data-slot="dialog-footer" className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props}>
			{children}
			{showCloseButton && (
				<DialogPrimitive.Close asChild>
					<Button variant="outline">Close</Button>
				</DialogPrimitive.Close>
			)}
		</div>
	);
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
	return <DialogPrimitive.Title data-slot="dialog-title" className={cn("dialog-title", className)} {...props} />;
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
	return <DialogPrimitive.Description data-slot="dialog-description" className={cn("dialog-description", className)} {...props} />;
}

export {
	Dialog,
	DialogAside,
	DialogBareContent,
	DialogBody,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogLayout,
	DialogOverlay,
	DialogPortal,
	DialogTitle,
	DialogTrigger,
};
