import * as React from "react";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";
import { segmentedClass, type ControlSize } from "../../lib/classes";

/**
 * shadcn/ui's ToggleGroup (Radix: arrow keys, roving focus) as the system's
 * segmented choice: a sunken track with the picked option raised (.segmented).
 */
function ToggleGroup({
	className,
	size = "md",
	...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> & { size?: ControlSize }) {
	return <ToggleGroupPrimitive.Root data-slot="toggle-group" data-size={size} className={cn(segmentedClass(size), className)} {...props} />;
}

function ToggleGroupItem({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
	return <ToggleGroupPrimitive.Item data-slot="toggle-group-item" className={cn("segmented-option", className)} {...props} />;
}

export { ToggleGroup, ToggleGroupItem };
