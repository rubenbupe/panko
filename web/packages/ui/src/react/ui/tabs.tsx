import * as React from "react";
import { Slot, Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";
import type { ControlSize } from "../../lib/classes";
import { enablePillDrag } from "../../lib/pillDrag";
import { badgeVariants } from "./badge";

/**
 * shadcn/ui's Tabs (Radix: arrow keys, tab/panel wiring) as a pill
 * switch: a white capsule with a raised accent capsule that slides to the
 * active tab. For switching what the page shows; a
 * value inside a form is a SegmentedChoice.
 *
 * More tabs than a phone's width: `scrollable` on the TabsList. A count or an
 * error marker per tab: `badge` on the TabsTrigger. Tabs that are links (each
 * tab a URL): `asChild` with the app's `<Link>`/`<a>` as the only child; the
 * badge goes inside that link.
 *
 *   <TabsList scrollable>
 *     <TabsTrigger value="data" badge={3} badgeVariant="destructive" badgeLabel="3 errors">Data</TabsTrigger>
 *     <TabsTrigger value="recipes" badge={12} asChild><Link to="/recipes">Recipes</Link></TabsTrigger>
 *   </TabsList>
 */
function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
	return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-section", className)} {...props} />;
}

function TabsList({
	className,
	size = "md",
	variant = "pill",
	draggable,
	scrollable = false,
	children,
	...props
}: Omit<React.ComponentProps<typeof TabsPrimitive.List>, "draggable"> & {
	size?: ControlSize;
	/**
	 * pill (default): the raised accent capsule on a white track, centred — a big
	 * choice. segmented: a sunken grey track with the theme's radius and a white raised key for the open tab,
	 * on the start edge — tabs inside an app (a record's parts, a settings page).
	 * line: text tabs on a hairline as wide as their column, the open one
	 * underlined in the accent — tabs that open a page's or a panel's sections,
	 * where the page is laid out in hairlines already
	 */
	variant?: "pill" | "segmented" | "line";
	/** the pill can be dragged to another tab (labels are then not selectable); default: on, off when scrollable (a sideways swipe scrolls) */
	draggable?: boolean;
	/**
	 * on a screen too narrow for every tab the track scrolls sideways (swipe,
	 * trackpad, the arrow keys) instead of overflowing: the shadows keep their
	 * room, the edges fade where there are more tabs, the active tab is kept in
	 * view. className then places the whole scroller
	 */
	scrollable?: boolean;
}) {
	const ref = React.useRef<HTMLDivElement>(null);
	const scrollerRef = React.useRef<HTMLDivElement>(null);
	// only the pill is dragged (the capsule invites it); the others are plain tabs
	const drag = draggable ?? (!scrollable && variant === "pill");
	// place the sliding capsule under the active tab (and follow it)
	React.useLayoutEffect(() => {
		const list = ref.current;
		if (!list) return;
		const scroller = scrollerRef.current;
		// a scroller fades the edges with more tabs beyond them
		const fade = () => {
			if (!scroller) return;
			const max = scroller.scrollWidth - scroller.clientWidth;
			scroller.toggleAttribute("data-fade-start", scroller.scrollLeft > 1);
			scroller.toggleAttribute("data-fade-end", scroller.scrollLeft < max - 1);
		};
		let active: HTMLElement | null = null;
		const place = () => {
			const on = list.querySelector<HTMLElement>('[data-state="active"]');
			if (!on) return;
			list.style.setProperty("--pill-x", `${on.offsetLeft}px`);
			list.style.setProperty("--pill-w", `${on.offsetWidth}px`);
			list.classList.add("has-pill");
			// a newly active tab outside the scroller's view (chosen from code or the
			// keyboard) scrolls in, with a glimpse of the next one beside it
			if (scroller && on !== active) {
				const room = 48;
				const view = scroller.getBoundingClientRect();
				const tab = on.getBoundingClientRect();
				const behavior = active ? "smooth" : "auto";
				if (tab.left - room < view.left) scroller.scrollBy({ left: tab.left - room - view.left, behavior });
				else if (tab.right + room > view.right) scroller.scrollBy({ left: tab.right + room - view.right, behavior });
			}
			active = on;
			fade();
		};
		place();
		const ready = requestAnimationFrame(() => list.classList.add("is-ready"));
		const watch = new MutationObserver(place);
		watch.observe(list, { attributes: true, subtree: true, attributeFilter: ["data-state"] });
		// the list, and each tab (a badge that grows moves the tabs after it)
		const resize = new ResizeObserver(place);
		resize.observe(list);
		for (const tab of list.querySelectorAll('[role="tab"]')) resize.observe(tab);
		if (scroller) resize.observe(scroller);
		scroller?.addEventListener("scroll", fade, { passive: true });
		document.fonts?.ready.then(place);
		// a drag ends on a tab: select it the way Radix does (a mouse down; no
		// focus move, so no keyboard focus ring after a drag)
		const stopDrag = drag
			? enablePillDrag(list, (tab) => {
					tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
					place();
				})
			: undefined;
		return () => {
			cancelAnimationFrame(ready);
			watch.disconnect();
			resize.disconnect();
			scroller?.removeEventListener("scroll", fade);
			stopDrag?.();
		};
	}, [drag, scrollable]);
	const list = (
		<TabsPrimitive.List
			ref={ref}
			data-slot="tabs-list"
			data-draggable={drag ? "" : undefined}
			data-variant={variant}
			className={cn(
				"pill-tabs",
				!scrollable && (variant === "pill" ? "self-center" : variant === "line" ? "self-stretch" : "self-start"),
				size === "lg" && "pill-tabs-lg",
				size === "sm" && "pill-tabs-sm",
				!scrollable && className,
			)}
			{...props}
		>
			<span className="pill-tabs-indicator" aria-hidden="true" />
			{children}
		</TabsPrimitive.List>
	);
	if (!scrollable) return list;
	return (
		<div
			ref={scrollerRef}
			data-slot="tabs-scroller"
			className={cn("pill-tabs-scroller", variant === "pill" ? "self-center" : variant === "line" ? "self-stretch" : "self-start", className)}
		>
			{list}
		</div>
	);
}

/** the badge variants that read on the track and on the active pill alike */
type TabsBadgeVariant = "secondary" | "destructive" | "warning";

function TabsTrigger({
	className,
	children,
	badge,
	badgeVariant = "secondary",
	badgeLabel,
	...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger> & {
	/** a count or marker after the label (unread items, errors on that tab); null / undefined / false shows none, 0 shows «0» */
	badge?: React.ReactNode;
	/** secondary (a count, default), destructive (errors to fix in that tab), warning (something to check) */
	badgeVariant?: TabsBadgeVariant;
	/** what a screen reader says for the badge («3 errors»); without it, the badge's own text is read after the label */
	badgeLabel?: string;
}) {
	const hasBadge = badge !== undefined && badge !== null && badge !== false;
	return (
		<TabsPrimitive.Trigger data-slot="tabs-trigger" className={cn("pill-tab", className)} {...props}>
			{/* with asChild the slotted child (a link) is the one in Slottable: the
			    badge is not a second child of the Slot, it goes inside that link */}
			<Slot.Slottable>{children}</Slot.Slottable>
			{hasBadge && (
				<span
					data-slot="tabs-trigger-badge"
					data-variant={badgeVariant}
					aria-hidden={badgeLabel ? true : undefined}
					className={cn(badgeVariants({ variant: badgeVariant, size: "sm" }), "pill-tab-badge")}
				>
					{badge}
				</span>
			)}
			{hasBadge && badgeLabel && <span className="sr-only">{badgeLabel}</span>}
		</TabsPrimitive.Trigger>
	);
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
	return <TabsPrimitive.Content data-slot="tabs-content" className={cn("pill-tabs-panel outline-none", className)} {...props} />;
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
