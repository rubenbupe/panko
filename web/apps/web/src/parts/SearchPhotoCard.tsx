import * as React from "react";
import { IconClock, IconLeaf, IconUsers } from "@tabler/icons-react";
import { fold, minutesLabel } from "../core";
import { coverHash, servingsOf, totalMinutes, type Recipe } from "../data/recipes";
import { RecipePhotoCard } from "./common";
import { t } from "../i18n";

/**
 * a search result: the library's photo card (screens/Recipes.tsx RecipeCard) with the query underlined in the title
 * and the ingredient that matched on the photo. Used by the ⌘K palette and the search page.
 */
export function SearchPhotoCard({ recipe, ingredient, q, className, style }: { recipe: Recipe; ingredient?: string; q: string; className?: string; style?: React.CSSProperties }) {
	const minutes = totalMinutes(recipe) ?? 0;
	const servings = servingsOf(recipe);
	const title = recipe.title || t("common.untitled");
	return (
		<RecipePhotoCard hash={coverHash(recipe)} title={recipe.title} className={className} style={style}>
			{ingredient && (
				<span className="search-card-chip">
					<IconLeaf className="size-3.5 shrink-0" aria-hidden="true" />
					<span className="sr-only">{t("library.search.fromIngredient", { line: ingredient })}</span>
					<span className="truncate" aria-hidden="true">
						{ingredient}
					</span>
				</span>
			)}
			<span className="photo-caption">
				<span className="text-clamp-2 text-sm font-bold leading-snug">
					<Underlined text={title} q={q} />
				</span>
				{(servings > 0 || minutes > 0) && (
					<span className="flex items-center gap-2 text-xs font-semibold opacity-90">
						{servings > 0 && (
							<span className="flex items-center gap-1">
								<IconUsers className="size-3.5" aria-hidden="true" />
								<span aria-hidden="true">{servings}</span>
								<span className="sr-only">{t("library.recipe.servingsShort", { count: servings })}</span>
							</span>
						)}
						{minutes > 0 && (
							<span className="flex items-center gap-1 truncate">
								<IconClock className="size-3.5 shrink-0" aria-hidden="true" />
								{minutesLabel(minutes)}
							</span>
						)}
					</span>
				)}
			</span>
		</RecipePhotoCard>
	);
}

/** `text` with the first match of the folded query underlined (accents and case don't count) */
export function Underlined({ text, q }: { text: string; q: string }) {
	if (!q) return <>{text}</>;
	// each folded character points back at the original one it came from
	let folded = "";
	const from: number[] = [];
	for (let i = 0; i < text.length; ) {
		const ch = String.fromCodePoint(text.codePointAt(i)!);
		const f = fold(ch);
		for (let k = 0; k < f.length; k++) from.push(i);
		folded += f;
		i += ch.length;
	}
	const at = folded.indexOf(q);
	if (at < 0) return <>{text}</>;
	const start = from[at]!;
	const lastStart = from[at + q.length - 1]!;
	const end = lastStart + String.fromCodePoint(text.codePointAt(lastStart)!).length;
	return (
		<>
			{text.slice(0, start)}
			<span className="search-mark">{text.slice(start, end)}</span>
			{text.slice(end)}
		</>
	);
}
