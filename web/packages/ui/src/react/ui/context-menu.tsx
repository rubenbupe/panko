import * as React from "react";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";
import { IconCheck, IconChevronRight, IconCircleFilled } from "@tabler/icons-react";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's ContextMenu (Radix: right click / long press) with the same
 * look as the DropdownMenu: a floating white sheet (.pop .pop-menu) of
 * .menu-item rows, a soft accent wash on the highlighted one.
 */
const popIn =
	"data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95";

function ContextMenu(props: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
	return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}
/** how long Radix waits before a touch or pen press opens the menu */
const LONG_PRESS_MS = 700;

/**
 * What a right click or a long press opens the menu on (usually `asChild`
 * around a card, a row or a link). On touch screens its text can't be
 * selected (a long press is for the menu), and the click that follows a long
 * press is swallowed, so lifting the finger off a link doesn't also follow it.
 * A press that moves (a scroll) cancels the long press, as in Radix.
 */
function ContextMenuTrigger({
	className,
	disabled,
	onPointerDown,
	onClickCapture,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
	const pressedAt = React.useRef(0);
	return (
		<ContextMenuPrimitive.Trigger
			data-slot="context-menu-trigger"
			disabled={disabled}
			className={cn(!disabled && "pointer-coarse:select-none", className)}
			onPointerDown={(event) => {
				onPointerDown?.(event);
				pressedAt.current = event.pointerType === "mouse" ? 0 : event.timeStamp;
			}}
			onClickCapture={(event) => {
				onClickCapture?.(event);
				const longPress = !disabled && pressedAt.current > 0 && event.timeStamp - pressedAt.current >= LONG_PRESS_MS;
				pressedAt.current = 0;
				if (longPress) {
					event.preventDefault();
					event.stopPropagation();
				}
			}}
			{...props}
		/>
	);
}
function ContextMenuGroup(props: React.ComponentProps<typeof ContextMenuPrimitive.Group>) {
	return <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />;
}
function ContextMenuPortal(props: React.ComponentProps<typeof ContextMenuPrimitive.Portal>) {
	return <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />;
}
function ContextMenuSub(props: React.ComponentProps<typeof ContextMenuPrimitive.Sub>) {
	return <ContextMenuPrimitive.Sub data-slot="context-menu-sub" {...props} />;
}
function ContextMenuRadioGroup(props: React.ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) {
	return <ContextMenuPrimitive.RadioGroup data-slot="context-menu-radio-group" {...props} />;
}

function ContextMenuSubTrigger({
	className,
	inset,
	children,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger> & {
	inset?: boolean;
}) {
	return (
		<ContextMenuPrimitive.SubTrigger
			data-slot="context-menu-sub-trigger"
			data-inset={inset || undefined}
			className={cn("menu-item [&_svg]:pointer-events-none", className)}
			{...props}
		>
			{children}
			<IconChevronRight className="ml-auto" stroke={2.25} />
		</ContextMenuPrimitive.SubTrigger>
	);
}

function ContextMenuSubContent({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
	return (
		<ContextMenuPrimitive.SubContent
			data-slot="context-menu-sub-content"
			className={cn("pop pop-menu z-50 origin-(--radix-context-menu-content-transform-origin) overflow-hidden outline-none", popIn, className)}
			{...props}
		/>
	);
}

function ContextMenuContent({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
	return (
		<ContextMenuPrimitive.Portal>
			<ContextMenuPrimitive.Content
				data-slot="context-menu-content"
				className={cn(
					"pop pop-menu z-50 max-h-(--radix-context-menu-content-available-height) origin-(--radix-context-menu-content-transform-origin) overflow-x-hidden overflow-y-auto outline-none",
					popIn,
					className,
				)}
				{...props}
			/>
		</ContextMenuPrimitive.Portal>
	);
}

function ContextMenuItem({
	className,
	inset,
	variant = "default",
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
	inset?: boolean;
	variant?: "default" | "destructive";
}) {
	return (
		<ContextMenuPrimitive.Item
			data-slot="context-menu-item"
			data-inset={inset || undefined}
			data-variant={variant}
			className={cn("menu-item [&_svg]:pointer-events-none", className)}
			{...props}
		/>
	);
}

function ContextMenuCheckboxItem({ className, children, checked, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.CheckboxItem>) {
	return (
		<ContextMenuPrimitive.CheckboxItem
			data-slot="context-menu-checkbox-item"
			className={cn("menu-item [&_svg]:pointer-events-none", className)}
			checked={checked}
			{...props}
		>
			<span className="menu-item-indicator pointer-events-none">
				<ContextMenuPrimitive.ItemIndicator>
					<IconCheck stroke={2.75} />
				</ContextMenuPrimitive.ItemIndicator>
			</span>
			{children}
		</ContextMenuPrimitive.CheckboxItem>
	);
}

function ContextMenuRadioItem({ className, children, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.RadioItem>) {
	return (
		<ContextMenuPrimitive.RadioItem
			data-slot="context-menu-radio-item"
			className={cn("menu-item [&_svg]:pointer-events-none", className)}
			{...props}
		>
			<span className="menu-item-indicator pointer-events-none">
				<ContextMenuPrimitive.ItemIndicator>
					<IconCircleFilled className="size-2" />
				</ContextMenuPrimitive.ItemIndicator>
			</span>
			{children}
		</ContextMenuPrimitive.RadioItem>
	);
}

function ContextMenuLabel({
	className,
	inset,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Label> & {
	inset?: boolean;
}) {
	return <ContextMenuPrimitive.Label data-slot="context-menu-label" data-inset={inset || undefined} className={cn("menu-label", className)} {...props} />;
}

function ContextMenuSeparator({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
	return <ContextMenuPrimitive.Separator data-slot="context-menu-separator" className={cn("menu-separator", className)} {...props} />;
}

function ContextMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
	return <span data-slot="context-menu-shortcut" className={cn("menu-shortcut", className)} {...props} />;
}

export {
	ContextMenu,
	ContextMenuCheckboxItem,
	ContextMenuContent,
	ContextMenuGroup,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuPortal,
	ContextMenuRadioGroup,
	ContextMenuRadioItem,
	ContextMenuSeparator,
	ContextMenuShortcut,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuTrigger,
};
