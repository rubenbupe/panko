import * as React from "react";
import { IconLoader2 } from "@tabler/icons-react";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Spinner: Tabler's loader arc turning in the action colour
 * (.spinner). `className="text-…"` recolours it (e.g. white on an accent button).
 */
function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
	return <IconLoader2 role="status" aria-label="Loading" stroke={2.5} className={cn("spinner size-4", className)} {...props} />;
}

export { Spinner };
