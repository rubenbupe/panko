import * as React from "react";
import { createPortal } from "react-dom";
import { servingsOf, type Recipe } from "../data/recipes";
import type { View } from "../screens/RecipeDetail";
import { useSettings } from "../state/settings";
import { RecipePrintSheet } from "./RecipePrint";

/**
 * Print / PDF of several recipes (library multi-select): one print with each recipe on its own page
 * (docs/RECIPE-PDF.md, «Several recipes in one file»). The sheets render into a print-only layer on <body>; while it
 * is there the page prints only that layer (features.css, `.bulk-print`). Each recipe prints at its own servings,
 * with the reader's quantity settings.
 */
export function BulkPrint({ recipes, onDone }: { recipes: Recipe[] | null; onDone: () => void }) {
	const [settings] = useSettings();
	const done = React.useRef(onDone);
	done.current = onDone;

	React.useEffect(() => {
		if (!recipes?.length) return;
		let cancelled = false;
		const finish = () => {
			window.removeEventListener("afterprint", finish);
			if (!cancelled) done.current();
		};
		// photos come from the local store a moment after the sheets render: wait for them (at most a few seconds)
		const timer = window.setTimeout(() => {
			const photos = Array.from(document.querySelectorAll<HTMLImageElement>(".bulk-print img"));
			const loaded = Promise.all(photos.map((img) => img.decode().catch(() => undefined)));
			void Promise.race([loaded, new Promise((r) => window.setTimeout(r, 3000))]).then(() => {
				if (cancelled) return;
				window.addEventListener("afterprint", finish);
				window.print();
			});
		}, 400);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
			window.removeEventListener("afterprint", finish);
		};
	}, [recipes]);

	if (!recipes?.length) return null;
	const view: View = { factor: 1, units: settings.units, style: settings.quantityStyle, bold: settings.boldQuantity, equivalent: false, notes: settings.showNotes };
	return createPortal(
		<div className="bulk-print" aria-hidden="true">
			{recipes.map((r) => (
				<RecipePrintSheet key={r.id} recipe={r} view={view} servings={servingsOf(r)} />
			))}
		</div>,
		document.body,
	);
}
