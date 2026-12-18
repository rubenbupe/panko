import * as React from "react";
import { IconCalendarEvent, IconX } from "@tabler/icons-react";
import { intlCalendarFormatters } from "../lib/intlCalendar";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Calendar } from "./ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

/**
 * One date picked from a calendar: a button showing the date (or a
 * placeholder) that opens a month, weeks starting on Monday. `clearable`
 * (default) adds a ghost ✕ at its end, shown on hover and keyboard focus
 * while there is a date. With `name` it sends the date in a form (a hidden
 * `yyyy-mm-dd` input), and `useEditedFields` marks it edited like any field.
 * In a ghost Field or a Fact it is ghost too: the date as text, and «—»
 * muted when empty, like the fields around it, and today, yesterday or
 * tomorrow say so after the date, small and muted («hoy» in Spanish). Typed dates:
 * `DateInput`.
 *
 *   <Field label="Next call" htmlFor="next-call" appearance="ghost">
 *     <DatePicker id="next-call" name="nextCall" locale="es-ES" labels={DATE_PICKER_LABELS_ES} />
 *   </Field>
 */
export function DatePicker({
	value,
	defaultValue,
	onValueChange,
	name,
	id,
	placeholder,
	clearable = true,
	relative,
	size = "md",
	locale,
	calendarLocale,
	disabled,
	min,
	max,
	labels = DATE_PICKER_LABELS,
	className,
	"aria-label": ariaLabel,
	"aria-invalid": ariaInvalid,
}: {
	/** controlled: the date shown (null: none) */
	value?: Date | null;
	/** uncontrolled: the date it starts with */
	defaultValue?: Date;
	/** a date picked, or undefined once cleared */
	onValueChange?: (date: Date | undefined) => void;
	/** sends the date in a form, as yyyy-mm-dd */
	name?: string;
	/** goes on the button, so a `<Field htmlFor>` label names it */
	id?: string;
	/** shown with no date (default: `labels.placeholder`; «—» in a ghost Field or a Fact) */
	placeholder?: string;
	/** the ✕ that clears the date (default true) */
	clearable?: boolean;
	/** «today», «yesterday» or «tomorrow» after the date, small and muted, when it is one of them (in `locale`; default: ghost only — a record's dates) */
	relative?: boolean;
	/** md (forms) · sm (filters, asides) */
	size?: "sm" | "md";
	/** BCP 47 locale for the date shown and the calendar's months and weekdays, e.g. "es-ES" */
	locale?: string;
	/** a react-day-picker locale for the calendar (also its screen-reader labels); wins over `locale` there */
	calendarLocale?: React.ComponentProps<typeof Calendar>["locale"];
	disabled?: boolean;
	/** the first day that can be picked: the calendar greys out the days before it and starts no earlier */
	min?: Date;
	/** the last day that can be picked (e.g. today, for something that already happened): the calendar greys out the days after it and goes no further */
	max?: Date;
	/** the visible strings (Spanish: DATE_PICKER_LABELS_ES) */
	labels?: DatePickerLabels;
	className?: string;
	"aria-label"?: string;
	"aria-invalid"?: boolean | "true" | "false";
}) {
	const [own, setOwn] = React.useState(defaultValue);
	const date = value === undefined ? own : (value ?? undefined);
	// the date it started with: what useEditedFields compares with
	const initial = React.useRef(date);
	const [open, setOpen] = React.useState(false);
	const rootRef = React.useRef<HTMLDivElement>(null);
	const inputRef = React.useRef<HTMLInputElement>(null);
	// in a ghost Field or a Fact an empty date reads «—», as the fields around it
	const [ghost, setGhost] = React.useState(false);
	React.useEffect(() => {
		setGhost(!!rootRef.current?.closest('[data-appearance="ghost"], .fact-value, .app-page-title'));
	}, []);
	const formatters = React.useMemo(() => (locale && !calendarLocale ? intlCalendarFormatters(locale) : undefined), [locale, calendarLocale]);

	const pick = (next: Date | undefined) => {
		setOwn(next);
		onValueChange?.(next);
		// the hidden input changes now, and says so: a form's useEditedFields hears it
		const input = inputRef.current;
		if (input) {
			input.value = next ? isoDate(next) : "";
			input.dispatchEvent(new Event("change", { bubbles: true }));
		}
	};

	return (
		<div ref={rootRef} data-slot="date-picker" className={cn("date-picker", className)} data-empty={!date || undefined} data-clearable={(clearable && !disabled) || undefined}>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<Button
						id={id}
						type="button"
						variant="outline"
						size={size}
						disabled={disabled}
						className="date-picker-trigger"
						data-empty={!date}
						aria-label={ariaLabel}
						aria-invalid={ariaInvalid}
					>
						<span className="date-picker-value">
							{date ? formatDate(date, locale) : (placeholder ?? (ghost ? "—" : labels.placeholder))}
							{date && (relative ?? ghost) && relativeDay(date, locale) && <span className="date-picker-relative">{relativeDay(date, locale)}</span>}
						</span>
						<IconCalendarEvent />
					</Button>
				</PopoverTrigger>
				<PopoverContent align="start" className="w-auto">
					<Calendar
						mode="single"
						selected={date}
						defaultMonth={date}
						weekStartsOn={1}
						locale={calendarLocale}
						formatters={formatters}
						{...(min || max ? { disabled: [...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : [])] } : {})}
						{...(min ? { startMonth: min } : {})}
						{...(max ? { endMonth: max } : {})}
						onSelect={(d) => {
							if (d) pick(d);
							setOpen(false);
						}}
					/>
				</PopoverContent>
			</Popover>
			{clearable && date && !disabled && (
				<Button type="button" variant="ghost" size="icon-sm" className="date-picker-clear" aria-label={labels.clear} onClick={() => pick(undefined)}>
					<IconX />
				</Button>
			)}
			{name && <input ref={inputRef} type="hidden" name={name} value={date ? isoDate(date) : ""} data-default={initial.current ? isoDate(initial.current) : ""} />}
		</div>
	);
}

/** every visible string (Spanish: DATE_PICKER_LABELS_ES) */
export const DATE_PICKER_LABELS = { placeholder: "Pick a date", clear: "Clear date" };
export type DatePickerLabels = typeof DATE_PICKER_LABELS;
export const DATE_PICKER_LABELS_ES: DatePickerLabels = { placeholder: "Elegir fecha", clear: "Quitar fecha" };

/** «today», «yesterday», «tomorrow» (in `locale`: «hoy», «ayer», «mañana»), or nothing for any other day */
export function relativeDay(d: Date, locale?: string): string | undefined {
	const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86_400_000;
	const diff = day(d) - day(new Date());
	if (Math.abs(diff) > 1) return undefined;
	return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(diff, "day");
}

function formatDate(d: Date, locale?: string) {
	return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** yyyy-mm-dd in local time (toISOString would shift it by the time zone) */
function isoDate(d: Date) {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
