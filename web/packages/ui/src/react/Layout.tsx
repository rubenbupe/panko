import * as React from "react";
import { Accordion as AccordionPrimitive } from "radix-ui";
import { IconChevronDown, IconDots, IconSearch } from "@tabler/icons-react";
import { cn } from "../lib/utils";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "./ui/breadcrumb";
import { Button, ButtonSizeContext } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { KbdShortcut } from "./ui/kbd";
import { buttonVariants, fieldClass } from "../lib/classes";

/**
 * The layout of an app page, with the system's spacing built in: use these
 * instead of padding, margin and gap classes, so every page has the same
 * distances (--space-page, --space-section, --space-group, --space-item).
 *
 *   <SidebarInset>
 *     <PageBar><SidebarTrigger /> …breadcrumb</PageBar>
 *     <Page>
 *       <PageHeader title="Recipes" description="This week" actions={<Button>New</Button>} />
 *       <PageFilters sticky aria-label="Filters">…fields, size sm</PageFilters>
 *       <Section title="Summary">
 *         <Grid cols={3}>
 *           <Card>…</Card>
 *         </Grid>
 *       </Section>
 *       <Split from="xl">
 *         <SplitAside sticky fill><Card>…document</Card></SplitAside>
 *         <Tabs>…</Tabs>
 *       </Split>
 *     </Page>
 *   </SidebarInset>
 */

/**
 * the bar on top of a page in an app shell (inside SidebarInset): sticky, a
 * hairline under it, the page padding on the sides; put the SidebarTrigger and
 * the breadcrumb in it (and actions on the right, `ml-auto`)
 */
export function PageBar({ className, ...props }: React.ComponentProps<"header">) {
	const ref = React.useRef<HTMLElement>(null);
	useScrolled(ref);
	return <header ref={ref} data-slot="app-page-bar" className={cn("app-page-bar", className)} {...props} />;
}

/**
 * the PageBar's breadcrumb, ending in the current page. `heading` (default):
 * the page has no PageHeader — a list (recipes, shopping lists), where a
 * header would only repeat the breadcrumb —, so the current page is its title,
 * its `<h1>`, in the section titles' type; the pages above it stay small and
 * muted and give way to it on a phone. `heading={false}` on a page with a
 * PageHeader (a record: the header names the recipe): a plain breadcrumb.
 *
 *   <PageBar>
 *     <SidebarTrigger />
 *     <PageBarTitle crumbs={[{ label: "Panko", href: "/" }]}>Recipes</PageBarTitle>
 *     <PageBarActions more={[{ label: "Export CSV", onSelect: exportCsv }]}>
 *       <Button><IconPlus />New recipe</Button>
 *     </PageBarActions>
 *   </PageBar>
 */
export function PageBarTitle({
	crumbs = [],
	heading = true,
	className,
	children,
}: {
	/** the pages above it: `{ label, href }` — or a router link as `label` (no href), which takes the link's look */
	crumbs?: Array<{ label: React.ReactNode; href?: string }>;
	/** the current page is the page's title (its h1): no PageHeader on the page */
	heading?: boolean;
	className?: string;
	/** the current page */
	children: React.ReactNode;
}) {
	return (
		<Breadcrumb data-heading={heading || undefined} className={cn("page-bar-title", className)}>
			<BreadcrumbList className="flex-nowrap">
				{crumbs.map((crumb, i) => (
					<React.Fragment key={i}>
						{/* heading: on a phone only the current page (a utility: it must outweigh the item's own display) */}
						<BreadcrumbItem className={cn("page-bar-crumb", heading && "max-sm:hidden")}>
							{crumb.href ? (
								<BreadcrumbLink href={crumb.href}>{crumb.label}</BreadcrumbLink>
							) : React.isValidElement(crumb.label) ? (
								<BreadcrumbLink asChild>{crumb.label}</BreadcrumbLink>
							) : (
								crumb.label
							)}
						</BreadcrumbItem>
						<BreadcrumbSeparator className={cn("page-bar-crumb", heading && "max-sm:hidden")} />
					</React.Fragment>
				))}
				<BreadcrumbItem className="page-bar-current">
					{heading ? (
						<h1 className="page-bar-heading" aria-current="page">
							{children}
						</h1>
					) : (
						<BreadcrumbPage>{children}</BreadcrumbPage>
					)}
				</BreadcrumbItem>
			</BreadcrumbList>
		</Breadcrumb>
	);
}

