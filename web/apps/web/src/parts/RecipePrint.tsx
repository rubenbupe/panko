import * as React from "react";
import { isSectionLine, minutesLabel, parseMinutes, sectionTitle } from "../core";
import { useBlobUrl } from "../data/blobs";
import { coverHash, ingredientLines, nutritionToText, sourceHost, stepLines, totalMinutes, type Recipe } from "../data/recipes";
import { t } from "../i18n";
import { IngredientText, type View } from "../screens/RecipeDetail";

/**
 * The printed recipe (Print / PDF): the layout every platform's PDF shares (docs/RECIPE-PDF.md). Hidden on screen;
 * in print it replaces the page (features.css, `.recipe-sheet`). Plain text only: no controls, no highlights in steps.
 */
export function RecipePrintSheet({ recipe, view, servings }: { recipe: Recipe; view: View; servings: number }) {
	const photo = useBlobUrl(coverHash(recipe), "medium");
	const ingredients = ingredientLines(recipe);
	const steps = stepLines(recipe);
	const nutrition = nutritionToText(recipe.nutrition)
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);
	const host = sourceHost(recipe.source);
	const notes = recipe.notes.trim();
	const summary = recipe.summary?.trim();
	// the quantities as on the page, without the metric-equivalent hint (as the apps' exports)
	const lineView: View = { ...view, equivalent: false };

	const prep = parseMinutes(recipe.prepTime);
	const cook = parseMinutes(recipe.cookTime);
	const total = totalMinutes(recipe);
	const explicitTotal = parseMinutes(recipe.totalTime);
	const meta: [string, string][] = [];
	if (servings > 0) meta.push([t("recipe.servings"), String(servings)]);
	if (prep) meta.push([t("recipe.prepTime"), minutesLabel(prep)]);
	if (cook) meta.push([t("recipe.cookTime"), minutesLabel(cook)]);
	// Total only when it adds something: both times, or an explicit total that differs from them
	if (total && ((prep && cook) || (explicitTotal && total !== prep && total !== cook))) meta.push([t("recipe.totalTime"), minutesLabel(total)]);

	useLightPrint();

	let step = 0;
	return (
		<article className="recipe-sheet">
			<header className="rs-header">
				{photo && <img className="rs-photo" src={photo} alt="" />}
				<div className="rs-head">
					<h1 className="rs-title">{recipe.title || t("common.untitled")}</h1>
					{host &&
						(recipe.source?.url ? (
							<a className="rs-source" href={recipe.source.url}>
								{host}
							</a>
						) : (
							<p className="rs-source">{host}</p>
						))}
					{summary && <p className="rs-summary">{summary}</p>}
					{meta.length > 0 && (
						<dl className="rs-meta">
							{meta.map(([label, value]) => (
								<div key={label}>
									<dt>{label}</dt>
									<dd>{value}</dd>
								</div>
							))}
						</dl>
					)}
				</div>
			</header>

			{ingredients.length > 0 && (
				<section>
					<h2 className="rs-heading">{t("recipe.ingredients")}</h2>
					<ul className="rs-list">
						{ingredients.map((line, i) =>
							isSectionLine(line) ? (
								<li key={i} className="rs-group">
									{sectionTitle(line)}
								</li>
							) : (
								<li key={i} className="rs-ingredient">
									<IngredientText line={line} view={lineView} />
								</li>
							),
						)}
					</ul>
				</section>
			)}

			{steps.length > 0 && (
				<section>
					<h2 className="rs-heading">{t("cook.steps")}</h2>
					<ol className="rs-list">
						{steps.map((line, i) => {
							if (isSectionLine(line))
								return (
									<li key={i} className="rs-group">
										{sectionTitle(line)}
									</li>
								);
							const n = ++step;
							return (
								<li key={i} className="rs-step">
									<span className="rs-number" aria-hidden="true">
										{n}
									</span>
									{line}
								</li>
							);
						})}
					</ol>
				</section>
			)}

			{notes && (
				<section>
					<h2 className="rs-heading">{t("recipe.notes")}</h2>
					<p className="rs-notes">{notes}</p>
				</section>
			)}

			{nutrition.length > 0 && (
				<section>
					<h2 className="rs-heading">{t("recipe.nutrition")}</h2>
					<dl className="rs-nutrition">
						{nutrition.map((line, i) => {
							const colon = line.indexOf(":");
							return (
								<div key={i}>
									<dt>{colon > 0 ? line.slice(0, colon).trim() : line}</dt>
									<dd>{colon > 0 ? line.slice(colon + 1).trim() : ""}</dd>
								</div>
							);
						})}
					</dl>
				</section>
			)}
		</article>
	);
}

/**
 * Paper is white: while printing, the page leaves dark mode so the accent tokens (headings, quantities, step
 * numbers) take their light values, the ones made to read on white.
 */
function useLightPrint() {
	React.useEffect(() => {
		const root = document.documentElement;
		let was: string | undefined;
		const before = () => {
			was = root.dataset.mode;
			if (was) delete root.dataset.mode;
		};
		const after = () => {
			if (was && !root.dataset.mode) root.dataset.mode = was;
			was = undefined;
		};
		window.addEventListener("beforeprint", before);
		window.addEventListener("afterprint", after);
		return () => {
			window.removeEventListener("beforeprint", before);
			window.removeEventListener("afterprint", after);
		};
	}, []);
}
