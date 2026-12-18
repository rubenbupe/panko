import * as React from "react";
import { AspectRatio as AspectRatioPrimitive } from "radix-ui";

/**
 * shadcn/ui's AspectRatio (Radix): keeps its content at a ratio (16 / 9…). It
 * has no look of its own; round and rim the content (e.g. `rounded-2xl`).
 */
function AspectRatio(props: React.ComponentProps<typeof AspectRatioPrimitive.Root>) {
	return <AspectRatioPrimitive.Root data-slot="aspect-ratio" {...props} />;
}

export { AspectRatio };
