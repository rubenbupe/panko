"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { IconLayoutSidebar } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { useIsMobile } from "../../hooks/use-mobile";
import { badgeVariants } from "./badge";
import { Button } from "./button";
import { Input } from "./input";
import { Separator } from "./separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./sheet";
import { Skeleton } from "./skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

/**
 * shadcn/ui's Sidebar (collapsible offcanvas / icon / none; variants sidebar /
 * floating / inset; a Sheet on mobile; ⌘B / Ctrl+B; the open state in a
 * cookie) on the system's look: a light cool tint with a hairline edge, rows
 * that take a soft accent wash on hover, and the current page RAISED out of the
 * surface as a white row (like the picked option of a segmented choice) with
 * its icon in the accent. Floating = the sidebar is a white sheet; inset = the page
 * is the white sheet, set in the sidebar tint.
 *
 * Classes are written out in full (not composed at runtime) so Tailwind sees them.
 */

const SIDEBAR_COOKIE_NAME = "sidebar_state";
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;
const SIDEBAR_WIDTH = "16rem";
const SIDEBAR_WIDTH_MOBILE = "18rem";
const SIDEBAR_WIDTH_ICON = "3rem";
const SIDEBAR_KEYBOARD_SHORTCUT = "b";

type SidebarContextProps = {
	state: "expanded" | "collapsed";
	open: boolean;
	setOpen: (open: boolean) => void;
	openMobile: boolean;
	setOpenMobile: (open: boolean) => void;
	isMobile: boolean;
	toggleSidebar: () => void;
};

const SidebarContext = React.createContext<SidebarContextProps | null>(null);

function useSidebar() {
	const context = React.useContext(SidebarContext);
	if (!context) {
		throw new Error("useSidebar must be used within a SidebarProvider.");
	}
	return context;
}

function SidebarProvider({
	defaultOpen = true,
	open: openProp,
	onOpenChange: setOpenProp,
	className,
	style,
	children,
	...props
}: React.ComponentProps<"div"> & {
	defaultOpen?: boolean;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}) {
	const isMobile = useIsMobile();
	const [openMobile, setOpenMobile] = React.useState(false);

	// The internal state; openProp and setOpenProp control it from outside.
	const [_open, _setOpen] = React.useState(defaultOpen);
	const open = openProp ?? _open;
	const setOpen = React.useCallback(
		(value: boolean | ((value: boolean) => boolean)) => {
			const openState = typeof value === "function" ? value(open) : value;
			if (setOpenProp) {
				setOpenProp(openState);
			} else {
				_setOpen(openState);
			}
			// keeps the sidebar state between visits
			document.cookie = `${SIDEBAR_COOKIE_NAME}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
		},
		[setOpenProp, open],
	);

	const toggleSidebar = React.useCallback(() => {
		return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open);
	}, [isMobile, setOpen, setOpenMobile]);

	// ⌘B / Ctrl+B toggles the sidebar
	React.useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === SIDEBAR_KEYBOARD_SHORTCUT && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				toggleSidebar();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [toggleSidebar]);

	// data-state="expanded" | "collapsed", for styling
	const state = open ? "expanded" : "collapsed";

	const contextValue = React.useMemo<SidebarContextProps>(
		() => ({ state, open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar }),
		[state, open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar],
	);

	return (
		<SidebarContext.Provider value={contextValue}>
			<TooltipProvider delayDuration={0}>
				<div
					data-slot="sidebar-wrapper"
					style={
						{
							"--sidebar-width": SIDEBAR_WIDTH,
							"--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
							...style,
						} as React.CSSProperties
					}
					className={cn("group/sidebar-wrapper flex min-h-svh w-full bg-background has-data-[variant=inset]:bg-sidebar", className)}
					{...props}
				>
					{children}
				</div>
			</TooltipProvider>
		</SidebarContext.Provider>
	);
}

function Sidebar({
	side = "left",
	variant = "sidebar",
	collapsible = "offcanvas",
	className,
	children,
	...props
}: React.ComponentProps<"div"> & {
	side?: "left" | "right";
	variant?: "sidebar" | "floating" | "inset";
	collapsible?: "offcanvas" | "icon" | "none";
}) {
	const { isMobile, state, openMobile, setOpenMobile } = useSidebar();

	if (collapsible === "none") {
		return (
			<div
				data-slot="sidebar"
				className={cn("flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground", className)}
				{...props}
			>
				{children}
			</div>
		);
	}

	if (isMobile) {
		return (
			<Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
				<SheetContent
					data-sidebar="sidebar"
					data-slot="sidebar"
					data-mobile="true"
					// ds-check-ignore: the sidebar's own width on a phone, which no SheetContent size is (its tint: components.css)
					className="w-(--sidebar-width) text-sidebar-foreground [&>button]:hidden"
					style={{ "--sidebar-width": SIDEBAR_WIDTH_MOBILE } as React.CSSProperties}
					side={side}
				>
					<SheetHeader className="sr-only">
						<SheetTitle>Menu</SheetTitle>
						<SheetDescription>The app's side menu.</SheetDescription>
					</SheetHeader>
					<div className="flex h-full w-full flex-col">{children}</div>
				</SheetContent>
			</Sheet>
		);
	}

	return (
		<div
			className="group peer hidden text-sidebar-foreground md:block"
			data-state={state}
			data-collapsible={state === "collapsed" ? collapsible : ""}
			data-variant={variant}
			data-side={side}
			data-slot="sidebar"
		>
			{/* the gap the sidebar takes in the page on desktop */}
			<div
				data-slot="sidebar-gap"
				className={cn(
					"relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear",
					"group-data-[collapsible=offcanvas]:w-0",
					"group-data-[side=right]:rotate-180",
					variant === "floating" || variant === "inset"
						? "group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]"
						: "group-data-[collapsible=icon]:w-(--sidebar-width-icon)",
				)}
			/>
			<div
				data-slot="sidebar-container"
				className={cn(
					"fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear md:flex",
					side === "left"
						? "left-0 group-data-[collapsible=offcanvas]:-left-(--sidebar-width)"
						: "right-0 group-data-[collapsible=offcanvas]:-right-(--sidebar-width)",
					// floating and inset sit in from the edges; the plain one has a hairline edge
					variant === "floating" || variant === "inset"
						? "p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]"
						: "border-sidebar-border group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l",
					className,
				)}
				{...props}
			>
				<div
					data-sidebar="sidebar"
					data-slot="sidebar-inner"
					className={cn(
						"flex h-full w-full flex-col bg-sidebar",
						// floating: the white sheet with a hairline rim (its shadow: components.css)
						"group-data-[variant=floating]:rounded-(--sidebar-radius) group-data-[variant=floating]:bg-paper",
					)}
				>
					{children}
				</div>
			</div>
		</div>
	);
}

/** the toggle: a ghost icon button with the sidebar glyph */
function SidebarTrigger({
	className,
	onClick,
	variant = "ghost",
	size = "icon-sm",
	label = "Show or hide the menu",
	...props
}: React.ComponentProps<typeof Button> & {
	/** the screen-reader label (set it in the app's language); a passed aria-label wins */
	label?: string;
}) {
	const { toggleSidebar } = useSidebar();

	return (
		<Button
			data-sidebar="trigger"
			data-slot="sidebar-trigger"
			variant={variant}
			size={size}
			className={cn(variant === "ghost" && "text-muted hover:text-navy", className)}
			onClick={(event) => {
				onClick?.(event);
				toggleSidebar();
			}}
			{...props}
		>
			<IconLayoutSidebar className="size-4.5" />
			{!props["aria-label"] && <span className="sr-only">{label}</span>}
		</Button>
	);
}

/** the edge you can click to fold the sidebar: a hairline that shows on hover */
function SidebarRail({ className, ...props }: React.ComponentProps<"button">) {
	const { toggleSidebar } = useSidebar();

	return (
		<button
			data-sidebar="rail"
			data-slot="sidebar-rail"
			aria-label="Show or hide the menu"
			tabIndex={-1}
			onClick={toggleSidebar}
			title="Show or hide the menu"
			className={cn(
				"absolute inset-y-0 z-20 hidden w-4 -translate-x-1/2 transition-all ease-linear group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:rounded-full after:transition-colors hover:after:bg-line-strong sm:flex",
				"in-data-[side=left]:cursor-w-resize in-data-[side=right]:cursor-e-resize",
				"[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
				"group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full hover:group-data-[collapsible=offcanvas]:bg-sidebar",
				"[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
				"[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
				className,
			)}
			{...props}
		/>
	);
}

/**
 * the page next to the sidebar; with variant="inset" it is a white sheet set in
 * the sidebar tint, its corner concentric with the cards inside it: a card's
 * radius + the page padding (--space-page, what `Page` uses). Put a `Page` in it.
 * It never grows past the viewport: wide content (a Table) scrolls in its own container.
 */
function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
	return (
		<main
			data-slot="sidebar-inset"
			className={cn(
				// min-w-0: a flex item won't shrink below its content's width by default, so a wide
				// table (which scrolls inside its own container) would stretch the page past the
				// viewport instead of scrolling
				"relative flex w-full min-w-0 flex-1 flex-col bg-background [--app-page-bg:var(--color-background)] md:peer-data-[variant=inset]:[--app-page-bg:var(--color-paper)]",
				"md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
				// above the fixed sidebar, so its shadow is not cut along the sidebar edge. The rim is an
				// outer ring: an inset one is painted under the content, so a page header with a
				// background hides it and it only shows as a stray line along the rest of the page.
				// Clipped to its corner (overflow: clip keeps sticky headers working), so a header
				// with a background follows the curve instead of poking out square (its corner and
				// shadow: components.css)
				"md:peer-data-[variant=inset]:relative md:peer-data-[variant=inset]:z-[15] md:peer-data-[variant=inset]:overflow-clip md:peer-data-[variant=inset]:bg-paper",
				className,
			)}
			{...props}
		/>
	);
}

/**
 * a search box in the sidebar: the small sunken field. Folded to icons it folds
 * away by itself, like SidebarGroupLabel: it fades out while the rail narrows
 * and slides up under what is above it (its height and the header's gap), so
 * the rows below rise with the fold instead of jumping; then it is hidden (out
 * of the tab order). No `group-data-[collapsible=icon]` class to add.
 */
function SidebarInput({ className, size = "sm", ...props }: React.ComponentProps<typeof Input>) {
	return (
		<Input
			data-slot="sidebar-input"
			data-sidebar="input"
			size={size}
			className={cn(
				"w-full",
				// the field's own transitions (box-shadow, background-color: .field) plus the fold's, on the
				// sidebar's 200ms linear width transition; no sliding with prefers-reduced-motion
				"transition-[box-shadow,background-color,margin,opacity,visibility] duration-200 ease-[ease,ease,linear,linear,linear] motion-reduce:transition-[box-shadow,background-color,opacity,visibility]",
				// ds-check-ignore: the slide is the field's own height (2rem sm, 2.5rem md) plus the header's gap, as SidebarGroupLabel's -mt-8
				"group-data-[collapsible=icon]:invisible group-data-[collapsible=icon]:-mt-10 group-data-[collapsible=icon]:opacity-0 group-data-[collapsible=icon]:data-[size=md]:-mt-12",
				className,
			)}
			{...props}
		/>
	);
}

/** the top of the sidebar (logo, search); folded to icons it keeps only what fits the rail (the logo's mark) */
function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="sidebar-header"
			data-sidebar="header"
			className={cn("flex flex-col gap-2 p-2 group-data-[collapsible=icon]:overflow-hidden group-data-[collapsible=icon]:whitespace-nowrap", className)}
			{...props}
		/>
	);
}

/** the foot of the sidebar (the account row); folded to icons it clips what the rail no longer fits, like the header */
function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="sidebar-footer"
			data-sidebar="footer"
			className={cn("flex flex-col gap-2 p-2 group-data-[collapsible=icon]:overflow-hidden", className)}
			{...props}
		/>
	);
}

/** a hairline between blocks (.rule) */
function SidebarSeparator({ className, ...props }: React.ComponentProps<typeof Separator>) {
	return (
		<Separator
			data-slot="sidebar-separator"
			data-sidebar="separator"
			className={cn("mx-2 data-[orientation=horizontal]:w-auto", className)}
			{...props}
		/>
	);
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="sidebar-content"
			data-sidebar="content"
			className={cn("flex min-h-0 flex-1 flex-col gap-1 overflow-auto group-data-[collapsible=icon]:overflow-hidden", className)}
			{...props}
		/>
	);
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="sidebar-group" data-sidebar="group" className={cn("relative flex w-full min-w-0 flex-col p-2", className)} {...props} />;
}

/** a group's title: small, muted, semibold (as .menu-label) */
function SidebarGroupLabel({ className, asChild = false, ...props }: React.ComponentProps<"div"> & { asChild?: boolean }) {
	const Comp = asChild ? Slot.Root : "div";

	return (
		<Comp
			data-slot="sidebar-group-label"
			data-sidebar="group-label"
			className={cn(
				"flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-semibold text-muted outline-hidden transition-[margin,opacity] duration-200 ease-linear focus-visible:outline-2 focus-visible:outline-sidebar-ring [&>svg]:size-4 [&>svg]:shrink-0",
				// folded: fades out and slides up under the group's padding; no sliding with prefers-reduced-motion
				// ds-check-ignore: it slides up by its own height (h-8)
				"group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0 motion-reduce:transition-opacity",
				className,
			)}
			{...props}
		/>
	);
}

/**
 * the small icon action of a group or a row (e.g. «add»): a tiny raised key on
 * hover. Folded to icons it fades out with the rail (200ms linear, like the
 * group labels) and is then hidden: visibility flips at the end of the fade,
 * so it leaves the tab order then, and comes back at once on unfold
 */
const ACTION =
	"flex aspect-square w-5 items-center justify-center rounded-md p-0 text-muted outline-hidden transition-[color,background-color,box-shadow,opacity,visibility] duration-[150ms,150ms,150ms,200ms,200ms] ease-[ease,ease,ease,linear,linear] group-data-[collapsible=icon]:invisible group-data-[collapsible=icon]:opacity-0 hover:bg-(--relief-face) hover:text-navy hover:shadow-(--relief-raised-sm) focus-visible:outline-2 focus-visible:outline-sidebar-ring [&>svg]:size-4 [&>svg]:shrink-0";

function SidebarGroupAction({ className, asChild = false, ...props }: React.ComponentProps<"button"> & { asChild?: boolean }) {
	const Comp = asChild ? Slot.Root : "button";

	return (
		<Comp
			data-slot="sidebar-group-action"
			data-sidebar="group-action"
			className={cn(
				"absolute top-3.5 right-3",
				ACTION,
				// a bigger hit area on mobile
				"after:absolute after:-inset-2 md:after:hidden",
				className,
			)}
			{...props}
		/>
	);
}

function SidebarGroupContent({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="sidebar-group-content" data-sidebar="group-content" className={cn("w-full text-sm", className)} {...props} />;
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
	return <ul data-slot="sidebar-menu" data-sidebar="menu" className={cn("flex w-full min-w-0 flex-col gap-0.5", className)} {...props} />;
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
	return <li data-slot="sidebar-menu-item" data-sidebar="menu-item" className={cn("group/menu-item relative", className)} {...props} />;
}

const sidebarMenuButtonVariants = cva(
	[
		"peer/menu-button flex w-full items-center gap-2 overflow-hidden group-data-[collapsible=icon]:overflow-visible rounded-(--sidebar-item-radius) p-2 text-left text-sm font-medium text-body outline-hidden",
		// folding to icons, the row narrows with the rail (w-full: the sidebar's own 200ms linear width
		// transition, so no width transition of its own, which would compound with it) and all but its
		// icon (the label, a chevron, the account row's name) fades out like the group labels while the
		// rail clips it. They stay in the layout (no jump) and in the accessibility tree (opacity, not
		// display), so they are still the row's accessible name. The colours keep their quick hover; a
		// big row eases to the folded height and padding in step, not with prefers-reduced-motion
		"transition-[background-color,color,box-shadow,height,padding] duration-[150ms,150ms,150ms,200ms,200ms] ease-[ease,ease,ease,linear,linear] motion-reduce:transition-[background-color,color,box-shadow]",
		"[&>*]:transition-[color,opacity] [&>*]:duration-[150ms,200ms] [&>*]:ease-[ease,linear]",
		"group-data-[collapsible=icon]:[&>:not(:first-child)]:pointer-events-none group-data-[collapsible=icon]:[&>:not(:first-child)]:opacity-0",
		"group-has-data-[sidebar=menu-action]/menu-item:pr-8 group-data-[collapsible=icon]:h-8! group-data-[collapsible=icon]:min-w-8 group-data-[collapsible=icon]:p-2!",
		"[&>span:last-child]:truncate [&>:first-child:not(:last-child)]:shrink-0 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted",
		// hover / open: the soft accent wash, the icon takes the accent
		"hover:bg-sidebar-accent hover:text-navy hover:[&>svg]:text-accent-dark data-[state=open]:bg-sidebar-accent data-[state=open]:text-navy",
		// the current page: the accent key (the primary button's relief, small: lip, foot
		// and rim), its text and icon in the on-accent colour; hovering keeps it
		"data-[active=true]:bg-accent data-[active=true]:font-semibold data-[active=true]:text-on-accent data-[active=true]:[&>svg]:text-on-accent",
		"data-[active=true]:hover:bg-accent data-[active=true]:hover:text-on-accent data-[active=true]:hover:[&>svg]:text-on-accent",
		"data-[active=true]:shadow-(--relief-accent-sm)",
		"focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sidebar-ring",
		"disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
	].join(" "),
	{
		variants: {
			variant: {
				default: "",
				/** a raised white row even when idle (e.g. a workspace switcher) */
				outline:
					"bg-(--relief-face) text-navy shadow-(--relief-raised) hover:bg-(--relief-face-hover) hover:shadow-(--relief-raised-hover)",
			},
			size: {
				default: "h-8 text-sm",
				sm: "h-7 text-xs",
				lg: "h-12 text-sm",
			},
		},
		defaultVariants: { variant: "default", size: "default" },
	},
);

function SidebarMenuButton({
	asChild = false,
	isActive = false,
	variant = "default",
	size = "default",
	tooltip,
	className,
	...props
}: React.ComponentProps<"button"> & {
	asChild?: boolean;
	isActive?: boolean;
	tooltip?: string | React.ComponentProps<typeof TooltipContent>;
} & VariantProps<typeof sidebarMenuButtonVariants>) {
	const Comp = asChild ? Slot.Root : "button";
	const { isMobile, state } = useSidebar();

	const button = (
		<Comp
			data-slot="sidebar-menu-button"
			data-sidebar="menu-button"
			data-size={size}
			data-active={isActive}
			className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
			{...props}
		/>
	);

	if (!tooltip) {
		return button;
	}

	if (typeof tooltip === "string") {
		tooltip = { children: tooltip };
	}

	return (
		<Tooltip>
			<TooltipTrigger asChild>{button}</TooltipTrigger>
			<TooltipContent side="right" align="center" hidden={state !== "collapsed" || isMobile} {...tooltip} />
		</Tooltip>
	);
}

function SidebarMenuAction({
	className,
	asChild = false,
	showOnHover = false,
	...props
}: React.ComponentProps<"button"> & {
	asChild?: boolean;
	showOnHover?: boolean;
}) {
	const Comp = asChild ? Slot.Root : "button";

	return (
		<Comp
			data-slot="sidebar-menu-action"
			data-sidebar="menu-action"
			className={cn(
				"absolute top-1.5 right-1",
				ACTION,
				// a bigger hit area on mobile
				"after:absolute after:-inset-2 md:after:hidden",
				"peer-data-[size=sm]/menu-button:top-1",
				"peer-data-[size=default]/menu-button:top-1.5",
				"peer-data-[size=lg]/menu-button:top-3.5",
				showOnHover && "group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-[state=open]:opacity-100 md:opacity-0",
				className,
			)}
			{...props}
		/>
	);
}

/**
 * a count at the end of a row: the Badge recipe at a smaller size, soft by
 * default; another Badge variant (e.g. `destructive`) for a count that needs
 * attention (open errors, overdue items)
 */
function SidebarMenuBadge({
	className,
	variant = "soft",
	...props
}: React.ComponentProps<"div"> & {
	/** the Badge's look: soft for a plain count, destructive for one that needs attention */
	variant?: VariantProps<typeof badgeVariants>["variant"];
}) {
	return (
		<div
			data-slot="sidebar-menu-badge"
			data-sidebar="menu-badge"
			data-variant={variant}
			className={cn(
				badgeVariants({ variant }),
				"sidebar-menu-badge pointer-events-none absolute right-1.5 h-5 min-w-5 px-1.5 tabular-nums select-none",
				"peer-data-[size=sm]/menu-button:top-1",
				"peer-data-[size=default]/menu-button:top-1.5",
				"peer-data-[size=lg]/menu-button:top-3.5",
				// folded to icons: fades out with the rail like the row's label, then hidden
				"transition-[opacity,visibility] duration-200 ease-linear group-data-[collapsible=icon]:invisible group-data-[collapsible=icon]:opacity-0",
				className,
			)}
			{...props}
		/>
	);
}

function SidebarMenuSkeleton({
	className,
	showIcon = false,
	...props
}: React.ComponentProps<"div"> & {
	showIcon?: boolean;
}) {
	// a width between 50 and 90%
	const width = React.useMemo(() => `${Math.floor(Math.random() * 40) + 50}%`, []);

	return (
		<div
			data-slot="sidebar-menu-skeleton"
			data-sidebar="menu-skeleton"
			className={cn("flex h-8 items-center gap-2 rounded-md px-2", className)}
			{...props}
		>
			{showIcon && <Skeleton shape="text" size="lg" className="w-4" data-sidebar="menu-skeleton-icon" />}
			<Skeleton
				shape="text"
				className="max-w-(--skeleton-width) flex-1"
				data-sidebar="menu-skeleton-text"
				style={{ "--skeleton-width": width } as React.CSSProperties}
			/>
		</div>
	);
}

/**
 * nested rows hang from a hairline guide; the current one marks it in the accent.
 * Folded to icons they fade out with the rail and close up (their height eases
 * to nothing where the browser can animate to and from `auto`, else at once),
 * then are hidden (out of the tab order)
 */
function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
	return (
		<ul
			data-slot="sidebar-menu-sub"
			data-sidebar="menu-sub"
			className={cn(
				"sidebar-menu-sub flex min-w-0 translate-x-px flex-col gap-0.5 border-l border-sidebar-border py-0.5",
				"transition-[height,padding,opacity,visibility] duration-200 ease-linear [interpolate-size:allow-keywords] motion-reduce:transition-[opacity,visibility]",
				// clipped only vertically (while it closes up and opens again), so the accent tick on the guide line isn't
				"overflow-y-clip group-data-[collapsible=icon]:invisible group-data-[collapsible=icon]:h-0 group-data-[collapsible=icon]:py-0 group-data-[collapsible=icon]:opacity-0",
				className,
			)}
			{...props}
		/>
	);
}

function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<"li">) {
	return (
		<li
			data-slot="sidebar-menu-sub-item"
			data-sidebar="menu-sub-item"
			className={cn(
				"group/menu-sub-item relative",
				// the accent tick on the guide line, next to the current sub page
				"sidebar-menu-sub-tick before:absolute before:inset-y-1.5 before:w-0.5 before:rounded-full before:bg-accent before:opacity-0 before:transition-opacity has-data-[active=true]:before:opacity-100",
				className,
			)}
			{...props}
		/>
	);
}

function SidebarMenuSubButton({
	asChild = false,
	size = "md",
	isActive = false,
	className,
	...props
}: React.ComponentProps<"a"> & {
	asChild?: boolean;
	size?: "sm" | "md";
	isActive?: boolean;
}) {
	const Comp = asChild ? Slot.Root : "a";

	return (
		<Comp
			data-slot="sidebar-menu-sub-button"
			data-sidebar="menu-sub-button"
			data-size={size}
			data-active={isActive}
			className={cn(
				"sidebar-menu-sub-button flex h-7 min-w-0 -translate-x-px items-center gap-2 overflow-hidden px-2 font-medium text-body outline-hidden transition-colors",
				"hover:bg-sidebar-accent hover:text-navy focus-visible:outline-2 focus-visible:outline-sidebar-ring",
				"disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
				"[&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted",
				"data-[active=true]:font-semibold data-[active=true]:text-navy data-[active=true]:[&>svg]:text-accent-dark",
				size === "sm" && "text-xs",
				size === "md" && "text-sm",
				className,
			)}
			{...props}
		/>
	);
}

export {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupAction,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarInput,
	SidebarInset,
	SidebarMenu,
	SidebarMenuAction,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	SidebarMenuSub,
	SidebarMenuSubButton,
	SidebarMenuSubItem,
	SidebarProvider,
	SidebarRail,
	SidebarSeparator,
	SidebarTrigger,
	useSidebar,
};
