/** the calendar's caption ("octubre 2026") and weekday names in a BCP 47 locale (Intl, no date-fns locale needed) */
export function intlCalendarFormatters(locale: string) {
	const month = new Intl.DateTimeFormat(locale, { month: "long" });
	const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" });
	return {
		formatCaption: (date: Date) => `${month.format(date)} ${date.getFullYear()}`,
		formatWeekdayName: (date: Date) => weekday.format(date),
	};
}
