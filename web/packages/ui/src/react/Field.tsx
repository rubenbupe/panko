import * as React from "react";
import { cn } from "../lib/utils";
import { Label } from "./ui/label";

/**
 * A labelled form control: the label (with « *» when required), the control
 * you pass as children (Input, Textarea, native <select className="field">,
 * Select, ToggleGroup…) and an optional hint or error under it.
 *
 * The hint or error never moves the control: in a Grid row, where a field
 * without a hint is stretched to its neighbour's height, the extra room stays
 * at the bottom (content-start), so the controls of the row share one line.
 *
 * `appearance="ghost"`: for pages read more than edited (a record, settings).
 * At rest the control shows only its value, in a fact's style (no well, no
 * rim), its text on the label's edge; on hover the field shows, on focus the
 * whole field and its ring; an error always shows it; at rest a dotted
 * line under the value's text says it can be edited (a read-only fact has none). Any control (Input, Textarea,
 * Select, DateInput, an InputGroup…): the look hangs on the system's `.field`.
 * Inside a `Fact` a control is ghost by itself. `useEditedFields` marks the
 * fields whose value changed with a dot by the label (what Save will keep).
 */
export function Field({
	label,
	htmlFor,
	required,
	hint,
	error,
	appearance = "default",
	className,
	children,
}: {
	label: React.ReactNode;
	htmlFor?: string;
	required?: boolean;
	hint?: React.ReactNode;
	error?: React.ReactNode;
	/** default: the sunken field · ghost: only the value until hover or focus (a record's page) */
	appearance?: "default" | "ghost";
	className?: string;
	children: React.ReactNode;
}) {
	const ref = React.useRef<HTMLDivElement>(null);
	// ghost: an empty value shows a muted «—» (the control's own placeholder wins), not a blank gap
	React.useEffect(() => {
		if (appearance !== "ghost") return;
		ref.current?.querySelectorAll(EMPTY_SLOT).forEach((el) => el.setAttribute("placeholder", "—"));
	});
	return (
		<div
			ref={ref}
			data-slot="form-field" data-appearance={appearance === "ghost" ? "ghost" : undefined} className={cn("grid content-start gap-1.5", className)}>
			{/* ghost: the label in a fact's style (muted, small) */}
			{/* a click on the label, its whole width, takes you to the control to edit it (a <label>) */}
			<Label htmlFor={htmlFor} className={appearance === "ghost" ? "text-xs font-normal text-muted" : undefined}>
				{label}
				{required && " *"}
			</Label>
			{children}
			{error ? (
				<p className="text-xs font-semibold text-destructive">{error}</p>
			) : hint ? (
				<p className="text-xs text-muted">{hint}</p>
			) : null}
		</div>
	);
}

/** a text control with no placeholder of its own: in a ghost Field or a Fact it gets «—» */
export const EMPTY_SLOT = 'input:not([type="hidden"]):not([placeholder]), textarea:not([placeholder])';

/**
 * marks, inside `ref` (a form, a record's Page), each field whose value is no
 * longer the one it started with: `data-edited` on its `Field`, `Fact` or
 * `PageHeader` (an editable title), which shows a dot by the label or the
 * name — what Save will keep. Inputs and textareas compare with
 * their `defaultValue`, selects with their default option (Radix Select's
 * hidden one too). Giving the form a new `key` after saving or discarding
 * starts it over.
 */
export function useEditedFields(ref: React.RefObject<HTMLElement | null>) {
	React.useEffect(() => {
		const edited = (el: Element) => {
			// a picker's hidden input (DatePicker): the value it started with is in data-default
			if (el instanceof HTMLInputElement && el.type === "hidden") return el.dataset.default !== undefined && el.value !== el.dataset.default;
			if (el instanceof HTMLInputElement) return el.type === "checkbox" || el.type === "radio" ? el.checked !== el.defaultChecked : el.value !== el.defaultValue;
			if (el instanceof HTMLTextAreaElement) return el.value !== el.defaultValue;
			if (el instanceof HTMLSelectElement) return [...el.options].some((o) => o.selected !== o.defaultSelected);
			return false;
		};
		// on the document, the root read at each event: a form given a new key
		// (after saving or discarding) is a new element the ref points to
		const mark = (event: Event) => {
			const root = ref.current;
			const el = event.target;
			if (!root || !(el instanceof Element)) return;
			// a Field, a Fact, or the PageHeader of an editable title
			const holder = el.closest('[data-slot="form-field"], [data-slot="fact"], [data-slot="app-page-header"]');
			if (!holder || !root.contains(holder)) return;
			const controls = holder.querySelectorAll("input, textarea, select");
			holder.toggleAttribute("data-edited", [...controls].some(edited));
		};
		document.addEventListener("input", mark, true);
		document.addEventListener("change", mark, true);
		return () => {
			document.removeEventListener("input", mark, true);
			document.removeEventListener("change", mark, true);
		};
	}, [ref]);
}
