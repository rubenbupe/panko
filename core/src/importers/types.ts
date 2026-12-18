import type { TagColor } from "./rules";

/**
 * Recipe read from another app's export, with Panko's fields (docs/IMPORTERS.md §4.1: `ImportedRecipe`).
 * `importArchive` always fills in `id`; per-format readers leave it null if the source has no id (§4.4 step 3).
 */
export interface ArchiveRecipe {
  format: ArchiveFormat;
  /** Lowercase UUID (native or UUIDv5 with NS_IMPORT). */
  id: string | null;
  title: string;
  summary: string;
  servings: number;
  prepMinutes: number;
  cookMinutes: number;
  sourceURL: string | null;
  sourceName: string | null;
  notes: string;
  nutrition: string;
  isFavorite: boolean;
  rating: number;
  createdAt: number | null;
  tags: { name: string; color: TagColor }[];
  /** Named folders from the source (Recipe Keeper only). */
  folders: string[];
  ingredientsText: string;
  stepsText: string;
  /** Photos as bytes, in order (the first is the main one); `archiveImages` filters out non-images. */
  images: Uint8Array[];
}

export type ImportedRecipe = ArchiveRecipe;

/** Values of `detectFormat` (§4.2). */
export type ArchiveFormat = "crouton" | "paprika" | "mela" | "recipekeeper" | "schemaorg" | "mealie";
