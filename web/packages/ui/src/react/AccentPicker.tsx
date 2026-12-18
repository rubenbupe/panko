import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { IconCheck } from "@tabler/icons-react";
import { cn } from "../lib/utils";

/** Panko's accent colours (Settings → App color): nine pastels, as in the iOS and Android apps; tokens in accents.css */
export const PANKO_ACCENTS = [
	{ value: "peach", label: "Melocotón" },
	{ value: "apricot", label: "Albaricoque" },
	{ value: "butter", label: "Mantequilla" },
	{ value: "pistachio", label: "Pistacho" },
	{ value: "mint", label: "Menta" },
	{ value: "sky", label: "Cielo" },
	{ value: "lavender", label: "Lavanda" },
	{ value: "blush", label: "Rosa palo" },
	{ value: "coral", label: "Coral" },
] as const;
export type PankoAccent = (typeof PANKO_ACCENTS)[number]["value"];
export const DEFAULT_PANKO_ACCENT: PankoAccent = "apricot";

/** accents of earlier palettes → their closest pastel (stored settings, old links) */
const LEGACY_PANKO_ACCENTS: Record<string, PankoAccent> = {
	amber: "apricot",
	blue: "sky",
	green: "pistachio",
	red: "coral",
	pink: "blush",
	purple: "lavender",
	indigo: "lavender",
	teal: "mint",
	brown: "peach",
	graphite: "sky",
};

/** any stored or linked accent key → a current one (legacy keys map to their pastel, unknown ones to apricot) */
export function toPankoAccent(key: string | null | undefined): PankoAccent {
	if (PANKO_ACCENTS.some((a) => a.value === key)) return key as PankoAccent;
	return (key && LEGACY_PANKO_ACCENTS[key]) || DEFAULT_PANKO_ACCENT;
}

/**
 * picks the app's accent colour: a radio group of round swatches, each painted
 * by the theme's own tokens for that accent (`data-accent` on the swatch, the
 * same sets `<html data-accent>` takes), with its name under it; the chosen one
 * ringed and ticked in its on-accent colour. Arrow keys move the choice. The
 * app applies it by setting `data-accent` on <html>: every token follows live.
 */
export function AccentPicker({
	options = PANKO_ACCENTS,
	theme = "panko",
	value,
	onValueChange,
	className,
	...props
}: {
	options?: ReadonlyArray<{ value: string; label: string }>;
	/** the theme whose accent sets the swatches show */
	theme?: string;
	value: string;
	onValueChange: (value: string) => void;
	className?: string;
	"aria-label"?: string;
	"aria-labelledby"?: string;
}) {
	return (
		<RadioGroupPrimitive.Root
			data-slot="accent-picker"
			value={value}
			onValueChange={onValueChange}
			orientation="horizontal"
			loop
			className={cn("accent-picker", className)}
			{...props}
		>
			{options.map((o) => (
				<RadioGroupPrimitive.Item key={o.value} value={o.value} className="accent-picker-item" aria-label={o.label}>
					<span data-theme={theme} data-accent={o.value} className="accent-picker-swatch" aria-hidden="true">
						<RadioGroupPrimitive.Indicator className="accent-picker-check">
							<IconCheck stroke={3} />
						</RadioGroupPrimitive.Indicator>
					</span>
					<span className="accent-picker-label">{o.label}</span>
				</RadioGroupPrimitive.Item>
			))}
		</RadioGroupPrimitive.Root>
	);
}
