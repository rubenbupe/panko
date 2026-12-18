import * as React from "react";
import { IconAlertTriangle, IconStarFilled } from "@tabler/icons-react";
import { cn } from "../lib/utils";
import { COPY_LABELS, CopyButton, type CopyLabels } from "./CopyField";
import { Button } from "./ui/button";
import { EMPTY_SLOT } from "./Field";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/**
 * A record's facts, read at a glance and copied without leaving the page: the
 * source, the times, the servings, when it was added. One
 * row per fact on a single edge — its icon in a column on the start side, a
 * muted label over the value, and a copy button at the end (it shows on hover
 * and keyboard focus; always on touch screens). A `<dl>`; one or two columns
 * (never more: a record page has at most two).
 *
 *   <Facts aria-label="Details">
 *     <Fact icon={<IconLink />} label="Source" value="example.com/lentil-soup" copy />
 *     <Fact icon={<IconClock />} label="Total time" value="45 min" />
 *     <Fact icon={<IconCalendar />} label="Added" value="14 Oct 2026" />
 *   </Facts>
 *
 * For values to paste elsewhere during a setup (an invite link, a server address) it is
 * `CopyField`; for editing a record, the form's `Field`s.
 */
export function Facts({
	columns = 1,
	size = "md",
	className,
	...props
}: React.ComponentProps<"dl"> & {
	/** 1 (default) or 2, side by side from md up (stacked on a phone) */
	columns?: 1 | 2 | 4;
	/** md (default) for a record page, sm for an aside, a card or a sheet */
	size?: "sm" | "md";
}) {
	return <dl data-slot="facts" data-columns={columns} data-size={size} className={cn("facts", className)} {...props} />;
}

/**
 * one fact: `icon` (a Tabler icon that says what it is: a phone, an envelope,
 * a calendar), `label`, and its `value` (or children for a richer one: a
 * badge, an avatar and a name). `href` makes the value a link (tel:, mailto:,
 * the record it points to). `copy` adds the copy button: `true` copies the
 * value (when it is text), a string copies that string (the digits of a
 * formatted phone). `action` adds an icon button beside it that opens the
 * value somewhere else — call a phone (`tel:`), write an email (`mailto:`),
 * open the linked record — so the value itself stays plain text to read and
 * select. Both show on hover and focus (always on touch). An empty value shows
 * `labels.empty` («—»), muted, with nothing to copy or open.
 *
 * A control as its children (an `Input`, a `Select`, a `DatePicker`, an
 * `InputList`…) makes it an editable fact, ghost by itself: the label names
 * the control (it gets `aria-labelledby` unless it has a name of its own), and
 * a click on the label, its whole width, takes you to it to edit (a picker
 * opens). A read-only fact's label does nothing: its copy button copies.
 *
 * Several values (phones, emails): one `FactValue` each as children, every
 * one with its own copy and open buttons and an optional `note` («Mobile»);
 * past `max` (2) the rest fold behind «+N more».
 */
export function Fact({
	icon,
	label,
	value,
	href,
	copy,
	action,
	onCopied,
	max = 2,
	labels = FACT_LABELS,
	className,
	children,
	...props
}: Omit<React.ComponentProps<"div">, "children"> & {
	/** what the fact is, as an icon (decorative: the label names it) */
	icon?: React.ReactNode;
	/** the fact's name: «Source», «Servings» */
	label: React.ReactNode;
	/** the value shown (a string, or a node); left out, `children` are */
	value?: React.ReactNode;
	children?: React.ReactNode;
	/** makes the value a link */
	href?: string;
	/** the copy button: true copies the value (when it is text), a string copies that */
	copy?: boolean | string;
	/** an icon button that opens the value elsewhere: `{ href: "tel:+34…", label: "Call", icon: <IconPhoneCall /> }` */
	action?: { href: string; label: string; icon: React.ReactNode };
	/** called with the copied text */
	onCopied?: (value: string) => void;
	/** several values (FactValue children): how many show before «+N more» (default 2) */
	max?: number;
	/** the visible strings (Spanish: FACT_LABELS_ES) */
	labels?: FactLabels;
}) {
	const labelId = React.useId();
	const valueRef = React.useRef<HTMLElement>(null);
	// an editable fact: the label names the first control in the value, unless
	// it is named already (each render: the control may come and go)
	React.useEffect(() => {
		const control = valueRef.current?.querySelector<HTMLElement>(CONTROL);
		if (control && !control.hasAttribute("aria-label") && !control.hasAttribute("aria-labelledby")) control.setAttribute("aria-labelledby", labelId);
		// an empty control shows «—» like an empty read-only fact (its own placeholder wins)
		valueRef.current?.querySelectorAll(EMPTY_SLOT).forEach((el) => el.setAttribute("placeholder", labels.empty));
	});
	// a click on the label edits the fact: focuses its control (a picker opens)
	const edit = () => {
		const control = valueRef.current?.querySelector<HTMLElement>(CONTROL);
		if (!control || control.matches(":disabled, [readonly]")) return;
		control.focus();
		if (control instanceof HTMLButtonElement) control.click();
	};
	// several values: the first `max`, the rest behind «+N more»
	const [all, setAll] = React.useState(false);
	const items = React.Children.toArray(children);
	const several = value === undefined && items.length > 1 && items.every((c) => React.isValidElement(c) && c.type === FactValue);
	const hidden = several && !all ? items.length - max : 0;
	const shown = value ?? (several ? (
		<>
			{hidden > 0 ? items.slice(0, max) : items}
			{items.length > max && (
				<button type="button" className="fact-more" aria-expanded={all} onClick={() => setAll(!all)}>
					{all ? labels.fewer : `+${hidden} ${labels.more}`}
				</button>
			)}
		</>
	) : children);
	const empty = shown === undefined || shown === null || shown === "";
	const text = typeof copy === "string" ? copy : copy && typeof value === "string" ? value : undefined;
	return (
		<div data-slot="fact" className={cn("fact", className)} {...props}>
			{icon && (
				<span className="fact-icon" aria-hidden="true">
					{icon}
				</span>
			)}
			{/* a click on the label edits the value (when it has a control) */}
			<dt id={labelId} className="fact-label" onClick={edit}>
				{label}
			</dt>
			<dd ref={valueRef} className="fact-value" data-empty={empty || undefined} data-several={several || undefined}>
				{empty ? labels.empty : href ? <a href={href}>{shown}</a> : shown}
			</dd>
			{!empty && (action || text) && (
				<span className="fact-actions">
					{action && (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button asChild variant="ghost" size="icon-sm" className="fact-action" aria-label={action.label}>
									<a href={action.href}>
										{action.icon}
									</a>
								</Button>
							</TooltipTrigger>
							<TooltipContent>{action.label}</TooltipContent>
						</Tooltip>
					)}
					{text && (
						<CopyButton
							className="fact-copy"
							value={text}
							onCopied={onCopied}
							labels={labels}
							aria-label={`${labels.copy}: ${typeof label === "string" ? label : text}`}
						/>
					)}
				</span>
			)}
		</div>
	);
}

