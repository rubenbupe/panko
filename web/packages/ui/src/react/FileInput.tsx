import * as React from "react";
import { IconPaperclip, IconX } from "@tabler/icons-react";
import { cn } from "../lib/utils";
import { buttonClass, fieldClass } from "../lib/classes";

/**
 * A file picker as a sunken field: a raised "Choose file" button and the
 * chosen file name(s), instead of the browser's own button and copy.
 *
 * The real <input type="file"> is still there (visually hidden, the only tab
 * stop), so forms, `name`, `accept`, `multiple`, `required`, a `<label
 * htmlFor>` / `Field` and react-hook-form's `register` / `Controller` work as
 * with a plain input: props and ref go to it. Clicking anywhere on the field
 * opens the picker; files can also be dropped on it (a pointer shortcut; the
 * keyboard path is the picker). A drop is not filtered by `accept`: validate
 * the files as you would a picked one.
 */

export const FILE_INPUT_LABELS = {
	choose: "Choose file",
	chooseMultiple: "Choose files",
	placeholder: "No file chosen",
	/** the clear button's aria-label */
	clear: "Remove file",
	clearMultiple: "Remove files",
	/** several files chosen */
	count: (n: number) => `${n} files`,
};
export type FileInputLabels = typeof FILE_INPUT_LABELS;

export function FileInput({
	size = "md",
	labels: labelOverrides,
	clearable = true,
	className,
	onChange,
	ref,
	disabled,
	multiple,
	"aria-invalid": ariaInvalid,
	"aria-describedby": describedBy,
	...props
}: Omit<React.ComponentProps<"input">, "size" | "type" | "value"> & {
	size?: "sm" | "md";
	/** every built-in text, for the app's language */
	labels?: Partial<FileInputLabels>;
	/** shows a button that empties the input once a file is chosen */
	clearable?: boolean;
}) {
	const labels = { ...FILE_INPUT_LABELS, ...labelOverrides };
	const input = React.useRef<HTMLInputElement>(null);
	const [files, setFiles] = React.useState<File[]>([]);
	const [dragging, setDragging] = React.useState(false);
	const namesId = React.useId();

	const setRefs = React.useCallback(
		(node: HTMLInputElement | null) => {
			input.current = node;
			if (typeof ref === "function") return ref(node);
			if (ref) ref.current = node;
		},
		[ref],
	);

	// a form reset (also react-hook-form's reset) empties the input without a change event
	React.useEffect(() => {
		const form = input.current?.form;
		if (!form) return;
		const onReset = () => setTimeout(() => setFiles(Array.from(input.current?.files ?? [])));
		form.addEventListener("reset", onReset);
		return () => form.removeEventListener("reset", onReset);
	}, []);

	/** sets the input's files as if picked: the change event reaches React's onChange and the form */
	const assign = (list: FileList) => {
		const el = input.current;
		if (!el) return;
		el.files = list;
		el.dispatchEvent(new Event("change", { bubbles: true }));
	};

	const clear = (e: React.MouseEvent) => {
		e.stopPropagation();
		assign(new DataTransfer().files);
		input.current?.focus();
	};

	const drop = (e: React.DragEvent) => {
		e.preventDefault();
		setDragging(false);
		if (disabled || !e.dataTransfer.files.length) return;
		const picked = new DataTransfer();
		for (const file of Array.from(e.dataTransfer.files).slice(0, multiple ? undefined : 1)) picked.items.add(file);
		assign(picked.files);
	};

	const invalid = ariaInvalid === true || ariaInvalid === "true";
	const chosen = files.length === 0 ? labels.placeholder : files.length === 1 ? files[0]!.name : labels.count(files.length);

	return (
		<div
			data-slot="file-input"
			data-size={size}
			data-disabled={disabled || undefined}
			data-invalid={invalid || undefined}
			data-dragging={dragging || undefined}
			onClick={(e) => {
				if (!disabled && e.target !== input.current) input.current?.click();
			}}
			onDragOver={(e) => {
				e.preventDefault();
				if (!disabled) setDragging(true);
			}}
			onDragLeave={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
			}}
			onDrop={drop}
			className={cn(fieldClass(size), "file-input", className)}
		>
			{/* ds-check-ignore: FileInput's own input, the one that picks the files */}
			<input
				ref={setRefs}
				type="file"
				className="sr-only"
				disabled={disabled}
				multiple={multiple}
				aria-invalid={ariaInvalid}
				aria-describedby={[namesId, describedBy].filter(Boolean).join(" ")}
				onChange={(e) => {
					setFiles(Array.from(e.currentTarget.files ?? []));
					onChange?.(e);
				}}
				{...props}
			/>
			{/* the look of a button; the input above is the control */}
			<span aria-hidden className={buttonClass({ variant: "outline", size: "sm" }, "file-input-button")}>
				<IconPaperclip />
				{multiple ? labels.chooseMultiple : labels.choose}
			</span>
			<span id={namesId} title={files.map((f) => f.name).join("\n") || undefined} className={cn("min-w-0 flex-1 truncate", files.length === 0 && "text-muted")}>
				{chosen}
			</span>
			{clearable && files.length > 0 && !disabled && (
				<button
					type="button"
					aria-label={multiple ? labels.clearMultiple : labels.clear}
					onClick={clear}
					className={buttonClass({ variant: "ghost", size: "icon-sm", round: true }, "file-input-clear")}
				>
					<IconX />
				</button>
			)}
		</div>
	);
}
