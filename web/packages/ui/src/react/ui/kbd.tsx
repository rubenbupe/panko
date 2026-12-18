import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Kbd as a physical key (.kbd, Gabinsoft's shortcut keys): a
 * diagonal sheen, a darker lip along the bottom, a soft shadow that spreads
 * when the button it sits in is pressed. KbdGroup sets a few side by side;
 * KbdShortcut builds one from modifiers (⌘ on a Mac, Ctrl elsewhere).
 */
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
	return <kbd data-slot="kbd" className={cn("kbd [&_svg:not([class*='size-'])]:size-3", className)} {...props} />;
}

function KbdGroup({ className, ...props }: React.ComponentProps<"kbd">) {
	return <kbd data-slot="kbd-group" className={cn("inline-flex items-center gap-1", className)} {...props} />;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** e.g. <KbdShortcut meta>K</KbdShortcut> → ⌘ K on a Mac, Ctrl K elsewhere */
function KbdShortcut({
	children,
	meta,
	ctrl,
	shift,
	alt,
	className,
	keyClassName,
	...props
}: React.ComponentProps<"kbd"> & {
	/** ⌘ on a Mac, Ctrl elsewhere */
	meta?: boolean;
	ctrl?: boolean;
	shift?: boolean;
	alt?: boolean;
	keyClassName?: string;
}) {
	const keys = [
		ctrl && "Ctrl",
		meta && (isMac ? "⌘" : "Ctrl"),
		alt && (isMac ? "⌥" : "Alt"),
		shift && "⇧",
	].filter(Boolean) as string[];
	return (
		<KbdGroup data-slot="kbd-shortcut" className={cn("gap-1.5", className)} {...props}>
			{keys.map((k) => (
				<Kbd key={k} className={keyClassName}>
					{k}
				</Kbd>
			))}
			<Kbd className={keyClassName}>{children}</Kbd>
		</KbdGroup>
	);
}

export { Kbd, KbdGroup, KbdShortcut };
