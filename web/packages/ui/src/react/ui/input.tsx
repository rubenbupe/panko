import * as React from "react";
import { cn } from "../../lib/utils";
import { fieldClass, type ControlSize } from "../../lib/classes";

/** shadcn/ui's Input as the system's sunken field (.field). */
function Input({ className, type, size = "md", ...props }: Omit<React.ComponentProps<"input">, "size"> & { size?: ControlSize }) {
	return <input type={type} data-slot="input" data-size={size} className={cn(fieldClass(size), className)} {...props} />;
}

export { Input };
