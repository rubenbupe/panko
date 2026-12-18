import * as React from "react";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { cn } from "../lib/utils";

/**
 * A settings page as the apps draw it: groups of rows on a card, each row its
 * name (and a muted line on what it does) on the left and its control on the
 * right — a Switch, a SegmentedChoice, a Select. On a phone the control drops
 * under the text when it doesn't fit beside it. `id` on the group is the
 * anchor an in-page index links to.
 *
 *   <SettingsGroup id="general" title="General" footer="Saved in this browser.">
 *     <SettingRow label="Show «Unsorted»" htmlFor="unsorted" control={<Switch id="unsorted" />} />
 *     <SettingRow label="App color">
 *       <AccentPicker value={accent} onValueChange={setAccent} />
 *     </SettingRow>
 *   </SettingsGroup>
 */
export function SettingsGroup({
	title,
	description,
	footer,
	icon,
	className,
	children,
	...props
}: Omit<React.ComponentProps<"section">, "title"> & {
	title: React.ReactNode;
	description?: React.ReactNode;
	/** a note under the card (what the group's settings affect, privacy…) */
	footer?: React.ReactNode;
	/** a Tabler icon before the title */
	icon?: React.ReactNode;
}) {
	const titleId = React.useId();
	return (
		<section data-slot="settings-group" aria-labelledby={titleId} className={cn("settings-group", className)} {...props}>
			<header className="settings-group-header">
				<h2 id={titleId} className="settings-group-title">
					{icon && (
						<span className="settings-group-icon" aria-hidden="true">
							{icon}
						</span>
					)}
					{title}
				</h2>
				{description && <p className="settings-group-description">{description}</p>}
			</header>
			<div className="settings-group-rows">{children}</div>
			{footer && <p className="settings-group-footer">{footer}</p>}
		</section>
	);
}

/**
 * one setting: its name, what it does, its control on the right (`control`)
 * and, under the text, anything wider (`children`: a colour picker, a preview,
 * a list of toggles). `htmlFor` ties the name to the control.
 */
export function SettingRow({
	label,
	description,
	htmlFor,
	control,
	className,
	children,
}: {
	label: React.ReactNode;
	description?: React.ReactNode;
	htmlFor?: string;
	control?: React.ReactNode;
	className?: string;
	children?: React.ReactNode;
}) {
	const Label = htmlFor ? "label" : "span";
	return (
		<div data-slot="setting-row" className={cn("setting-row", className)}>
			<div className="setting-row-text">
				<Label className="setting-row-label" {...(htmlFor ? { htmlFor } : {})}>
					{label}
				</Label>
				{description && <span className="setting-row-description">{description}</span>}
			</div>
			{control && <div className="setting-row-control">{control}</div>}
			{children && <div className="setting-row-body">{children}</div>}
		</div>
	);
}

/**
 * a whole number with − and + (servings, a count): the value between them,
 * read aloud as a spinbutton; arrows and Page Up/Down change it from the
 * keyboard. `format` writes the value («4 servings»).
 */
export function NumberStepper({
	value,
	onValueChange,
	min = 1,
	max = 99,
	step = 1,
	format = (n: number) => String(n),
	labels = { decrease: "Menos", increase: "Más" },
	size = "md",
	className,
	"aria-label": ariaLabel,
}: {
	value: number;
	onValueChange: (value: number) => void;
	min?: number;
	max?: number;
	step?: number;
	format?: (value: number) => React.ReactNode;
	labels?: { decrease: string; increase: string };
	size?: "sm" | "md";
	className?: string;
	"aria-label"?: string;
}) {
	const set = (n: number) => onValueChange(Math.min(max, Math.max(min, n)));
	return (
		<div data-slot="number-stepper" data-size={size} className={cn("number-stepper", className)}>
			<button type="button" className="number-stepper-button" aria-label={labels.decrease} disabled={value <= min} onClick={() => set(value - step)}>
				<IconMinus />
			</button>
			<span
				role="spinbutton"
				tabIndex={0}
				aria-label={ariaLabel}
				aria-valuenow={value}
				aria-valuemin={min}
				aria-valuemax={max}
				className="number-stepper-value"
				onKeyDown={(e) => {
					const keys: Record<string, number> = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: step * 5, PageDown: -step * 5 };
					if (e.key in keys) {
						e.preventDefault();
						set(value + keys[e.key]!);
					} else if (e.key === "Home") {
						e.preventDefault();
						set(min);
					} else if (e.key === "End") {
						e.preventDefault();
						set(max);
					}
				}}
			>
				{format(value)}
			</span>
			<button type="button" className="number-stepper-button" aria-label={labels.increase} disabled={value >= max} onClick={() => set(value + step)}>
				<IconPlus />
			</button>
		</div>
	);
}
