import { IconArrowRight } from "@tabler/icons-react";
import * as React from "react";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";
import { Spinner } from "./ui/spinner";

/**
 * A record's history or activity, newest first: who did what, when, and what
 * changed. One entry per item down a rail of markers joined by a hairline (the
 * last item has no tail); each entry is a muted time line over its title (the
 * actor and the action) and an optional body (a before → after list, a note).
 * One layout at every width — the time always above the title — because a
 * history lives in sheets, tabs and asides whose width the screen doesn't tell.
 * Not for the steps of a process: that is `Stepper`.
 *
 *   <Timeline aria-label="History">
 *     <TimelineGroup label="Today">
 *       <TimelineItem>
 *         <TimelineMarker variant="accent" />
 *         <TimelineTime dateTime="2026-10-14T12:12">14 Oct 2026, 12:12</TimelineTime>
 *         <TimelineTitle><strong>Ana García</strong> changed the status</TimelineTitle>
 *         <TimelineContent>
 *           <TimelineChanges>
 *             <TimelineChange field="Status" from="New" to="Contacted" />
 *           </TimelineChanges>
 *         </TimelineContent>
 *       </TimelineItem>
 *     </TimelineGroup>
 *   </Timeline>
 *
 * Plain composition, no JavaScript. In a Sheet or Dialog put it in SheetBody /
 * DialogBody, which scroll.
 *
 * Loaded asynchronously: `TimelineSkeleton` in its place until the first page
 * arrives (the rail and the rows' sizes, so nothing jumps); `busy` while a page
 * loads; `TimelineMore` as its last child for older entries (a button, or
 * `auto` on reaching it), with its loading and error states. No entries at
 * all: an `Empty` (its icon, a title such as «No activity yet») instead of the
 * Timeline.
 */
export function Timeline({
	size = "md",
	busy = false,
	className,
	...props
}: React.ComponentProps<"ol"> & {
	/** density: md (default) for a record's page or a sheet, sm for an aside, a card or a dense panel */
	size?: "sm" | "md";
	/** a page of entries is loading (aria-busy): screen readers wait for it instead of reading half a list */
	busy?: boolean;
}) {
	return <ol data-slot="timeline" data-size={size} aria-busy={busy || undefined} className={cn("timeline", className)} {...props} />;
}

/** what the history's own strings say: `labels` on TimelineMore (Spanish: TIMELINE_LABELS_ES) */
export const TIMELINE_LABELS = {
	loadMore: "Load older",
	loading: "Loading…",
	error: "The history couldn't load",
	retry: "Retry",
};
export type TimelineLabels = typeof TIMELINE_LABELS;
export const TIMELINE_LABELS_ES: TimelineLabels = {
	loadMore: "Ver anteriores",
	loading: "Cargando…",
	error: "No se pudo cargar el historial",
	retry: "Reintentar",
};

/**
 * the history before its first page arrives: `items` placeholder entries on
 * the rail (a dot, the time and the title's lines), at the Timeline's `size`,
 * so the real ones take their place without a jump. Hidden from screen
 * readers: give the region `aria-busy` (or a status) instead.
 */
export function TimelineSkeleton({ items = 4, size = "md", className }: { items?: number; size?: "sm" | "md"; className?: string }) {
	// titles of a few widths, so it reads as entries, not as stripes
	const widths = ["w-3/4", "w-1/2", "w-2/3", "w-5/12"];
	return (
		<ol data-slot="timeline-skeleton" data-size={size} className={cn("timeline", className)} aria-hidden="true">
			{Array.from({ length: items }, (_, i) => (
				<li key={i} className="timeline-item">
					<span className="timeline-rail">
						<span className="timeline-marker" data-variant="neutral" />
					</span>
					<Skeleton size="sm" className="w-12" />
					<Skeleton size={size === "sm" ? "sm" : "md"} className={cn("mt-1", widths[i % widths.length])} />
				</li>
			))}
		</ol>
	);
}

/**
 * the end of a paged history, as the Timeline's last child: older entries on
 * demand. `onLoadMore` shows a «Load older» button — or, with `auto`, is called
 * when this comes into view (infinite scroll); `loading` shows a spinner in its
 * place; `error` a short message with «Retry» (calling `onLoadMore`). Render it
 * only while there are more entries to load.
 */
