import * as React from "react";
import { Label as LabelPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

/** shadcn/ui's Label: small, semibold, navy. */
function Label({ className, ...props }: React.ComponentProps<typeof LabelPrimitive.Root>) {
	return (
		<LabelPrimitive.Root
			data-slot="label"
			className={cn("text-sm font-semibold text-navy select-none peer-disabled:opacity-60", className)}
			{...props}
		/>
	);
}

export { Label };