/**
 * one of a fact's several values (phones, emails), on a line of its own: the
 * value, an optional muted `note` («Mobile», «Work»), and its own buttons —
 * `copy` (true: the value, when text; a string: that) and `action` (call,
 * write) — shown on that line's hover and focus.
 *
 *   <Fact icon={<IconPhone />} label="Phones">
 *     <FactValue note="Mobile" copy="+34612345678" action={{ href: "tel:+34612345678", label: "Call", icon: <IconPhoneCall /> }}>612 34 56 78</FactValue>
 *     <FactValue note="Office" copy="+34914215051">914 21 50 51</FactValue>
 *   </Fact>
 */
export function FactValue({
	note,
	primary,
	invalid,
	href,
	copy,
	action,
	onCopied,
	labels = FACT_LABELS,
	className,
	children,
	...props
}: Omit<React.ComponentProps<"div">, "children"> & {
	children: React.ReactNode;
	/** what this one is: «Mobile», «Work» (muted, after the value) */
	note?: React.ReactNode;
	/** the main one of several (a recipe's main source): a small filled star after it */
	primary?: boolean;
	/** a wrong value: in red, with a warning sign (say why with aria-describedby) */
	invalid?: boolean;
	/** makes the value a link */
	href?: string;
	/** the copy button: true copies the value (when it is text), a string copies that */
	copy?: boolean | string;
	/** an icon button that opens it elsewhere: `{ href: "tel:+34…", label: "Call", icon: <IconPhoneCall /> }` */
	action?: { href: string; label: string; icon: React.ReactNode };
	onCopied?: (value: string) => void;
	labels?: FactLabels;
}) {
	const text = typeof copy === "string" ? copy : copy && typeof children === "string" ? children : undefined;
	return (
		<div data-slot="fact-item" data-invalid={invalid || undefined} className={cn("fact-item", className)} {...props}>
			{invalid && <IconAlertTriangle className="fact-item-warning" aria-hidden="true" />}
			<span className="fact-item-value">{href ? <a href={href}>{children}</a> : children}</span>
			{primary && <IconStarFilled className="fact-item-primary" role="img" aria-label={labels.primary ?? "Primary"} />}
			{note && <span className="fact-note">{note}</span>}
			{(action || text) && (
				<span className="fact-actions">
					{action && (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button asChild variant="ghost" size="icon-sm" className="fact-action" aria-label={action.label}>
									<a href={action.href}>{action.icon}</a>
								</Button>
							</TooltipTrigger>
							<TooltipContent>{action.label}</TooltipContent>
						</Tooltip>
					)}
					{text && <CopyButton className="fact-copy" value={text} onCopied={onCopied} labels={labels} aria-label={`${labels.copy}: ${text}`} />}
				</span>
			)}
		</div>
	);
}

/** what an editable fact's label names: its first form control (a Radix Select's trigger, not its hidden select) */
const CONTROL = 'input:not([type="hidden"]), textarea, select:not([aria-hidden="true"]), [role="combobox"], [role="spinbutton"], button[aria-haspopup]';

/** every visible string (Spanish: FACT_LABELS_ES) */
export const FACT_LABELS = { ...COPY_LABELS, empty: "—", more: "more", fewer: "Show fewer", primary: "Primary" };
export type FactLabels = CopyLabels & { empty: string; more: string; fewer: string; primary?: string };
export const FACT_LABELS_ES: FactLabels = { copy: "Copiar", copied: "Copiado", failed: "Pulsa Ctrl+C para copiarlo", empty: "—", more: "más", fewer: "Ver menos", primary: "Principal" };
