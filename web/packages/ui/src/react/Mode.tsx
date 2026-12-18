import * as React from "react";
import { IconDeviceDesktop, IconMoon, IconSun } from "@tabler/icons-react";
import { cn } from "../lib/utils";
import {
	getMode,
	initMode,
	onModeChange,
	resolveMode,
	setMode,
	toggleMode,
	type Mode,
	type ModeOptions,
	type ResolvedMode,
} from "../lib/mode";
import { Button } from "./ui/button";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import type { ControlSize } from "../lib/classes";

/**
 * Light / dark mode in React, over lib/mode. Wrap the app once in <ModeProvider> (it reads the stored choice,
 * follows the OS for "system" and other tabs); read and change it anywhere
 * with useMode(). <ModeToggle> (light · system · dark) and <ModeSwitch>
 * (one button) are ready-made controls.
 */

export function ModeProvider({ children, ...options }: React.PropsWithChildren<ModeOptions>) {
	// options are read once, at start-up
	const [opts] = React.useState(options);
	React.useEffect(() => initMode(opts), [opts]);
	return <>{children}</>;
}

const subscribe = (fn: () => void) => onModeChange(fn);

/** the choice, what is showing, and setters */
export function useMode(): {
	mode: Mode;
	resolvedMode: ResolvedMode;
	setMode: (mode: Mode) => void;
	toggleMode: () => void;
} {
	const mode = React.useSyncExternalStore(subscribe, getMode, () => "system" as Mode);
	const resolvedMode = React.useSyncExternalStore(
		subscribe,
		() => resolveMode(getMode()),
		() => "light" as ResolvedMode,
	);
	return { mode, resolvedMode, setMode, toggleMode };
}

const LABELS: Record<Mode, string> = { light: "Light", system: "System", dark: "Dark" };
const ICONS: Record<Mode, React.ComponentType<{ className?: string }>> = {
	light: IconSun,
	system: IconDeviceDesktop,
	dark: IconMoon,
};

/** the three choices as a segmented control (icons; labels for screen readers and tooltips) */
export function ModeToggle({
	size = "sm",
	labels = LABELS,
	showLabels = false,
	className,
}: {
	size?: ControlSize;
	labels?: Record<Mode, string>;
	/** the words next to the icons */
	showLabels?: boolean;
	className?: string;
}) {
	const { mode, setMode } = useMode();
	return (
		<ToggleGroup
			type="single"
			size={size}
			value={mode}
			onValueChange={(v) => v && setMode(v as Mode)}
			aria-label="Colour mode"
			className={cn("mode-toggle w-fit", className)}
		>
			{(["light", "system", "dark"] as Mode[]).map((m) => {
				const Icon = ICONS[m];
				return (
					<ToggleGroupItem key={m} value={m} aria-label={labels[m]} className="gap-1.5" title={showLabels ? undefined : labels[m]}>
						<Icon className="size-4" />
						{showLabels && labels[m]}
					</ToggleGroupItem>
				);
			})}
		</ToggleGroup>
	);
}

/** one round button that flips light ↔ dark (the sun or the moon) */
export function ModeSwitch({ labels = LABELS, className }: { labels?: Record<Mode, string>; className?: string }) {
	const { resolvedMode, toggleMode } = useMode();
	const next = resolvedMode === "dark" ? "light" : "dark";
	const Icon = resolvedMode === "dark" ? IconMoon : IconSun;
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button variant="outline" size="icon" round aria-label={labels[next]} onClick={toggleMode} className={className}>
					<Icon />
				</Button>
			</TooltipTrigger>
			<TooltipContent>{labels[next]}</TooltipContent>
		</Tooltip>
	);
}
