import * as React from "react";
import { Progress as ProgressPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Progress (Radix) as a sunken groove (.groove) filling with the
 * raised accent (.groove-fill) from the left.
 */
function Progress({ className, value, ...props }: React.ComponentProps<typeof ProgressPrimitive.Root>) {
	return (
		<ProgressPrimitive.Root data-slot="progress" className={cn("groove h-2 w-full", className)} value={value} {...props}>
			<ProgressPrimitive.Indicator
				data-slot="progress-indicator"
				className="groove-fill w-full transition-transform duration-500 ease-out"
				style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
			/>
		</ProgressPrimitive.Root>
	);
}

export { Progress };
