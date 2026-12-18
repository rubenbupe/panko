import * as React from "react";
import { Spinner } from "@panko/ui/react";

/**
 * Infinite scroll: an invisible mark after a list that calls `onReach` when it comes within `margin` of the viewport.
 * After each call the observer starts over, so a page that still doesn't fill the screen asks again right away. When
 * `onReach` resolves to `false` (a load that failed) it doesn't: it asks again the next time the mark comes into
 * reach. While `busy` it shows a small spinner.
 */
export function LoadMore({ onReach, busy = false, margin = 600 }: { onReach: () => unknown; busy?: boolean; margin?: number }) {
	const ref = React.useRef<HTMLDivElement>(null);
	const reach = React.useRef(onReach);
	reach.current = onReach;
	const [round, setRound] = React.useState({ n: 0, skipFirst: false });
	React.useEffect(() => {
		const el = ref.current;
		if (!el || busy || typeof IntersectionObserver === "undefined") return;
		let first = true;
		let live = true;
		const io = new IntersectionObserver(
			(entries) => {
				const inReach = entries.some((e) => e.isIntersecting);
				const skip = first && round.skipFirst;
				first = false;
				if (!inReach || skip) return;
				io.disconnect();
				void Promise.resolve(reach.current()).then((ok) => live && setRound((r) => ({ n: r.n + 1, skipFirst: ok === false })));
			},
			{ rootMargin: `${margin}px 0px` },
		);
		io.observe(el);
		return () => {
			live = false;
			io.disconnect();
		};
	}, [busy, margin, round]);
	return (
		<div ref={ref} aria-hidden={!busy} className="flex min-h-px justify-center">
			{busy && <Spinner />}
		</div>
	);
}
