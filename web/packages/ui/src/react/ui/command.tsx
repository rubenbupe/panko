import * as React from "react";
import { Command as CommandPrimitive } from "cmdk";
import { IconSearch } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./dialog";

/**
 * shadcn/ui's Command (cmdk: filtering, keyboard) as a floating white sheet
 * (.pop): a search row with no field chrome on top, then .menu-item rows (the
 * one cmdk selects gets the soft accent wash). Inside a Popover or a Dialog it
 * drops its own sheet and takes the container's (a CSS rule in components.css,
 * not utilities: the .pop gradient is a background-image that bg-transparent
 * doesn't clear, and its corner is inherited, not zeroed); a PopoverContent
 * holding it drops its padding too, so a combobox needs no className. The
 * rows' corner is the sheet's minus their inset, concentric with it.
 */
function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
	return (
		<CommandPrimitive
			data-slot="command"
			className={cn(
				"pop flex h-full w-full flex-col overflow-hidden",
				className,
			)}
			{...props}
		/>
	);
}

/**
 * The command palette in a dialog. Dialog props (open, onOpenChange…) go to
 * the Dialog; cmdk's own (shouldFilter={false} for a server-side search,
 * filter, value/onValueChange, loop…) go through `commandProps`. The title
 * and description are visually hidden inside the dialog for screen readers:
 * set them in the app's language.
 */
function CommandDialog({
	title = "Command palette",
	description = "Search for a command to run…",
	children,
	className,
	showCloseButton = false,
	closeLabel,
	commandProps,
	...props
}: React.ComponentProps<typeof Dialog> & {
	title?: string;
	description?: string;
	className?: string;
	showCloseButton?: boolean;
	closeLabel?: string;
	commandProps?: Omit<React.ComponentProps<typeof Command>, "children">;
}) {
	return (
		<Dialog {...props}>
			{/* flush, its corner in --command-radius (the .dialog rule for a Command): a fifth of the way down */}
			<DialogContent
				className={cn("top-1/5 translate-y-0", className)}
				showCloseButton={showCloseButton}
				closeLabel={closeLabel}
			>
				<DialogHeader className="sr-only">
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				<Command
					{...commandProps}
					className={cn(
						// the rows' corner follows --command-radius (the [data-slot=command] .menu-item rule)
						"**:data-[slot=command-input-wrapper]:h-13 [&_[cmdk-group]]:px-1.5 [&_[cmdk-input-wrapper]_svg]:size-5",
						commandProps?.className,
					)}
				>
					{children}
				</Command>
			</DialogContent>
		</Dialog>
	);
}

function CommandInput({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Input>) {
	return (
		<div data-slot="command-input-wrapper" className="command-input-row flex h-11 items-center border-b border-line-soft">
			<IconSearch className="size-4 shrink-0 text-muted" stroke={2.25} />
			<CommandPrimitive.Input
				data-slot="command-input"
				className={cn(
					"command-input flex h-full w-full bg-transparent text-ink outline-none placeholder:text-muted/70 disabled:cursor-not-allowed disabled:opacity-50",
					className,
				)}
				{...props}
			/>
		</div>
	);
}

function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
	return (
		<CommandPrimitive.List
			data-slot="command-list"
			className={cn("max-h-[300px] scroll-py-1.5 overflow-x-hidden overflow-y-auto", className)}
			{...props}
		/>
	);
}

function CommandEmpty({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Empty>) {
	return <CommandPrimitive.Empty data-slot="command-empty" className={cn("py-section text-center text-sm text-muted", className)} {...props} />;
}

function CommandGroup({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Group>) {
	return (
		<CommandPrimitive.Group
			data-slot="command-group"
			className={cn(
				"overflow-hidden p-1.5 text-ink [&_[cmdk-group-heading]]:pt-1.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted",
				className,
			)}
			{...props}
		/>
	);
}

function CommandSeparator({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Separator>) {
	return <CommandPrimitive.Separator data-slot="command-separator" className={cn("h-px bg-line-soft", className)} {...props} />;
}

function CommandItem({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Item>) {
	return (
		<CommandPrimitive.Item
			data-slot="command-item"
			className={cn(
				"menu-item data-[disabled=false]:pointer-events-auto data-[disabled=false]:opacity-100 [&_svg]:pointer-events-none",
				className,
			)}
			{...props}
		/>
	);
}

function CommandShortcut({ className, ...props }: React.ComponentProps<"span">) {
	return <span data-slot="command-shortcut" className={cn("menu-shortcut", className)} {...props} />;
}

export { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut };
