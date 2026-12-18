import * as React from "react";
import { Select as SelectPrimitive } from "radix-ui";
import { IconCheck, IconChevronDown, IconChevronUp, IconX } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { fieldClass, type ControlSize } from "../../lib/classes";

/**
 * shadcn/ui's Select (Radix) with the trigger as a sunken field and the list
 * as a raised white sheet. Use it where a native <select class="field"> is not
 * enough (custom items, search…); otherwise the native one is lighter.
 *
 * Empty: in a ghost Field or a Fact it reads «—» muted, like the fields around
 * it (a `SelectValue placeholder` of its own wins) — never an option of the
 * app's own for «nothing». `clearable`: a ✕ at the trigger's end while there
 * is a value (on hover and keyboard focus; always on touch) empties it —
 * `onValueChange("")` —, the way to go back to nothing.
 */
// the trigger's size, shared with the list: a small field opens a small list;
// and what the trigger needs to clear the value and read «—» when ghost
const SelectContext = React.createContext<{
	size: ControlSize;
	setSize: (size: ControlSize) => void;
	clearable: boolean;
	clear: (() => void) | undefined;
	clearLabel: string;
	disabled: boolean;
	ghost: boolean;
	setGhost: (ghost: boolean) => void;
}>({ size: "md", setSize: () => {}, clearable: false, clear: undefined, clearLabel: "Clear", disabled: false, ghost: false, setGhost: () => {} });

function Select({
	clearable = false,
	clearLabel = "Clear",
	value,
	defaultValue,
	onValueChange,
	disabled,
	...props
}: React.ComponentProps<typeof SelectPrimitive.Root> & {
	/** a ✕ that empties it (`onValueChange("")`) while there is a value */
	clearable?: boolean;
	/** the ✕'s name (Spanish: «Quitar») */
	clearLabel?: string;
}) {
	const [size, setSize] = React.useState<ControlSize>("md");
	const [ghost, setGhost] = React.useState(false);
	// clearable and uncontrolled: it keeps its own value, so the ✕ can empty it
	const [own, setOwn] = React.useState(defaultValue ?? "");
	const current = value ?? (clearable ? own : undefined);
	const change = React.useCallback(
		(next: string) => {
			if (value === undefined) setOwn(next);
			onValueChange?.(next);
		},
		[value, onValueChange],
	);
	const clear = clearable && !disabled && current ? () => change("") : undefined;
	const context = React.useMemo(
		() => ({ size, setSize, clearable, clear, clearLabel, disabled: !!disabled, ghost, setGhost }),
		[size, clearable, clear, clearLabel, disabled, ghost],
	);
	return (
		<SelectContext.Provider value={context}>
			<SelectPrimitive.Root
				data-slot="select"
				{...(current !== undefined ? { value: current } : { defaultValue })}
				onValueChange={change}
				disabled={disabled}
				{...props}
			/>
		</SelectContext.Provider>
	);
}
function SelectGroup(props: React.ComponentProps<typeof SelectPrimitive.Group>) {
	return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}