export function TimelineMore({
	onLoadMore,
	loading = false,
	error = false,
	auto = false,
	labels = TIMELINE_LABELS,
	className,
}: {
	/** load the next (older) page */
	onLoadMore: () => void;
	/** that page is on its way */
	loading?: boolean;
	/** it failed: a message and «Retry» */
	error?: boolean;
	/** call onLoadMore when this comes into view, instead of a button */
	auto?: boolean;
	labels?: TimelineLabels;
	className?: string;
}) {
	const ref = React.useRef<HTMLLIElement>(null);
	const load = React.useRef(onLoadMore);
	load.current = onLoadMore;
	React.useEffect(() => {
		const el = ref.current;
		if (!auto || loading || error || !el) return;
		const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && load.current(), { rootMargin: "200px" });
		observer.observe(el);
		return () => observer.disconnect();
	}, [auto, loading, error]);
	return (
		<li ref={ref} data-slot="timeline-more" className={cn("timeline-more", className)}>
			{error ? (
				<span className="timeline-more-error" role="alert">
					{labels.error}
					<Button variant="ghost" size="sm" onClick={onLoadMore}>
						{labels.retry}
					</Button>
				</span>
			) : loading ? (
				<span className="timeline-more-loading" role="status">
					<Spinner aria-hidden="true" />
					{labels.loading}
				</span>
			) : auto ? null : (
				<Button variant="ghost" size="sm" onClick={onLoadMore}>
					{labels.loadMore}
				</Button>
			)}
		</li>
	);
}

/**
 * a day (or any heading) over its entries: «Today», «14 Oct 2026». Each group
 * is its own run of the rail; its items go inside it as children.
 */
export function TimelineGroup({
	label,
	className,
	children,
	...props
}: React.ComponentProps<"li"> & {
	/** the group's heading: a day, a week, «Earlier» */
	label: React.ReactNode;
}) {
	return (
		<li data-slot="timeline-group" className={cn("timeline-group", className)} {...props}>
			<div className="timeline-group-label">{label}</div>
			<ol className="timeline-group-items">{children}</ol>
		</li>
	);
}

/** one entry: a TimelineMarker, then TimelineTime, TimelineTitle and, optionally, TimelineContent */
export function TimelineItem({ className, ...props }: React.ComponentProps<"li">) {
	return <li data-slot="timeline-item" className={cn("timeline-item", className)} {...props} />;
}

/**
 * the entry's mark on the rail, and the hairline down to the next entry. Empty
 * it is a dot; with children (a Tabler icon, initials «AG», an `Avatar`) it is
 * a round chip. `variant` colours it by what happened, through the meaning
 * tokens: neutral (an edit), accent (a status change, the record's own
 * events), success (won, done), warning (something to check), destructive
 * (lost, deleted). It is decoration (hidden from screen readers): the title
 * must say what the colour or icon means.
 */
export function TimelineMarker({
	variant = "neutral",
	bare = false,
	className,
	children,
	...props
}: React.ComponentProps<"span"> & {
	/** the dot's or chip's colour: neutral (default) · accent · success · warning · destructive */
	variant?: "neutral" | "accent" | "success" | "warning" | "destructive";
	/** an icon alone on the rail, in the variant's colour (no chip): where the entries hold badges, so the marks don't read as more badges */
	bare?: boolean;
}) {
	return (
		<span data-slot="timeline-rail" className="timeline-rail" aria-hidden="true">
			<span data-slot="timeline-marker" data-variant={variant} data-bare={bare || undefined} className={cn("timeline-marker", className)} {...props}>
				{children}
			</span>
		</span>
	);
}

/** when it happened, muted and in tabular figures: a `<time>`; pass `dateTime` (ISO) with the shown text */
export function TimelineTime({ className, ...props }: React.ComponentProps<"time">) {
	return <time data-slot="timeline-time" className={cn("timeline-time", className)} {...props} />;
}

/** who did what: «Ana García changed the status» (wrap the actor in `<strong>` to set it in the heading colour) */
export function TimelineTitle({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="timeline-title" className={cn("timeline-title", className)} {...props} />;
}

/** the entry's body: a TimelineChanges list, a note, a link to the merged record; kept to a readable width */
export function TimelineContent({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="timeline-content" className={cn("timeline-content", className)} {...props} />;
}

/** the fields an entry changed, one TimelineChange per field (a `<dl>`) */
export function TimelineChanges({ className, ...props }: React.ComponentProps<"dl">) {
	return <dl data-slot="timeline-changes" className={cn("timeline-changes", className)} {...props} />;
}

/**
 * one changed field: its name, then the old value (muted) → the new one. Leave
 * `from` out when the field had no value (it was set); pass the app's «empty»
 * word as `to` when it was cleared.
 */
export function TimelineChange({
	field,
	from,
	to,
	className,
	...props
}: Omit<React.ComponentProps<"div">, "children"> & {
	/** the field's name: «Status», «Assigned to» */
	field: React.ReactNode;
	/** the value before the change; left out, only the new value is shown */
	from?: React.ReactNode;
	/** the value after the change */
	to: React.ReactNode;
}) {
	return (
		<div data-slot="timeline-change" className={cn("timeline-change", className)} {...props}>
			<dt>{field}</dt>
			<dd>
				{from !== undefined && from !== null && (
					<>
						<span className="timeline-change-from">{from}</span>
						<IconArrowRight className="timeline-change-arrow" aria-label="→" role="img" />
					</>
				)}
				<span className="timeline-change-to">{to}</span>
			</dd>
		</div>
	);
}
