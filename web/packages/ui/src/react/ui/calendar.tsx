import * as React from "react";
import { DayPicker, getDefaultClassNames, type DayButton, type DropdownProps } from "react-day-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { IconChevronDown, IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { buttonVariants } from "../../lib/classes";
import type { Button } from "./button";

/**
 * shadcn/ui's Calendar (react-day-picker) in the system's look: the month in
 * the display font between two round raised arrows; each day is a .day — a
 * soft accent wash on hover, ringed when it is today, the raised accent bead
 * when picked, and a pale accent strip across a range. Pass `locale` (a date-fns
 * locale) and `weekStartsOn` to localise it (English, Sunday-first by default).
 * As a date picker, put it straight in a `PopoverContent` with no className:
 * the panel drops its padding and fits the calendar by itself.
 */
function Calendar({
	className,
	classNames,
	showOutsideDays = true,
	captionLayout = "label",
	buttonVariant = "outline",
	formatters,
	components,
	...props
}: React.ComponentProps<typeof DayPicker> & {
	/** the look of the month arrows */
	buttonVariant?: React.ComponentProps<typeof Button>["variant"];
}) {
	const defaultClassNames = getDefaultClassNames();
	const navButton = cn(
		buttonVariants({ variant: buttonVariant, size: "icon-sm", round: true }),
		"pointer-events-auto z-10 select-none aria-disabled:pointer-events-none aria-disabled:opacity-40",
	);

	return (
		<DayPicker
			showOutsideDays={showOutsideDays}
			className={cn(
				"group/calendar calendar rounded-2xl bg-paper [--cell-size:2.25rem] [[data-slot=card-content]_&]:bg-transparent [[data-slot=popover-content]_&]:bg-transparent",
				String.raw`rtl:**:[.rdp-button\_next>svg]:rotate-180`,
				String.raw`rtl:**:[.rdp-button\_previous>svg]:rotate-180`,
				className,
			)}
			captionLayout={captionLayout}
			formatters={{
				formatMonthDropdown: (date) => date.toLocaleString(props.locale?.code ?? "default", { month: "short" }),
				...formatters,
			}}
			classNames={{
				root: cn("w-fit", defaultClassNames.root),
				months: cn("relative flex flex-col gap-6 md:flex-row", defaultClassNames.months),
				month: cn("flex w-full flex-col gap-3", defaultClassNames.month),
				// the arrows' bar lies over the caption: only the arrows take clicks, so the
				// month and year pickers under it can be opened
				nav: cn("pointer-events-none absolute inset-x-0 top-0 flex h-(--cell-size) w-full items-center justify-between gap-1", defaultClassNames.nav),
				button_previous: cn(navButton, defaultClassNames.button_previous),
				button_next: cn(navButton, defaultClassNames.button_next),
				month_caption: cn("flex h-(--cell-size) w-full items-center justify-center px-(--cell-size)", defaultClassNames.month_caption),
				dropdowns: cn("flex h-(--cell-size) w-full items-center justify-center gap-1.5 text-sm", defaultClassNames.dropdowns),
				dropdown_root: cn("relative", defaultClassNames.dropdown_root),
				dropdown: cn(defaultClassNames.dropdown),
				caption_label: cn(
					"capitalize select-none",
					captionLayout === "label"
						? "font-display text-base font-extrabold tracking-tight text-navy"
						: "flex h-8 items-center gap-1 pr-1.5 pl-2.5 text-sm font-semibold text-navy [&>svg]:size-3.5 [&>svg]:text-muted",
					defaultClassNames.caption_label,
				),
				month_grid: cn("w-full border-collapse", defaultClassNames.month_grid),
				weekdays: cn("flex", defaultClassNames.weekdays),
				weekday: cn("flex-1 pb-1 text-[0.7rem] font-semibold tracking-wide text-muted uppercase select-none", defaultClassNames.weekday),
				week: cn("mt-1 flex w-full", defaultClassNames.week),
				week_number_header: cn("w-(--cell-size) select-none", defaultClassNames.week_number_header),
				week_number: cn("text-[0.75rem] text-muted select-none", defaultClassNames.week_number),
				day: cn(
					"group/day relative aspect-square h-full w-full p-0 text-center select-none",
					// a range's strip is on the cells (not the days), rounded at the week's edges
					"first:rounded-l-[calc(0.625rem*var(--radius-scale))] last:rounded-r-[calc(0.625rem*var(--radius-scale))]",
					defaultClassNames.day,
				),
				range_start: cn("bg-[linear-gradient(to_right,transparent_50%,var(--color-accent-soft)_50%)]", defaultClassNames.range_start),
				range_middle: cn("bg-accent-soft", defaultClassNames.range_middle),
				range_end: cn("bg-[linear-gradient(to_left,transparent_50%,var(--color-accent-soft)_50%)]", defaultClassNames.range_end),
				today: cn(defaultClassNames.today),
				outside: cn(defaultClassNames.outside),
				disabled: cn("opacity-40", defaultClassNames.disabled),
				hidden: cn("invisible", defaultClassNames.hidden),
				...classNames,
			}}
			components={{
				Root: ({ className, rootRef, ...props }) => <div data-slot="calendar" ref={rootRef} className={cn(className)} {...props} />,
				Chevron: ({ className, orientation, ...props }) => {
					if (orientation === "left") return <IconChevronLeft className={cn("size-4", className)} stroke={2.5} {...props} />;
					if (orientation === "right") return <IconChevronRight className={cn("size-4", className)} stroke={2.5} {...props} />;
					return <IconChevronDown className={cn("size-4", className)} {...props} />;
				},
				DayButton: CalendarDayButton,
				// month and year pickers: our Select, never the browser's native one
				Dropdown: CalendarDropdown,
				WeekNumber: ({ children, ...props }) => (
					<td {...props}>
						<div className="flex size-(--cell-size) items-center justify-center text-center">{children}</div>
					</td>
				),
				...components,
			}}
			{...props}
		/>
	);
}

