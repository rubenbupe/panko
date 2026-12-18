import * as React from "react";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { toast as sonnerToast } from "sonner";
import type { ControlSize } from "../lib/classes";
import { Field } from "./Field";
import { Button } from "./ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "./ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

/**
 * A read-only value to copy: an invite link, a server address, an id to paste
 * somewhere else. The value sits in the sunken field (an InputGroup) with
 * a «Copy» button at its end that turns into «Copied» with a check for a
 * moment; screen readers hear it too. `toast` also shows the system's toast.
 * Clicking the value selects it whole.
 *
 * It copies on http origins too (a dev box over a VPN, an intranet): where
 * the Clipboard API is missing (it needs https) it selects the value and
 * copies the selection. If even that fails, the value is left selected and the
 * button says how to copy it by hand.
 *
 *   <CopyField label="Invite link" value={url} description="Send it to whoever you cook with." onCopied={() => track("copied")} />
 *
 * `CopyButton` is the same action as an icon button (with a tooltip) for a
 * value shown some other way: an id in a table, a code in a sentence.
 */

/** every visible string, so an app can translate it (Spanish: COPY_LABELS_ES) */
export const COPY_LABELS = {
	copy: "Copy",
	copied: "Copied",
	failed: "Press Ctrl+C to copy",
};
export type CopyLabels = typeof COPY_LABELS;

/** the labels in Spanish: `<CopyField labels={COPY_LABELS_ES} … />` */
export const COPY_LABELS_ES: CopyLabels = {
	copy: "Copiar",
	copied: "Copiado",
	failed: "Pulsa Ctrl+C para copiarlo",
};

/**
 * Copies `text` to the clipboard; true when it did. The Clipboard API where
 * there is one (https, localhost), else the selection and execCommand("copy"):
 * of `source` (the field showing the value) when given, else of a hidden
 * textarea placed inside the open dialog, if any, so a focus trap lets it
 * take the focus. Call it from a click or a key press.
 */
export async function copyText(text: string, source?: HTMLInputElement | HTMLTextAreaElement | null): Promise<boolean> {
	if (typeof navigator !== "undefined" && navigator.clipboard && window.isSecureContext) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			/* denied or unavailable: fall back to the selection */
		}
	}
	return copyBySelection(text, source ?? undefined);
}

function copyBySelection(text: string, source?: HTMLInputElement | HTMLTextAreaElement): boolean {
	if (typeof document === "undefined") return false;
	const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	let el = source;
	let temp: HTMLTextAreaElement | undefined;
	if (!el || el.value !== text) {
		temp = document.createElement("textarea");
		temp.value = text;
		temp.readOnly = true;
		temp.setAttribute("aria-hidden", "true");
		temp.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
		(back?.closest('[role="dialog"], [role="alertdialog"]') ?? document.body).appendChild(temp);
		el = temp;
	}
	el.focus({ preventScroll: true });
	el.select();
	el.setSelectionRange(0, text.length);
	let ok = false;
	try {
		ok = document.execCommand("copy");
	} catch {
		ok = false;
	}
	temp?.remove();
	// copied: the focus goes back to the button; not copied: a source stays
	// focused and selected, for Ctrl+C
	if (ok || temp) back?.focus({ preventScroll: true });
	return ok;
}

type CopyOptions = {
	value: string;
	onCopied?: (value: string) => void;
	toast?: boolean;
	labels: CopyLabels;
	source?: React.RefObject<HTMLInputElement | null>;
};

/** the copy action and its feedback: «copied» for 2 s, or «failed» */
function useCopy({ value, onCopied, toast, labels, source }: CopyOptions) {
	const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");
	const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
	React.useEffect(() => () => clearTimeout(timer.current), []);
	const copy = React.useCallback(async () => {
		const ok = await copyText(value, source?.current);
		clearTimeout(timer.current);
		setState(ok ? "copied" : "failed");
		timer.current = setTimeout(() => setState("idle"), ok ? 2000 : 4000);
		if (ok) onCopied?.(value);
		if (toast) {
			if (ok) sonnerToast.success(labels.copied);
			else sonnerToast.error(labels.failed);
		}
	}, [value, source, onCopied, toast, labels]);
	return { state, copy };
}

/**
 * what a screen reader hears after a copy (the button's own label stays
 * «Copy»); a plain render function, not a component, so the catalogue
 * doesn't list it
 */
function copyStatus(state: "idle" | "copied" | "failed", labels: CopyLabels) {
	return (
		<span className="sr-only" role="status">
			{state === "copied" ? labels.copied : state === "failed" ? labels.failed : ""}
		</span>
	);
}

// the button inside the field: a step smaller than the field, as InputGroup's buttons are
const GROUP_BUTTON = { sm: "xs", md: "sm", lg: "sm" } as const;

/**
 * a read-only value with a «Copy» button at its end (InputGroup): label,
 * value, optional description under it; «Copied» with a check for a moment,
 * `onCopied` after it, `toast` for the system's toast too. Copies on http
 * origins as well (selection fallback).
 */
export function CopyField({
	label,
	value,
	description,
	onCopied,
	toast = false,
	size = "md",
	id,
	labels = COPY_LABELS,
	className,
}: {
	/** what the value is («Invite link») */
	label: React.ReactNode;
	/** the text shown and copied */
	value: string;
	/** a line under the field: where to paste it, what it is for */
	description?: React.ReactNode;
	/** called with the value after it was copied (analytics, ticking a setup step) */
	onCopied?: (value: string) => void;
	/** also show the system's toast («Copied») — the app's <Toaster /> must be mounted */
	toast?: boolean;
	/** sm (tables, filters, a guide's steps) · md (default) · lg */
	size?: ControlSize;
	id?: string;
	/** the visible strings (Spanish: COPY_LABELS_ES) */
	labels?: CopyLabels;
	/** to place it (col-span-2, w-full) */
	className?: string;
}) {
	const autoId = React.useId();
	const fieldId = id ?? autoId;
	const input = React.useRef<HTMLInputElement>(null);
	const { state, copy } = useCopy({ value, onCopied, toast, labels, source: input });
	const copied = state === "copied";
	return (
		// not copied: the value is left selected and the line under it says how to copy it
		<Field label={label} htmlFor={fieldId} hint={state === "failed" ? labels.failed : description} className={className}>
			<InputGroup size={size} data-slot="copy-field" data-state={state}>
				<InputGroupInput
					id={fieldId}
					ref={input}
					readOnly
					value={value}
					spellCheck={false}
					className="text-ellipsis"
					onClick={(e) => e.currentTarget.select()}
				/>
				<InputGroupAddon align="inline-end">
					<InputGroupButton size={GROUP_BUTTON[size]} variant="outline" onClick={copy} aria-label={`${labels.copy}: ${typeof label === "string" ? label : value}`}>
						{copied ? <IconCheck stroke={2.5} className="text-success-ink" /> : <IconCopy />}
						<span aria-hidden="true">{copied ? labels.copied : labels.copy}</span>
					</InputGroupButton>
				</InputGroupAddon>
			</InputGroup>
			{copyStatus(state, labels)}
		</Field>
	);
}

/**
 * the copy action as an icon button with a tooltip («Copy» → «Copied»), for a
 * value shown some other way (an id in a table, a code in a sentence). Give it
 * an `aria-label` when «Copy» alone is not enough («Copy recipe link»).
 */
export function CopyButton({
	value,
	onCopied,
	toast = false,
	labels = COPY_LABELS,
	size = "icon-sm",
	variant = "ghost",
	className,
	...props
}: Omit<React.ComponentProps<typeof Button>, "value" | "onClick" | "children" | "size"> & {
	/** the text copied */
	value: string;
	/** called with the value after it was copied */
	onCopied?: (value: string) => void;
	/** also show the system's toast — the app's <Toaster /> must be mounted */
	toast?: boolean;
	labels?: CopyLabels;
	/** icon-sm (32 px, default) · icon (40 px) · icon-lg */
	size?: "icon-sm" | "icon" | "icon-lg";
}) {
	const { state, copy } = useCopy({ value, onCopied, toast, labels });
	const tip = state === "copied" ? labels.copied : state === "failed" ? labels.failed : labels.copy;
	return (
		<>
			<Tooltip>
				<TooltipTrigger asChild>
					<Button
						type="button"
						data-slot="copy-button"
						data-state={state}
						variant={variant}
						size={size}
						onClick={copy}
						aria-label={labels.copy}
						className={className}
						{...props}
					>
						{state === "copied" ? <IconCheck stroke={2.5} className="text-success-ink" /> : <IconCopy />}
					</Button>
				</TooltipTrigger>
				<TooltipContent>{tip}</TooltipContent>
			</Tooltip>
			{copyStatus(state, labels)}
		</>
	);
}

/** what a field or fact holds, as text: its control's value (a select's chosen option), else its shown text */
function heldText(holder: Element, value: Element | null): string {
	const control = value?.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, [role="combobox"], button[aria-haspopup]');
	if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) return control.value;
	// a picker showing its placeholder («Pick a date») holds nothing yet
	if (control?.dataset.empty === "true") return "";
	return (control ?? value ?? holder).textContent?.trim() ?? "";
}

/**
 * a click on a field's or a fact's label copies what it holds (`text` when
 * given): `data-copied` on `holder` for a moment shows a check by the label,
 * and a screen reader hears «Copied» (the holder's live status, if any)
 */
export async function copyFromLabel(holder: HTMLElement, value: Element | null, text?: string, labels: CopyLabels = COPY_LABELS) {
	const content = text ?? heldText(holder, value);
	if (!content) return;
	const ok = await copyText(content);
	holder.toggleAttribute("data-copied", ok);
	const status = holder.querySelector<HTMLElement>("[data-copy-status]");
	if (status) status.textContent = ok ? labels.copied : "";
	window.setTimeout(() => {
		holder.removeAttribute("data-copied");
		if (status) status.textContent = "";
	}, 1500);
}
