import { cn } from "../lib/utils";

/** A sunken note for secondary information (e.g. the footer's legal notice). */
export function Note({ icon, className, children }: { icon?: React.ReactNode; className?: string; children: React.ReactNode }) {
	return (
		<p className={cn("well note flex items-start gap-group text-xs leading-5 text-body", className)}>
			{icon && <span className="mt-0.5 shrink-0 text-navy/60 [&_svg]:size-4">{icon}</span>}
			<span>{children}</span>
		</p>
	);
}