/**
 * the page's actions on the PageBar's right (a list's: New, Export…), for a
 * page without a PageHeader: always in reach, the bar sticks. Children are the
 * main action (a primary Button, sm by itself); `more` the secondary ones —
 * outline buttons before it, folded into a «⋯» menu on a phone.
 */
export function PageBarActions({
	more = [],
	moreLabel = "More actions",
	className,
	children,
}: {
	/** the secondary actions: `{ label, icon, onSelect }` or `{ label, href }`; `variant: "destructive"` for one that deletes */
	more?: Array<{ label: string; icon?: React.ReactNode; onSelect?: () => void; href?: string; variant?: "default" | "destructive"; disabled?: boolean }>;
	/** the «⋯» menu's name on a phone (Spanish: «Más acciones») */
	moreLabel?: string;
	className?: string;
	/** the main action */
	children?: React.ReactNode;
}) {
	return (
		<div data-slot="app-page-bar-actions" className={cn("page-bar-actions", className)}>
			<ButtonSizeContext.Provider value="sm">
				{more.length > 0 && (
					<>
						{/* wide enough: each one a button */}
						<span className="page-bar-more-buttons">
							{more.map((a) =>
								a.href ? (
									<Button key={a.label} asChild variant={a.variant === "destructive" ? "destructive-outline" : "outline"} disabled={a.disabled}>
										<a href={a.href}>
											{a.icon}
											{a.label}
										</a>
									</Button>
								) : (
									<Button key={a.label} variant={a.variant === "destructive" ? "destructive-outline" : "outline"} disabled={a.disabled} onClick={a.onSelect}>
										{a.icon}
										{a.label}
									</Button>
								),
							)}
						</span>
						{/* a phone: one «⋯» menu */}
						<span className="page-bar-more-menu">
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant="outline" size="icon-sm" aria-label={moreLabel}>
										<IconDots />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end">
									{more.map((a) =>
										a.href ? (
											<DropdownMenuItem key={a.label} asChild variant={a.variant} disabled={a.disabled}>
												<a href={a.href}>
													{a.icon}
													{a.label}
												</a>
											</DropdownMenuItem>
										) : (
											<DropdownMenuItem key={a.label} variant={a.variant} disabled={a.disabled} onSelect={a.onSelect}>
												{a.icon}
												{a.label}
											</DropdownMenuItem>
										),
									)}
								</DropdownMenuContent>
							</DropdownMenu>
						</span>
					</>
				)}
				{children}
			</ButtonSizeContext.Provider>
		</div>
	);
}

/**
 * the app's search in the PageBar, between the title and the actions: a sunken
 * field (sm) that opens the app's search — a `CommandDialog` — on click and on
 * ⌘K / Ctrl K (the shortcut is listened for here: `shortcut={false}` to leave
 * it to the app). It is a button, not an input: the typing happens in the
 * palette, with its results. On a phone it folds to a round icon button.
 * One per app, in every page's bar, at the same place.
 *
 *   <PageBar>
 *     <SidebarTrigger />
 *     <PageBarTitle>Recipes</PageBarTitle>
 *     <PageBarSearch placeholder="Search recipes, ingredients…" onOpen={() => setOpen(true)} />
 *     <PageBarActions>…</PageBarActions>
 *   </PageBar>
 */
