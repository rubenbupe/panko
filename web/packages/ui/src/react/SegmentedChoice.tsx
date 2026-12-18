import type * as React from "react";
import { cn } from "../lib/utils";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import type { ControlSize } from "../lib/classes";

/** an option: its text alone, or `{ value, label, icon }` — an icon beside the word */
export type SegmentedOption = string | { value: string; label?: React.ReactNode; icon?: React.ReactNode };

/**
 * Two or three short options as one control (e.g. Metric / Imperial): quicker
 * than a dropdown. Always has a value (the first, unless given): a choice that
 * can be emptied is a different control. An option may carry an icon beside
 * its word (`{ value, label, icon }`: a Tabler icon, e.g. an arrow for a
 * direction); the track is as tall as a field of its `size`, so it sits on a
 * line of fields.
 */
export function SegmentedChoice({
	options,
	value,
	defaultValue,
	onValueChange,
	name,
	size = "md",
	className,
	"aria-label": ariaLabel,
}: {
	options: SegmentedOption[];
	value?: string;
	defaultValue?: string;
	onValueChange?: (value: string) => void;
	/** with a name, a hidden input carries the value in a plain <form> */
	name?: string;
	size?: ControlSize;
	className?: string;
	"aria-label"?: string;
}) {
	const items = options.map((o) => (typeof o === "string" ? { value: o, label: o, icon: undefined } : { value: o.value, label: o.label ?? o.value, icon: o.icon }));
	const first = items[0]?.value;
	const current = value ?? defaultValue ?? first;
	return (
		<>
			<ToggleGroup
				type="single"
				value={value}
				defaultValue={value === undefined ? (defaultValue ?? first) : undefined}
				onValueChange={(v) => v && onValueChange?.(v)}
				size={size}
				className={cn(className)}
				aria-label={ariaLabel}
			>
				{items.map((o) => (
					<ToggleGroupItem key={o.value} value={o.value}>
						{o.icon}
						{o.label}
					</ToggleGroupItem>
				))}
			</ToggleGroup>
			{name && <input type="hidden" name={name} value={current} />}
		</>
	);
}
