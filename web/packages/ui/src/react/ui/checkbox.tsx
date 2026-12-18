import * as React from "react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { IconCheck, IconMinus } from "@tabler/icons-react";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Checkbox (Radix) as the system's check (.check): off, a small
 * sunken well like a field; on (or indeterminate), the raised accent tick with
 * a white check (a dash when indeterminate).
 */
function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
	return (
		<CheckboxPrimitive.Root data-slot="checkbox" className={cn("check peer group/check", className)} {...props}>
			<CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-content-center text-current">
				<IconCheck className="size-3 group-data-[state=indeterminate]/check:hidden" stroke={3.5} />
				<IconMinus className="hidden size-3 group-data-[state=indeterminate]/check:block" stroke={3.5} />
			</CheckboxPrimitive.Indicator>
		</CheckboxPrimitive.Root>
	);
}

export { Checkbox };
