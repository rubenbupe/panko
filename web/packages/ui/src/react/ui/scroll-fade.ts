import * as React from "react";

/**
 * Marks a `.scroll-fade` element with where it can scroll: `data-fade-top`
 * when there is content above, `data-fade-bottom` when there is content below.
 * The CSS fades only those edges, so a body that doesn't scroll (or sits at
 * one end) shows no fade there. Without JavaScript both edges fade.
 */
export function useScrollFade<T extends HTMLElement>(forwarded?: React.Ref<T>) {
	const node = React.useRef<T | null>(null);
	React.useEffect(() => {
		const el = node.current;
		if (!el) return;
		const update = () => {
			el.toggleAttribute("data-fade-top", el.scrollTop > 1);
			el.toggleAttribute("data-fade-bottom", el.scrollTop + el.clientHeight < el.scrollHeight - 1);
			el.dataset.fadeReady = "";
		};
		update();
		el.addEventListener("scroll", update, { passive: true });
		const ro = new ResizeObserver(update);
		ro.observe(el);
		for (const child of Array.from(el.children)) ro.observe(child);
		const mo = new MutationObserver(update);
		mo.observe(el, { childList: true, subtree: true });
		return () => {
			el.removeEventListener("scroll", update);
			ro.disconnect();
			mo.disconnect();
		};
	}, []);
	return React.useCallback(
		(el: T | null) => {
			node.current = el;
			if (typeof forwarded === "function") forwarded(el);
			else if (forwarded) (forwarded as React.MutableRefObject<T | null>).current = el;
		},
		[forwarded],
	);
}
