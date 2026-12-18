import * as React from "react";
import { cn } from "../../lib/utils";
import { fieldClass, type ControlSize } from "../../lib/classes";

/**
 * shadcn/ui's Textarea as the system's sunken field (.field). Ghost (in a
 * ghost Field or a Fact) it is as tall as its text, one line to ten (CSS
 * field-sizing; sized here where the browser lacks it).
 */
function Textarea({ className, size = "md", ref, onInput, ...props }: React.ComponentProps<"textarea"> & { size?: ControlSize }) {
	const own = React.useRef<HTMLTextAreaElement>(null);
	React.useImperativeHandle(ref, () => own.current!);
	const fit = React.useCallback(() => {
		const el = own.current;
		if (!el || !el.closest('[data-appearance="ghost"], .fact-value, .app-page-title')) return;
		if (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content")) return;
		// its min and max height (one line, ten) still bound it
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
	}, []);
	React.useLayoutEffect(fit);
	return (
		<textarea
			ref={own}
			data-slot="textarea"
			data-size={size}
			className={cn(fieldClass(size), className)}
			onInput={(e) => {
				fit();
				onInput?.(e);
			}}
			{...props}
		/>
	);
}

export { Textarea };
