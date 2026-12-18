/** folders, tags and library counters for the active space */
import * as React from "react";
import { fold, type TagColor } from "../core";
import { create, remove, restore, update, useRecords, type Rec } from "./store";
import { toast } from "@panko/ui/react";
import { compareText, t } from "../i18n";

export type Collection = Rec<"collection">;
export type Tag = Rec<"tag">;

const byName = (a: { name: string }, b: { name: string }) => compareText(fold(a.name), fold(b.name));

export function useCollections(): Collection[] {
	const all = useRecords("collection");
	return React.useMemo(() => [...all].sort((a, b) => a.sortIndex - b.sortIndex || byName(a, b)), [all]);
}

export function useTags(): Tag[] {
	const all = useRecords("tag");
	return React.useMemo(() => [...all].sort(byName), [all]);
}

export type LibraryCounts = { all: number; unsorted: number; byCollection: Map<string, number>; byTag: Map<string, number> };

export function useLibraryCounts(): LibraryCounts {
	const recipes = useRecords("recipe");
	const collections = useRecords("collection");
	return React.useMemo(() => {
		const known = new Set(collections.map((c) => c.id));
		const byCollection = new Map<string, number>();
		const byTag = new Map<string, number>();
		let unsorted = 0;
		for (const r of recipes) {
			const inFolders = r.collectionIds.filter((id) => known.has(id));
			if (!inFolders.length) unsorted++;
			for (const id of inFolders) byCollection.set(id, (byCollection.get(id) ?? 0) + 1);
			for (const id of r.tagIds) byTag.set(id, (byTag.get(id) ?? 0) + 1);
		}
		return { all: recipes.length, unsorted, byCollection, byTag };
	}, [recipes, collections]);
}

export async function createCollection(name: string): Promise<string> {
	return create("collection", { name: name.trim().slice(0, 100), sortIndex: 0 });
}
export const renameCollection = (id: string, name: string) => update("collection", id, { name: name.trim().slice(0, 100) });
export async function deleteCollection(c: Collection) {
	await remove("collection", c.id);
	toast(t("library.folder.deleted", { name: c.name }), { description: t("library.folder.deletedHint"), action: { label: t("common.undo"), onClick: () => void restore("collection", c.id) } });
}

export async function createTag(name: string, color: TagColor = "blue"): Promise<string> {
	return create("tag", { name: name.trim().slice(0, 60), color });
}
export const updateTag = (id: string, fields: { name?: string; color?: TagColor }) => update("tag", id, fields);
export async function deleteTag(tag: Tag) {
	await remove("tag", tag.id);
	toast(t("library.tag.deleted", { name: tag.name }), { action: { label: t("common.undo"), onClick: () => void restore("tag", tag.id) } });
}

const TAG_COLOR_IDS: TagColor[] = ["red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray"];
/** tag colors with their name in the current language */
export const tagColors = (): { id: TagColor; label: string }[] => TAG_COLOR_IDS.map((id) => ({ id, label: t(`library.tagColor.${id}`) }));
