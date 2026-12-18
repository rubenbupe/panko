import * as React from "react";
import { Slot } from "radix-ui";
import { IconChevronRight, IconDots } from "@tabler/icons-react";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui's Breadcrumb: muted links that turn navy on hover, small
 * chevrons between them, the current page in navy, semibold.
 */
function Breadcrumb(props: React.ComponentProps<"nav">) {
	return <nav aria-label="breadcrumb" data-slot="breadcrumb" {...props} />;
}

function BreadcrumbList({ className, ...props }: React.ComponentProps<"ol">) {
	return (
		<ol
			data-slot="breadcrumb-list"
			className={cn("flex flex-wrap items-center gap-1.5 text-sm font-medium break-words text-muted sm:gap-2", className)}
			{...props}
		/>
	);
}

function BreadcrumbItem({ className, ...props }: React.ComponentProps<"li">) {
	return <li data-slot="breadcrumb-item" className={cn("inline-flex items-center gap-1.5", className)} {...props} />;
}

function BreadcrumbLink({ asChild, className, ...props }: React.ComponentProps<"a"> & { asChild?: boolean }) {
	const Comp = asChild ? Slot.Root : "a";
	return (
		<Comp
			data-slot="breadcrumb-link"
			className={cn(
				"rounded-md transition-colors outline-none hover:text-navy focus-visible:text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
				className,
			)}
			{...props}
		/>
	);
}

function BreadcrumbPage({ className, ...props }: React.ComponentProps<"span">) {
	return (
		<span
			data-slot="breadcrumb-page"
			role="link"
			aria-disabled="true"
			aria-current="page"
			className={cn("font-semibold text-navy", className)}
			{...props}
		/>
	);
}

function BreadcrumbSeparator({ children, className, ...props }: React.ComponentProps<"li">) {
	return (
		<li
			data-slot="breadcrumb-separator"
			role="presentation"
			aria-hidden="true"
			className={cn("text-line-strong [&>svg]:size-3.5", className)}
			{...props}
		>
			{children ?? <IconChevronRight stroke={2.5} />}
		</li>
	);
}

function BreadcrumbEllipsis({ className, ...props }: React.ComponentProps<"span">) {
	return (
		<span
			data-slot="breadcrumb-ellipsis"
			role="presentation"
			aria-hidden="true"
			className={cn("flex size-8 items-center justify-center rounded-lg transition-colors hover:bg-tint hover:text-navy", className)}
			{...props}
		>
			<IconDots className="size-4" />
			<span className="sr-only">More</span>
		</span>
	);
}

export { Breadcrumb, BreadcrumbEllipsis, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator };
