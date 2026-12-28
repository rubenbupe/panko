import * as React from "react";
import { IconClock, IconLeaf, IconUsers } from "@tabler/icons-react";
import { fold, minutesLabel } from "../core";
import { coverCutout } from "@panko/core/domain";
import { useCardPrefs, useCutoutBusy } from "../data/cutouts";
import { coverHash, servingsOf, totalMinutes, type Recipe } from "../data/recipes";
import { RecipePhotoCard } from "./common";
import { RecipeCardView, useLibraryCards } from "./DesignCard";
import { t } from "../i18n";

/**
 * a search result: the library's card (screens/Recipes.tsx RecipeCard: photo, aura or the chosen design) with the
 * ingredient that matched in a chip at the top; the photo card also underlines the query in the title. Used by the ⌘K
 * palette and the search page, whose grids take the library's grid class (useLibraryCards).
 */
export function SearchPhotoCard({ recipe, ingredient, q, className, style }: { recipe: Recipe; ingredient?: string; q: string; className?: string; style?: React.CSSProperties }) {
	const minutes = totalMinutes(recipe) ?? 0;
	const servings = servingsOf(recipe);
	const title = recipe.title || t("common.untitled");
	const cards = useLibraryCards();
	const prefs = useCardPrefs();
	const busy = useCutoutBusy(recipe.id);
	const chip = ingredient && (
		<span className="search-card-chip">
			<IconLeaf className="size-3.5 shrink-0" aria-hidden="true" />
			<span className="sr-only">{t("library.search.fromIngredient", { line: ingredient })}</span>
			<span className="truncate" aria-hidden="true">
				{ingredient}
			</span>
		</span>
	);
	if (cards.design.kind !== "photo") {
		const cover = coverHash(recipe);
		const cut = prefs.cardPhotos === "cutout" && cover ? coverCutout(recipe) : null;
		return (
			<RecipeCardView
				recipe={{ title: recipe.title, cover, cut, busy, servings, minutes }}
				design={cards.design}
				dark={cards.dark}
				className={className}
				style={style}
				overlay={chip}
			/>
		);
	}
	return (
		<RecipePhotoCard hash={coverHash(recipe)} title={recipe.title} className={className} style={style}>
			{chip}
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
