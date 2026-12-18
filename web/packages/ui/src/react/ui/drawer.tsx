import * as React from "react";
import { Drawer as DrawerPrimitive } from "vaul";
import { cn } from "../../lib/utils";
import { useScrollFade } from "./scroll-fade";
import { ButtonSizeContext } from "./button";

/**
 * shadcn/ui's Drawer (vaul: drag to dismiss, snap points) as the raised white
 * sheet of the Dialog (.dialog over .overlay), squared where it meets the
 * screen edge. The bottom drawer shows a small sunken grab handle.
 */
function Drawer(props: React.ComponentProps<typeof DrawerPrimitive.Root>) {
	return <DrawerPrimitive.Root data-slot="drawer" {...props} />;
}
function DrawerTrigger(props: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
	return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}
function DrawerPortal(props: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
	return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}
function DrawerClose(props: React.ComponentProps<typeof DrawerPrimitive.Close>) {
	return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({ className, ...props }: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
	return (
		<DrawerPrimitive.Overlay
			data-slot="drawer-overlay"
			className={cn(
				"overlay data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
				className,
			)}
			{...props}
		/>
	);
}

function DrawerContent({ className, children, ...props }: React.ComponentProps<typeof DrawerPrimitive.Content>) {
	return (
		<ButtonSizeContext.Provider value={undefined}>
			{/* its own surface: buttons take their default size again, whatever opened it (a Section's actions, a TableSelectionBar: sm) */}
			<DrawerPortal>
				<DrawerOverlay />
				<DrawerPrimitive.Content
					data-slot="drawer-content"
					className={cn(
						"group/drawer-content dialog fixed z-50 flex h-auto flex-col outline-none",
						"data-[vaul-drawer-direction=top]:inset-x-0 data-[vaul-drawer-direction=top]:top-0 data-[vaul-drawer-direction=top]:max-h-[80vh] data-[vaul-drawer-direction=top]:rounded-t-none",
						"data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-0 data-[vaul-drawer-direction=bottom]:max-h-[80vh] data-[vaul-drawer-direction=bottom]:rounded-b-none",
						"data-[vaul-drawer-direction=right]:inset-y-0 data-[vaul-drawer-direction=right]:right-0 data-[vaul-drawer-direction=right]:w-3/4 data-[vaul-drawer-direction=right]:rounded-r-none data-[vaul-drawer-direction=right]:sm:max-w-sm",
						"data-[vaul-drawer-direction=left]:inset-y-0 data-[vaul-drawer-direction=left]:left-0 data-[vaul-drawer-direction=left]:w-3/4 data-[vaul-drawer-direction=left]:rounded-l-none data-[vaul-drawer-direction=left]:sm:max-w-sm",
						className,
					)}
					{...props}
				>
					{/* the grab handle: a short sunken slot */}
					<div
						aria-hidden="true"
						className="drawer-handle mx-auto hidden h-1.5 w-12 shrink-0 rounded-full bg-tint group-data-[vaul-drawer-direction=bottom]/drawer-content:block"
					/>
					{children}
				</DrawerPrimitive.Content>
			</DrawerPortal>
		</ButtonSizeContext.Provider>
	);
}

/** the drawer's scrolling content: fades out under the top and bottom edges instead of being cut */
function DrawerBody({ className, ref, ...props }: React.ComponentProps<"div">) {
	const fadeRef = useScrollFade<HTMLDivElement>(ref);
	return <div ref={fadeRef} data-slot="drawer-body" className={cn("scroll-fade flex-1", className)} {...props} />;
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="drawer-header"
			className={cn(
				"flex flex-col gap-1 p-(--dialog-pad) pb-2 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-center group-data-[vaul-drawer-direction=top]/drawer-content:text-center md:gap-1.5 md:text-left",
				className,
			)}
			{...props}
		/>
	);
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="drawer-footer" className={cn("mt-auto flex flex-col gap-2 p-(--dialog-pad) pt-2", className)} {...props} />;
}

function DrawerTitle({ className, ...props }: React.ComponentProps<typeof DrawerPrimitive.Title>) {
	return <DrawerPrimitive.Title data-slot="drawer-title" className={cn("dialog-title", className)} {...props} />;
}

function DrawerDescription({ className, ...props }: React.ComponentProps<typeof DrawerPrimitive.Description>) {
	return <DrawerPrimitive.Description data-slot="drawer-description" className={cn("dialog-description", className)} {...props} />;
}

export {
	DrawerBody,
	Drawer,
	DrawerClose,
	DrawerContent,
	DrawerDescription,
	DrawerFooter,
	DrawerHeader,
	DrawerOverlay,
	DrawerPortal,
	DrawerTitle,
	DrawerTrigger,
};
