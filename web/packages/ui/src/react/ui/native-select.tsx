import * as React from "react";
import { cn } from "../../lib/utils";
import { fieldClass, type ControlSize } from "../../lib/classes";

/**
 * shadcn/ui's NativeSelect: a real <select> styled as the sunken field
 * (select.field, our chevron). ONLY for pages without JavaScript (plain
 * HTML forms): the open list is the browser's own and doesn't
 * follow the look. Everywhere else use Select (Radix).
 */
function NativeSelect({ className, size = "md", ...props }: Omit<React.ComponentProps<"select">, "size"> & { size?: ControlSize }) {
	return (
		<div className="group/native-select relative w-full" data-slot="native-select-wrapper">
			{/* ds-check-ignore: this is the NativeSelect itself */}
			<select data-slot="native-select" data-size={size} className={cn(fieldClass(size), "min-w-0", className)} {...props} />
		</div>
	);
}

function NativeSelectOption({ className, ...props }: React.ComponentProps<"option">) {
	return <option data-slot="native-select-option" className={cn(className)} {...props} />;
}

function NativeSelectOptGroup({ className, ...props }: React.ComponentProps<"optgroup">) {
	return <optgroup data-slot="native-select-optgroup" className={cn(className)} {...props} />;
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption };
