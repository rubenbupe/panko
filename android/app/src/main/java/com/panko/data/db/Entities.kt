package com.panko.data.db

import androidx.room3.ColumnInfo
import androidx.room3.Entity
import androidx.room3.Index
import androidx.room3.PrimaryKey

/*
 * Flat records (no relations) ready for sync:
 * - updatedAt: epoch ms, updated on every local change.
 * - deleted: tombstone; the UI never shows deleted = true.
 * - dirty: local only, change pending upload.
 */

@Entity(tableName = "recipes", indices = [Index("spaceId"), Index("dirty")])
data class RecipeEntity(
    @PrimaryKey val id: String,
    val title: String = "",
    val summary: String = "",
    val sourceUrl: String? = null,
    val sourceName: String? = null,
    /** Hex sha256 of the JPEG in filesDir/images/<id>.jpg; null = no image. */
    val imageHash: String? = null,
    val servings: Int = 0,
    val prepMinutes: Int = 0,
    val cookMinutes: Int = 0,
    val ingredientsText: String = "",
    val stepsText: String = "",
    val notes: String = "",
    val rating: Int = 0,
    val isFavorite: Boolean = false,
    val collectionIds: List<String> = emptyList(),
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val deleted: Boolean = false,
    val dirty: Boolean = false,
    /** Free text, one line per item ("Calorías: 320 kcal"). */
    @ColumnInfo(defaultValue = "''") val nutrition: String = "",
    @ColumnInfo(defaultValue = "'[]'") val tagIds: List<String> = emptyList(),
    /** Additional photos: sha256 of filesDir/images/<hash>.jpg. */
    @ColumnInfo(defaultValue = "'[]'") val extraImageHashes: List<String> = emptyList(),
    /** LOCAL ONLY: not synced and doesn't touch updatedAt/dirty ("Recently viewed"). */
    val lastViewedAt: Long? = null,
    /** The record's space (null = local only). Assigned by sync (SyncEngine). */
    val spaceId: String? = null,
    /** Record field `cutouts` (cutout cards, docs/ARCHITECTURE.md §4.6) as JSON; "" = none. See [com.panko.core.Cutout]. */
    @ColumnInfo(defaultValue = "''") val cutouts: String = "",
)

/** Extension (not a property) so Room doesn't treat it as a column. */
fun RecipeEntity.totalMinutes(): Int = prepMinutes + cookMinutes

@Entity(tableName = "collections", indices = [Index("spaceId"), Index("dirty")])
data class CollectionEntity(
    @PrimaryKey val id: String,
    val name: String = "",
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val deleted: Boolean = false,
    val dirty: Boolean = false,
    /** The record's space (null = local only). Assigned by sync (SyncEngine). */
    val spaceId: String? = null,
)

@Entity(tableName = "meal_plan", indices = [Index("spaceId"), Index("day"), Index("dirty")])
data class MealPlanEntryEntity(
    @PrimaryKey val id: String,
    /** "yyyy-MM-dd" */
    val day: String = "",
    /** A built-in section key (breakfast…snack), a custom `mealSection` id, or null (no section). AR §4.5 */
    val meal: String? = null,
    val recipeId: String? = null,
    val title: String = "",
    val servings: Int = 0,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val deleted: Boolean = false,
    val dirty: Boolean = false,
    /** recipe | note */
    @ColumnInfo(defaultValue = "'recipe'") val kind: String = MealKinds.RECIPE,
    @ColumnInfo(defaultValue = "0") val sortIndex: Int = 0,
    /** The record's space (null = local only). Assigned by sync (SyncEngine). */
    val spaceId: String? = null,
)

object MealKinds {
    const val RECIPE = "recipe"
    const val NOTE = "note"
}

/** Color tag. color = palette key (red|orange|yellow|green|teal|blue|indigo|purple|pink|gray). */
@Entity(tableName = "tags", indices = [Index("spaceId"), Index("dirty")])
data class TagEntity(
    @PrimaryKey val id: String,
    val name: String = "",
    val color: String = "blue",
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val deleted: Boolean = false,
    val dirty: Boolean = false,
    /** The record's space (null = local only). Assigned by sync (SyncEngine). */
    val spaceId: String? = null,
)

