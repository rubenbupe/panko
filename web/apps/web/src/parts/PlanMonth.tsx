import * as React from "react";
import { Calendar } from "@panko/ui/react";
import { useRecords } from "../data/store";
import { dayKey, today, type Day } from "../data/plan";
import { localeTag } from "../i18n";
import type { WeekStart } from "../state/settings";

const START: Record<WeekStart, 0 | 1 | 6> = { monday: 1, sunday: 0, saturday: 6 };

const weekStartOf = (d: Date, start: WeekStart) => {
	const x = new Date(d);
	x.setHours(0, 0, 0, 0);
	x.setDate(x.getDate() - ((x.getDay() - START[start] + 7) % 7));
	return x;
};

/** the week offset (0 = this week) of the week that holds `date` */
export function weekOffsetOf(date: Date, start: WeekStart): number {
	return Math.round((weekStartOf(date, start).getTime() - weekStartOf(today(), start).getTime()) / (7 * 86_400_000));
}

/**
 * The month calendar (the apps' month view), shown in a popover from the plan's header: a dot under each day with something planned and the shown week
 * marked; picking a day jumps to its week.
 */
export function PlanMonth({ days, start, onPick }: { days: Day[]; start: WeekStart; onPick: (offset: number) => void }) {
	const entries = useRecords("mealPlanEntry");
	const [month, setMonth] = React.useState(() => days[0]!.date);
	// follows the week when it is changed with the arrows
	React.useEffect(() => setMonth(days[3]!.date), [days]);
	const planned = React.useMemo(() => {
		const keys = new Set(entries.map((e) => e.day));
		return (d: Date) => keys.has(dayKey(d));
	}, [entries]);
	const week = React.useMemo(() => new Set(days.map((d) => d.key)), [days]);
	const formatters = React.useMemo(() => {
		const monthFmt = new Intl.DateTimeFormat(localeTag(), { month: "long" });
		const weekday = new Intl.DateTimeFormat(localeTag(), { weekday: "narrow" });
		return {
			formatCaption: (date: Date) => `${monthFmt.format(date)} ${date.getFullYear()}`,
			formatWeekdayName: (date: Date) => weekday.format(date),
		};
	}, []);
	return (
		<Calendar
			month={month}
			onMonthChange={setMonth}
			// always six weeks, as on Android: changing month never resizes the popover
			fixedWeeks
			weekStartsOn={START[start]}
			formatters={formatters}
			modifiers={{ planned, shownWeek: (d: Date) => week.has(dayKey(d)) }}
			modifiersClassNames={{ planned: "plan-dot", shownWeek: "plan-week" }}
			onDayClick={(d) => onPick(weekOffsetOf(d, start))}
		/>
	);
}
