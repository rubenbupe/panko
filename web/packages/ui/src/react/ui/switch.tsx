import * as React from "react";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Switch (Radix) as a switch (.switch): a
 * sunken groove with a raised knob that springs across, the groove filled with the accent when
 * on. Sizes: sm (tables, toolbars) and md (the default).
 */
function Switch({
	className,
	size = "md",
	...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & { size?: "sm" | "md" }) {
	return (
		<SwitchPrimitive.Root
			data-slot="switch"
			data-size={size}
			className={cn("switch peer", size === "sm" && "switch-sm", className)}
			{...props}
		>
			<SwitchPrimitive.Thumb data-slot="switch-thumb" className="switch-thumb pointer-events-none" />
		</SwitchPrimitive.Root>
	);
}

export { Switch };