export function PageBarSearch({
	placeholder = "Search…",
	label,
	onOpen,
	shortcut = true,
	look = "field",
	className,
}: {
	/** the muted text in the field (what can be searched); with `look="pill"`, the button's label («Search…») */
	placeholder?: string;
	/** its name for screen readers and the phone's icon button (default: the placeholder) */
	label?: string;
	/** opens the app's search (a CommandDialog) */
	onOpen: () => void;
	/** listen for ⌘K / Ctrl K and show the hint at its end */
	shortcut?: boolean;
	/**
	 * `field` (default): a sunken search field that fills its share of the bar.
	 * `pill`: a raised outline capsule as wide as its label, the label in the
	 * ink and the keys round (a command palette's trigger)
	 */
	look?: "field" | "pill";
	className?: string;
}) {
	const open = React.useRef(onOpen);
	open.current = onOpen;
	React.useEffect(() => {
		if (!shortcut) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				open.current();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [shortcut]);
	return (
		<button
			type="button"
			data-slot="app-page-bar-search"
			aria-label={label ?? placeholder}
			aria-haspopup="dialog"
			onClick={onOpen}
			data-look={look}
			className={cn(
				look === "pill" ? buttonVariants({ variant: "outline", size: "sm", round: true }) : fieldClass("sm"),
				"page-bar-search",
				className,
			)}
		>
			<IconSearch aria-hidden="true" />
			<span className="page-bar-search-text">{placeholder}</span>
			{shortcut && <KbdShortcut meta>K</KbdShortcut>}
		</button>
	);
}

/**
 * marks the PageBar with `data-scrolled` once the page has scrolled under it,
 * so it casts the soft shadow of what floats over the page (when nothing
 * under it sticks)
 */
function useScrolled(ref: React.RefObject<HTMLElement | null>) {
	React.useEffect(() => {
		const el = ref.current;
		if (!el) return;
		let frame = 0;
		const container = scrollParent(el);
		const update = () => {
			frame = 0;
			el.toggleAttribute("data-scrolled", (container ? container.scrollTop : window.scrollY) > 0);
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		update();
		document.addEventListener("scroll", schedule, { capture: true, passive: true });
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("scroll", schedule, { capture: true });
			el.removeAttribute("data-scrolled");
		};
	}, [ref]);
}

/**
 * the element whose scrolling moves `el`: the nearest ancestor that scrolls, or
 * the window (null). It must overflow too: `overflow-x: hidden` alone turns
 * overflow-y into auto on a box that never scrolls.
 */
function scrollParent(el: HTMLElement): HTMLElement | null {
	for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
		if (/auto|scroll|overlay/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
	}
	return null;
}

/**
 * marks a sticky element with `data-stuck` while it sits at its sticky offset
 * (or has been carried past it by its container), so CSS can lay its paper and
 * the hairline under it only then: at rest it is part of the page, needs no
 * edge, and an opaque paper would cut the shadows and glows next to it.
 * Plain CSS can't tell (scroll-state queries only style descendants, and only
 * in Chromium), so it is measured on scroll.
 */
function useStuck(ref: React.RefObject<HTMLElement | null>, enabled: boolean) {
	React.useEffect(() => {
		const el = ref.current;
		if (!enabled || !el) return;
		let frame = 0;
		// the scroller is found once (walking the ancestors on every frame is costly)
		const container = scrollParent(el);
		const update = () => {
			frame = 0;
			const style = getComputedStyle(el);
			const top = Number.parseFloat(style.top);
			const edge = container ? container.getBoundingClientRect().top : 0;
			// not sticky (below md for PageFilters) or `top: auto`: never stuck
			const stuck = style.position === "sticky" && !Number.isNaN(top) && el.getBoundingClientRect().top <= edge + top + 0.5;
			el.toggleAttribute("data-stuck", stuck);
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		update();
		// capture: scroll doesn't bubble, and the scroller may be the window or any ancestor
		document.addEventListener("scroll", schedule, { capture: true, passive: true });
		window.addEventListener("resize", schedule);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("scroll", schedule, { capture: true });
			window.removeEventListener("resize", schedule);
			el.removeAttribute("data-stuck");
		};
	}, [ref, enabled]);
}

/**
 * sets a sticky child's height on its parent (the Page) as `name`, so what
 * sticks below it stacks under it. CSS can't know it: it depends on the
 * content and how it wraps.
 */
function useStickyHeight(ref: React.RefObject<HTMLElement | null>, enabled: boolean, name: string) {
	React.useEffect(() => {
		const el = ref.current;
		const page = el?.parentElement;
		if (!enabled || !el || !page) return;
		// its exact height (offsetHeight rounds: a pixel of the page would show under it)
		const measure = () => page.style.setProperty(name, `${el.getBoundingClientRect().height}px`);
		// once now (an observer only reports on the next rendered frame), then on every change
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => {
			observer.disconnect();
			page.style.removeProperty(name);
		};
	}, [ref, enabled, name]);
}

/** a page: its padding (--space-page) and the distance between its sections (--space-section) */
export function Page({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="app-page" className={cn("app-page", className)} {...props} />;
}

/**
 * the page's title row: title, an optional description, and its actions on the right.
 *
 * `sticky`: on a long record page (a recipe being edited: a long form
 * with its actions in the header) it stays under the PageBar while the page
 * scrolls, so the record's actions (save, discard, delete) and its navigation
 * through the list stay in reach; as wide as the page, on the paper and with a
 * hairline under it once stuck (see-through at rest, so the glow of its
 * buttons isn't cut). Off by default, since it takes height from every
 * screen; it only sticks from md (tablet) up, like PageFilters. Sticky
 * PageFilters and Sections with `stickyHeader` stick under it.
 */
export function PageHeader({
	title,
	description,
	actions,
	sticky = false,
	divided = false,
	className,
	children,
	...props
}: Omit<React.ComponentProps<"header">, "title"> & {
	/** the page title (an h1) */
	title: React.ReactNode;
	/** one line under the title */
	description?: React.ReactNode;
	/** the page's buttons (the main action last) */
	actions?: React.ReactNode;
	/** stays under the PageBar while the page scrolls (md and up), e.g. a record page with its actions here */
	sticky?: boolean;
	/** a hairline under it at all times (not only once stuck): a page laid out in divided sections and panels, e.g. a record page */
	divided?: boolean;
}) {
	const ref = React.useRef<HTMLElement>(null);
	useStuck(ref, sticky);
	// its height, on the Page, so what sticks below it (PageFilters, section
	// headers, a SplitAside) stacks under it, like the filters' height
	useStickyHeight(ref, sticky, "--app-page-header-height");
	return (
		<header
			ref={ref}
			data-slot="app-page-header"
			data-sticky={sticky || undefined}
			data-divided={divided || undefined}
			className={cn("app-page-header", className)}
			{...props}
		>
			<div className="app-page-heading">
				<h1 className="app-page-title">{title}</h1>
				{description && <p className="app-page-description">{description}</p>}
				{children}
			</div>
			{actions && <div className="app-page-actions">{actions}</div>}
		</header>
	);
}

/**
 * the page's filters (date range, selects, search…), right under PageHeader:
 * one row of fields --space-group apart, wrapping, aligned on their bottom edge
 * so labelled fields line up. Give the fields `size="sm"` and a label (Field),
 * and the bar an `aria-label`. What the filters act on goes in the Sections
 * below; buttons that do something go in PageHeader `actions` — or, on a list
 * without a PageHeader, either on the bar (`PageBarActions`) or at the end of
 * the filter row as `FilterBar` children (icon buttons with a tooltip, the
 * main one primary): one place or the other, never both.
 *
 * `sticky`: on a long page (charts, tables) it stays under the PageBar (and
 * under a sticky PageHeader) while the page scrolls, as wide as the page, on the paper and with a hairline
 * under it once stuck (see-through at rest, so the glow of the PageHeader's
 * buttons isn't cut). Off by default, since it takes height from every
 * screen; it only sticks from md (tablet) up, where the fields fit in a row
 * (on a phone they wrap into a tall block). Sections with `stickyHeader` stick
 * under it.
 */
export function PageFilters({
	sticky = false,
	className,
	...props
}: React.ComponentProps<"div"> & {
	/** stays under the PageBar while the page scrolls (md and up) */
	sticky?: boolean;
}) {
	const ref = React.useRef<HTMLDivElement>(null);
	useStuck(ref, sticky);
	// its height, on the Page, so sticky section headers stack under it (CSS
	// can't know it: it depends on the fields and how they wrap)
	useStickyHeight(ref, sticky, "--app-page-filters-height");
	return (
		<div
			ref={ref}
			role="group"
			data-slot="app-page-filters"
			data-sticky={sticky || undefined}
			className={cn("app-page-filters", className)}
			{...props}
		/>
	);
}

/**
 * a block of a page: an optional title row, and its content --space-group apart.
 * `stickyHeader`: the title row (with its actions or tabs) stays under the
 * PageBar, and under a sticky PageHeader and sticky PageFilters, while the
 * section scrolls by, e.g.
 * over a long table; it leaves with the section's end. `collapsible` (with a
 * title): the title folds the section away and back, a shadcn/Radix accordion
 * of one — open at first unless `defaultOpen={false}` (or `open` and
 * `onOpenChange` to hold it). Folded, its content stays in the page (a form's
 * fields keep their values and are still sent), only out of sight.
 */
export function Section({
	title,
	description,
	actions,
	stickyHeader = false,
	divided = false,
	collapsible = false,
	defaultOpen = true,
	open,
	onOpenChange,
	className,
	children,
	...props
}: Omit<React.ComponentProps<"section">, "title"> & {
	/** the section title (an h2) */
	title?: React.ReactNode;
	description?: React.ReactNode;
	/** buttons or links on the right of the title */
	actions?: React.ReactNode;
	/** the title row stays visible while the section scrolls (needs a title or actions) */
	stickyHeader?: boolean;
	/**
	 * a hairline above it, reaching the page's sides (the inset's edges) — or, in
	 * a divided Split, the vertical line: the blocks of a form or a record
	 * dissolved into the page instead of a card each (the first of a run
	 * doesn't need it)
	 */
	divided?: boolean;
	/** the title folds the section away and back (needs a title) */
	collapsible?: boolean;
	/** collapsible: open at first (default true) */
	defaultOpen?: boolean;
	/** collapsible, held by the app: open or folded */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}) {
	const header = React.useRef<HTMLDivElement>(null);
	const section = React.useRef<HTMLElement>(null);
	useStuck(header, stickyHeader);
	// the sticky title row's height, on the section, so a sticky SplitAside in it
	// stops under the row (like the filters' height on the Page)
	React.useEffect(() => {
		const el = header.current;
		const box = section.current;
		if (!stickyHeader || !el || !box) return;
		const observer = new ResizeObserver(() => box.style.setProperty("--app-section-header-height", `${el.getBoundingClientRect().height}px`));
		observer.observe(el);
		return () => {
			observer.disconnect();
			box.style.removeProperty("--app-section-header-height");
		};
	}, [stickyHeader]);
	const folds = collapsible && !!title;
	const headerRow = (title || actions) && (
		<div ref={header} data-sticky={stickyHeader || undefined} className="app-section-header">
			<div className="app-section-heading">
				{folds ? (
					<AccordionPrimitive.Header asChild>
						<h2 className="app-section-title">
							<AccordionPrimitive.Trigger data-slot="app-section-toggle" className="app-section-toggle">
								{title}
								<IconChevronDown aria-hidden="true" />
							</AccordionPrimitive.Trigger>
						</h2>
					</AccordionPrimitive.Header>
				) : (
					title && <h2 className="app-section-title">{title}</h2>
				)}
				{description && <p className="app-section-description">{description}</p>}
			</div>
			{/* its buttons sm unless they say otherwise; centred on the title's line, they never set the row's height */}
			{actions && (
				<div className="app-section-actions">
					<ButtonSizeContext.Provider value="sm">{actions}</ButtonSizeContext.Provider>
				</div>
			)}
		</div>
	);
	const attrs = { "data-slot": "app-section", "data-divided": divided || undefined, className: cn("app-section", className), ...props };
	if (!folds)
		return (
			<section ref={section} {...attrs}>
				{headerRow}
				{children}
			</section>
		);
	// an accordion of one: the section its root, the item around its title row
	// and content (display: contents, so they stay the section's rows)
	return (
		<AccordionPrimitive.Root
			asChild
			type="single"
			collapsible
			{...(open === undefined ? { defaultValue: defaultOpen ? SECTION_ITEM : "" } : { value: open ? SECTION_ITEM : "" })}
			onValueChange={(value) => onOpenChange?.(value === SECTION_ITEM)}
		>
			<section ref={section} data-collapsible="" {...attrs}>
				<AccordionPrimitive.Item value={SECTION_ITEM} className="app-section-item">
					{headerRow}
					{/* kept in the page while folded (forceMount): out of sight, not out of the form */}
					<AccordionPrimitive.Content forceMount className="app-section-body">
						<div className="app-section-content">{children}</div>
					</AccordionPrimitive.Content>
				</AccordionPrimitive.Item>
			</section>
		</AccordionPrimitive.Root>
	);
}

const SECTION_ITEM = "section";

type Gap = "item" | "group" | "section";

/** things one under another (or side by side with `direction="row"`), a role's distance apart */
export function Stack({
	gap = "group",
	direction = "column",
	align,
	justify,
	wrap,
	className,
	...props
}: React.ComponentProps<"div"> & {
	/** item (small things), group (cards, blocks; default) or section */
	gap?: Gap;
	direction?: "column" | "row";
	align?: "start" | "center" | "end" | "stretch" | "baseline";
	justify?: "start" | "center" | "end" | "between";
	/** a row that wraps */
	wrap?: boolean;
}) {
	return (
		<div
			data-slot="app-stack"
			data-gap={gap}
			data-direction={direction}
			data-align={align}
			data-justify={justify}
			data-wrap={wrap || undefined}
			className={cn("app-stack", className)}
			{...props}
		/>
	);
}

/**
 * cards or blocks in columns, --space-group apart; one column on phones, then
 * `cols` from md (tablet) up, or "auto": as many ~16rem columns as fit.
 */
export function Grid({
	cols = 3,
	gap = "group",
	className,
	...props
}: React.ComponentProps<"div"> & {
	/** columns from md up (1 below): 1 | 2 | 3 | 4, or "auto" (as many ~16rem columns as fit) */
	cols?: 1 | 2 | 3 | 4 | "auto";
	gap?: Gap;
}) {
	return <div data-slot="grid" data-cols={cols} data-gap={gap} className={cn("app-grid", className)} {...props} />;
}

/**
 * two columns of a page: a side panel (SplitAside) and the main column (any
 * other child), --space-group apart. Stacked below `from`, side by side from
 * it, in source order: put the SplitAside first for a panel on the left, last
 * for one on the right (on a phone it then comes first or last too).
 *
 *   <Split from="xl">
 *     <SplitAside sticky fill><Card>…the document</Card></SplitAside>
 *     <Tabs>…the data</Tabs>
 *   </Split>
 */
export function Split({
	from = "lg",
	gap = "group",
	className,
	...props
}: React.ComponentProps<"div"> & {
	/** the breakpoint from which the columns sit side by side (stacked below): md (tablet), lg (default) or xl (wide screens) */
	from?: "md" | "lg" | "xl";
	gap?: Gap;
}) {
	return <div data-slot="app-split" data-from={from} data-gap={gap} className={cn("app-split", className)} {...props} />;
}

/**
 * the side panel of a Split: its blocks one under another, --space-group apart,
 * as wide as half the Split (or a third, like a column of a 3-column Grid).
 *
 * `sticky`: while the main column scrolls, the panel stays in view, one page
 * padding under the PageBar (and under a sticky PageHeader, sticky PageFilters
 * and the title row of a Section with `stickyHeader` it is in). `fill`: the panel is as tall as the
 * screen under them, and its last block stretches to the bottom, e.g. a card
 * with a PDF or an image that takes the room left. Both only once the Split is
 * side by side; stacked, nothing sticks and `fill` makes it one screen tall.
 * A plain div: it is no landmark of its own (the document under review is not
 * "complementary"); give it a role and a label when it is one.
 */
export function SplitAside({
	width = "half",
	sticky = false,
	fill = false,
	stacked,
	divided = false,
	side,
	className,
	...props
}: React.ComponentProps<"div"> & {
	/** on the left ("start") once side by side, wherever it is in the code (stacked, it keeps its place or `stacked`); default: where it is */
	side?: "start";
	/** half of the Split (default), two fifths (a recipe's ingredients beside its steps) or a third */
	width?: "half" | "two-fifths" | "third";
	/** where it goes while the Split is stacked (a phone): in its place (default) or "first", above the main column — e.g. a record's facts in a panel on the right, read first on a phone */
	stacked?: "first";
	/** a hairline between it and the main column, the whole height of the Split (above or under it while stacked) */
	divided?: boolean;
	/** stays in view while the main column scrolls (once side by side) */
	sticky?: boolean;
	/** as tall as the screen under the PageBar (and what sticks under it); its last block stretches */
	fill?: boolean;
}) {
	return (
		<div
			data-slot="app-split-aside"
			data-width={width}
			data-sticky={sticky || undefined}
			data-fill={fill || undefined}
			data-stacked={stacked}
			data-divided={divided || undefined}
			data-side={side}
			className={cn("app-split-aside", className)}
			{...props}
		/>
	);
}