/** a month or year picker in the caption (captionLayout="dropdown"): our Select over react-day-picker's options */
function CalendarDropdown({ options, value, onChange, disabled, "aria-label": ariaLabel }: DropdownProps) {
	return (
		<Select
			value={value === undefined ? undefined : String(value)}
			disabled={disabled}
			onValueChange={(v) => onChange?.({ target: { value: v } } as React.ChangeEvent<HTMLSelectElement>)}
		>
			<SelectTrigger size="sm" aria-label={ariaLabel} className="w-auto gap-1.5 font-semibold text-navy capitalize">
				<SelectValue />
			</SelectTrigger>
			{/* a list under the trigger (popper): item-aligned puts the current item under
			    the pointer, and the click that opened it would pick it and close it */}
			<SelectContent position="popper" className="max-h-72 min-w-24">
				{options?.map((o) => (
					<SelectItem key={o.value} value={String(o.value)} disabled={o.disabled} className="capitalize">
						{o.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/** one day: a .day carrying the state as data attributes (components.css draws them) */
function CalendarDayButton({ className, day, modifiers, ...props }: React.ComponentProps<typeof DayButton>) {
	const defaultClassNames = getDefaultClassNames();
	const ref = React.useRef<HTMLButtonElement>(null);
	React.useEffect(() => {
		if (modifiers.focused) ref.current?.focus();
	}, [modifiers.focused]);

	const single = modifiers.selected && !modifiers.range_start && !modifiers.range_end && !modifiers.range_middle;
	return (
		<button
			ref={ref}
			type="button"
			data-day={day.date.toLocaleDateString()}
			data-today={modifiers.today || undefined}
			data-selected-single={single || undefined}
			data-range-start={modifiers.range_start || undefined}
			data-range-end={modifiers.range_end || undefined}
			data-range-middle={modifiers.range_middle || undefined}
			className={cn(
				"day min-w-(--cell-size) flex-col gap-1 [&>span]:text-xs [&>span]:opacity-70",
				modifiers.outside && !modifiers.selected && "text-muted/55",
				modifiers.disabled && "pointer-events-none",
				defaultClassNames.day_button,
				className,
			)}
			{...props}
		/>
	);
}

export { Calendar, CalendarDayButton };