/** Discover RSS/Atom source (posts aren't synced). */
@Entity(tableName = "feeds", indices = [Index("spaceId"), Index("dirty")])
data class FeedEntity(
    @PrimaryKey val id: String,
    val url: String = "",
    val title: String = "",
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val deleted: Boolean = false,
    val dirty: Boolean = false,
    /** The record's space (null = local only). Assigned by sync (SyncEngine). */
    val spaceId: String? = null,
)

@Entity(tableName = "shopping_items", indices = [Index("spaceId"), Index("dirty")])
data class ShoppingItemEntity(
    @PrimaryKey val id: String,
    val name: String = "",
    val quantity: Double? = null,
    val unit: String? = null,
    val category: String = "other",
    val isChecked: Boolean = false,
    /** Legacy single recipe (= the first of [recipes]); older clients read only this. */
    val recipeTitle: String? = null,
    /**
     * JSON `[{id, title}]`: the recipes the item is for (docs/ARCHITECTURE.md §4.2). null = not known yet (rows from
     * before the column: sync keeps the stored value and [recipeRefs] falls back to [recipeTitle]).
     */
    val recipes: String? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val deleted: Boolean = false,
    val dirty: Boolean = false,
    /** The record's space (null = local only). Assigned by sync (SyncEngine). */
    val spaceId: String? = null,
)

/**
 * Meal plan sections (docs/ARCHITECTURE.md §4.5). [current] is the active space's resolved list, kept up to date by
 * [com.panko.data.MealSectionRepository]; entries whose section is missing or deleted show under "No section".
 */
object Meals {
    val all = com.panko.sync.MealSections.BUILTIN
    @Volatile var current: List<com.panko.sync.MealSection> = com.panko.sync.MealSections.resolve(emptyList())

    /** The localized default name of a built-in section. */
    fun defaultLabel(key: String?): String = when (key) {
        "breakfast" -> com.panko.i18n.AppLocale.strOr(com.panko.app.R.string.meal_breakfast, "Desayuno")
        "lunch" -> com.panko.i18n.AppLocale.strOr(com.panko.app.R.string.meal_lunch, "Comida")
        "dinner" -> com.panko.i18n.AppLocale.strOr(com.panko.app.R.string.meal_dinner, "Cena")
        "dessert" -> com.panko.i18n.AppLocale.strOr(com.panko.app.R.string.meal_dessert, "Postre")
        "snack" -> com.panko.i18n.AppLocale.strOr(com.panko.app.R.string.meal_snack, "Snack")
        else -> ""
    }

    /** A section's name: the user's, or the localized default of a built-in. */
    fun name(s: com.panko.sync.MealSection): String = s.title ?: defaultLabel(s.builtin)

    /** The name of the section an entry's `meal` shows under; "" for no section (or a missing/deleted one). */
    fun label(meal: String?, sections: List<com.panko.sync.MealSection> = current): String =
        com.panko.sync.MealSections.sectionOf(sections, meal)?.let(::name).orEmpty()

    /** An entry's `meal` as shown: the ref of a live section, or null. */
    fun effective(meal: String?, sections: List<com.panko.sync.MealSection> = current): String? =
        com.panko.sync.MealSections.effective(sections, meal)

    /** The default section for a recipe added without choosing one: dinner if it still exists, else none. */
    fun default(sections: List<com.panko.sync.MealSection> = current): String? = effective("dinner", sections)

    /** No section (null, or a missing/deleted one) goes first, then the sections in order. */
    fun order(meal: String?, sections: List<com.panko.sync.MealSection> = current): Int {
        val ref = effective(meal, sections) ?: return -1
        return sections.indexOfFirst { it.ref == ref }
    }
}

/** The recipes the item is for ([ShoppingItemEntity.recipes], or the legacy title for rows from before it). */
val ShoppingItemEntity.recipeRefs: List<com.panko.sync.ShoppingRecipeRef>
    get() = com.panko.sync.ShoppingRecipes.effective(com.panko.sync.ShoppingRecipes.decode(recipes), null, recipeTitle)

/** Sets [ShoppingItemEntity.recipes] and the legacy title (its first entry). */
fun ShoppingItemEntity.withRecipes(list: List<com.panko.sync.ShoppingRecipeRef>): ShoppingItemEntity =
    copy(recipes = com.panko.sync.ShoppingRecipes.encode(list), recipeTitle = list.firstOrNull()?.title)
