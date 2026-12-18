import * as React from "react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's RadioGroup (Radix: arrow keys, roving focus) as the system's
 * radios (.radio): off, a small round sunken well; on, the raised accent bead
 * with a white dot (.radio-dot).
 */
function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
	return <RadioGroupPrimitive.Root data-slot="radio-group" className={cn("grid gap-group", className)} {...props} />;
}

function RadioGroupItem({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
	return (
		<RadioGroupPrimitive.Item data-slot="radio-group-item" className={cn("radio peer", className)} {...props}>
			<RadioGroupPrimitive.Indicator data-slot="radio-group-indicator" className="grid place-items-center">
				<span className="radio-dot" />
			</RadioGroupPrimitive.Indicator>
		</RadioGroupPrimitive.Item>
	);
}

export { RadioGroup, RadioGroupItem };
