import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Alert as a note on the page: a sunken, tinted well (.alert) with
 * its icon in colour. default = the soft accent (information, good news),
 * neutral = the warm grey well, warning = an amber wash (a caution: something
 * to check or about to expire), destructive = a pale red for errors.
 *
 * `AlertAction` (like CardAction) puts a control at the end of the note,
 * vertically centred: `<AlertAction><Button size="sm" variant="outline">
 * Configure</Button></AlertAction>`, last inside the Alert. `size="sm"` is the
 * button that fits the note. When the alert is narrow (under 28rem) the
 * action wraps under the text. Its layout lives in components.css
 * (.alert > [data-slot=alert-action]); alerts without one keep the plain
 * icon + text grid.
 */
const alertVariants = cva(
	"alert relative grid w-full grid-cols-[0_1fr] items-start gap-y-1 px-4 py-3.5 text-sm has-[>svg]:grid-cols-[calc(var(--spacing)*5)_1fr] has-[>svg]:gap-x-3 has-[>[data-slot=alert-action]]:grid-cols-[0_1fr_auto] has-[>svg]:has-[>[data-slot=alert-action]]:grid-cols-[calc(var(--spacing)*5)_1fr_auto] [&>svg]:size-5 [&>svg]:translate-y-px",
	{
		variants: {
			variant: {
				default: "",
				neutral: "alert-neutral",
				warning: "alert-warning",
				destructive: "alert-destructive *:data-[slot=alert-description]:text-current",
			},
		},
		defaultVariants: { variant: "default" },
	},
);

function Alert({ className, variant, ...props }: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
	return <div data-slot="alert" data-variant={variant ?? "default"} role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="alert-title" className={cn("col-start-2 line-clamp-1 min-h-4 font-bold", className)} {...props} />;
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-description"
			className={cn("col-start-2 grid justify-items-start gap-1 text-sm font-medium text-body [&_p]:leading-relaxed", className)}
			{...props}
		/>
	);
}

/** the alert's control (a `Button size="sm"`, a link…): at the end, centred; under the text when narrow */
function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="alert-action" className={cn("flex flex-wrap items-center gap-2", className)} {...props} />;
}

export { Alert, AlertAction, AlertDescription, AlertTitle, alertVariants };