function SelectValue({ placeholder, ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
	// ghost and empty: «—», as an empty field's placeholder
	const { ghost } = React.useContext(SelectContext);
	return <SelectPrimitive.Value data-slot="select-value" placeholder={placeholder ?? (ghost ? "—" : undefined)} {...props} />;
}

function SelectTrigger({
	className,
	children,
	size = "md",
	...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & { size?: ControlSize }) {
	// the list (SelectContent, SelectItem) takes the trigger's size
	const { setSize, setGhost, ghost, clearable, clear, clearLabel } = React.useContext(SelectContext);
	React.useEffect(() => setSize(size), [size, setSize]);
	const ref = React.useRef<HTMLButtonElement>(null);
	React.useEffect(() => {
		setGhost(!!ref.current?.closest('[data-appearance="ghost"], .fact-value, .app-page-title'));
	}, [setGhost]);
	const trigger = (
		<SelectPrimitive.Trigger
			ref={ref}
			data-slot="select-trigger"
			className={cn(
				fieldClass(size, "flex items-center justify-between gap-2 text-left [&>span]:truncate [&>span:has(>[data-slot=badge])]:overflow-visible"),
				// empty: its placeholder muted — ghost, its «—» as a read-only fact's (plain muted, regular)
				ghost ? "data-[placeholder]:font-normal data-[placeholder]:text-muted" : "data-[placeholder]:text-muted/70",
				clearable && "select-trigger",
				className,
			)}
			{...props}
		>
			{children}
			<SelectPrimitive.Icon asChild>
				<IconChevronDown className={cn("shrink-0 text-muted", size === "lg" ? "size-4.5" : "size-4")} stroke={2.5} />
			</SelectPrimitive.Icon>
		</SelectPrimitive.Trigger>
	);
	if (!clearable) return trigger;
	// the ✕ beside the trigger, not in it (a button can't hold a button), over the chevron's place
	return (
		<div data-slot="select-clearable" className="select-clearable" data-empty={!clear || undefined}>
			{trigger}
			{clear && (
				<button type="button" className="select-clear" aria-label={clearLabel} onClick={clear}>
					<IconX />
				</button>
			)}
		</div>
	);
}

function SelectContent({
	className,
	children,
	position = "popper",
	...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
	const { size } = React.useContext(SelectContext);
	return (
		<SelectPrimitive.Portal>
			<SelectPrimitive.Content
				data-slot="select-content"
				data-size={size}
				position={position}
				className={cn(
					"relative z-50 max-h-(--radix-select-content-available-height) min-w-[8rem] origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto bg-paper text-ink shadow-float ring-1 ring-line data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
					// sm: its corners set in components.css (concentric with its items')
					size !== "sm" && "rounded-xl",
					position === "popper" && "w-full min-w-(--radix-select-trigger-width) data-[side=bottom]:translate-y-1.5",
					className,
				)}
				{...props}
			>
				<SelectPrimitive.ScrollUpButton className="flex justify-center py-1 text-muted">
					<IconChevronUp className="size-4" />
				</SelectPrimitive.ScrollUpButton>
				<SelectPrimitive.Viewport className={size === "sm" ? "p-1" : "p-1.5"}>{children}</SelectPrimitive.Viewport>
				<SelectPrimitive.ScrollDownButton className="flex justify-center py-1 text-muted">
					<IconChevronDown className="size-4" />
				</SelectPrimitive.ScrollDownButton>
			</SelectPrimitive.Content>
		</SelectPrimitive.Portal>
	);
}

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
	return (
		<SelectPrimitive.Label
			data-slot="select-label"
			className={cn("select-label py-1.5 text-xs font-semibold text-muted", className)}
			{...props}
		/>
	);
}

function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
	const { size } = React.useContext(SelectContext);
	const small = size === "sm";
	return (
		<SelectPrimitive.Item
			data-slot="select-item"
			data-size={size}
			className={cn(
				// sm: its corners set in components.css (the small list's radius less its inset)
				!small && "rounded-lg",
				"select-item relative flex w-full cursor-pointer items-center gap-2 font-medium text-navy outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent-soft",
				className,
			)}
			{...props}
		>
			<span className={cn("absolute flex items-center justify-center", small ? "right-2 size-3.5" : "right-3 size-4")}>
				<SelectPrimitive.ItemIndicator>
					<IconCheck className={cn("text-accent", small ? "size-3.5" : "size-4")} stroke={2.75} />
				</SelectPrimitive.ItemIndicator>
			</span>
			<SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
		</SelectPrimitive.Item>
	);
}

function SelectSeparator({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Separator>) {
	return <SelectPrimitive.Separator data-slot="select-separator" className={cn("my-1 h-px bg-line", className)} {...props} />;
}

export { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue };
