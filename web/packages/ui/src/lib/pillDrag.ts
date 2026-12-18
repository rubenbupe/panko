/**
 * Drag the pill of pill tabs (used by the React <TabsList>): it follows the pointer along the track, the tab under it lights
 * up, and on release it snaps to the nearest tab and selects it. A press
 * without movement is left to the tabs (a normal click).
 */
export function enablePillDrag(list: HTMLElement, select: (tab: HTMLElement) => void): () => void {
	const tabs = () => [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
	let start: { x: number; pill: number; id: number } | null = null;
	let dragging = false;

	const nearest = (center: number) =>
		tabs().reduce((best, t) =>
			Math.abs(t.offsetLeft + t.offsetWidth / 2 - center) < Math.abs(best.offsetLeft + best.offsetWidth / 2 - center) ? t : best,
		);

	const down = (e: PointerEvent) => {
		if (e.button !== 0) return;
		const pill = parseFloat(getComputedStyle(list).getPropertyValue("--pill-x")) || 0;
		start = { x: e.clientX, pill, id: e.pointerId };
	};
	const move = (e: PointerEvent) => {
		if (!start || e.pointerId !== start.id) return;
		const dx = e.clientX - start.x;
		if (!dragging && Math.abs(dx) < 4) return;
		if (!dragging) {
			dragging = true;
			list.setPointerCapture(e.pointerId);
			list.setAttribute("data-dragging", "");
		}
		const all = tabs();
		const first = all[0];
		const last = all.at(-1);
		if (!first || !last) return;
		const width = parseFloat(getComputedStyle(list).getPropertyValue("--pill-w")) || first.offsetWidth;
		const min = first.offsetLeft;
		const max = last.offsetLeft + last.offsetWidth - width;
		const x = Math.min(max, Math.max(min, start.pill + dx));
		list.style.setProperty("--pill-x", `${x}px`);
		const near = nearest(x + width / 2);
		all.forEach((t) => t.toggleAttribute("data-near", t === near));
	};
	const up = (e: PointerEvent) => {
		if (!start || e.pointerId !== start.id) return;
		start = null;
		if (!dragging) return;
		dragging = false;
		list.removeAttribute("data-dragging");
		const width = parseFloat(getComputedStyle(list).getPropertyValue("--pill-w")) || 0;
		const x = parseFloat(getComputedStyle(list).getPropertyValue("--pill-x")) || 0;
		const target = nearest(x + width / 2);
		tabs().forEach((t) => t.removeAttribute("data-near"));
		// the click that follows a drag must not select the tab under the pointer
		const swallow = (ev: Event) => {
			ev.stopPropagation();
			ev.preventDefault();
		};
		list.addEventListener("click", swallow, { capture: true, once: true });
		setTimeout(() => list.removeEventListener("click", swallow, { capture: true }), 0);
		select(target);
	};

	list.addEventListener("pointerdown", down);
	list.addEventListener("pointermove", move);
	list.addEventListener("pointerup", up);
	list.addEventListener("pointercancel", up);
	return () => {
		list.removeEventListener("pointerdown", down);
		list.removeEventListener("pointermove", move);
		list.removeEventListener("pointerup", up);
		list.removeEventListener("pointercancel", up);
	};
}
