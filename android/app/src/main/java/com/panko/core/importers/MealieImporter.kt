package com.panko.core.importers

import com.panko.core.importers.ImportRules.number
import com.panko.core.importers.ImportRules.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Mealie v1–v3 (docs/IMPORTERS.md §9): export / download / API JSON (snake_case or camelCase) and backup
 * (`database.json`). The backup is translated to the same shape as the export JSON and mapped the same way.
 */
object MealieImporter {
    private val photoNames = listOf("original", "min-original", "tiny-original")
    private val photoExts = listOf("webp", "jpg", "jpeg", "png")

    /** First present (non-null) field among the aliases. */
    private fun JsonObject.g(vararg keys: String): JsonElement? = keys.firstNotNullOfOrNull { k -> this[k]?.takeIf { it !is JsonNull } }

    private fun JsonObject.s(vararg keys: String): String? = string(g(*keys))

    /** A recipe's photo: the first one that exists among original / min-original / tiny-original in the given folders. */
    fun findPhoto(zip: ZipSource, dirs: List<String>): PhotoSource? {
        for (name in photoNames) for (dir in dirs) for (ext in photoExts) {
            val path = "$dir$name.$ext"
            if (zip.has(path)) return PhotoSource { zip.readOrNull(path) }
        }
        return null
    }

    /** Folders to look for an export JSON's photo in: `<dir>/images/` and `<dir>/`. */
    fun photoDirsForJson(entry: String): List<String> {
        val dir = if (entry.contains('/')) entry.substringBeforeLast('/') + "/" else ""
        return listOf("${dir}images/", dir)
    }

    fun map(
        o: JsonObject,
        ids: ImportRules.IdAllocator,
        photo: PhotoSource? = null,
        disableAmount: Boolean = false,
        favorite: Boolean = false,
        userRating: Double? = null,
    ): ArchiveRecipe {
        val title = ImportRules.oneLine(o.s("name"))
        val src = ImportRules.source(listOf(o.s("org_url", "orgURL", "orgUrl")), null)

        val servings = ImportRules.roundServings(number(o.g("recipe_servings", "recipeServings")))
            ?: ImportRules.roundServings(number(o.g("recipe_yield_quantity", "recipeYieldQuantity")))
            ?: ImportRules.parseServingsText(o.g("recipe_yield", "recipeYield"))

        fun seconds(vararg keys: String): Int? = number(o.g(*keys))?.takeIf { it > 0 }?.let { (it / 60).toInt() }
        val prepText = o.s("prep_time", "prepTime")
        val cookText = o.s("perform_time", "performTime")?.takeIf { it.isNotBlank() } ?: o.s("cook_time", "cookTime")
        val totalText = o.s("total_time", "totalTime")
        val (prep, cook) = ImportRules.recipeTimes(
            seconds("prep_time_seconds", "prepTimeSeconds") ?: ImportRules.parseDurationText(prepText),
            seconds("perform_time_seconds", "performTimeSeconds") ?: ImportRules.parseDurationText(cookText),
            seconds("total_time_seconds", "totalTimeSeconds") ?: ImportRules.parseDurationText(totalText),
        )

        val tagNames = listOf(o.g("recipe_category", "recipeCategory"), o.g("tags")).flatMap { el ->
            (el as? JsonArray)?.map { (it as? JsonObject)?.let { t -> string(t["name"]) } ?: string(it) } ?: emptyList()
        }

        val settings = o.g("settings") as? JsonObject
        val disableAll = disableAmount || ImportRules.truthy(settings?.g("disable_amount", "disableAmount"))
        val ingredients = mutableListOf<String>()
        (o.g("recipe_ingredient", "recipeIngredient") as? JsonArray)?.forEach { el ->
            when (el) {
                is JsonObject -> ingredientLines(el, disableAll, ingredients)
                is JsonPrimitive -> ImportRules.cleanIngredientLine(string(el))?.let { ingredients += it }
                else -> Unit
            }
        }
        val steps = mutableListOf<String>()
        (o.g("recipe_instructions", "recipeInstructions") as? JsonArray)?.forEach { el ->
            when (el) {
                is JsonObject -> {
                    ImportRules.header(string(el["title"]))?.let { steps += it }
                    ImportRules.cleanStepLine(string(el["text"]))?.let { steps += it }
                }
                is JsonPrimitive -> ImportRules.cleanStepLine(string(el))?.let { steps += it }
                else -> Unit
            }
        }
        val notes = (o.g("notes") as? JsonArray)?.mapNotNull { el ->
            val n = el as? JsonObject ?: return@mapNotNull null
            listOfNotNull(string(n["title"])?.trim(), string(n["text"])?.let(ImportRules::multiline))
                .filter { it.isNotEmpty() }.joinToString("\n").ifEmpty { null }
        }?.joinToString("\n\n") ?: ""

        val nutritionObj = o.g("nutrition") as? JsonObject
        val nutrition = nutritionObj?.let { n ->
            ImportRules.nutritionLines(
                ImportRules.nutritionFields.filter { it[2] != null }.map { f ->
                    f[0]!! to (ImportRules.nutritionValue(n[f[2]!!], html = false) ?: ImportRules.nutritionValue(n[f[1]!!], html = false))
                },
            )
        } ?: ""

        val ownRating = ImportRules.rating(o.g("rating"))
        val createdAt = ImportRules.parseDate(o.s("created_at", "createdAt")) ?: ImportRules.parseDate(o.s("date_added", "dateAdded"))

        return ArchiveRecipe(
            id = ids.id(o.s("id"), null, title, src.url),
            title = title,
            summary = ImportRules.multiline(o.s("description")),
            servings = servings,
            prepMinutes = prep,
            cookMinutes = cook,
            sourceUrl = src.url,
            sourceName = src.name,
            notes = notes,
            nutrition = nutrition,
            rating = if (ownRating > 0) ownRating else ImportRules.rating(userRating),
            isFavorite = favorite,
            tags = ImportRules.dedupeTags(tagNames),
            ingredientsText = ingredients.joinToString("\n"),
            stepsText = steps.joinToString("\n"),
            createdAt = createdAt,
            photos = listOfNotNull(photo),
        )
    }

    /** §9.3: ingredient → optional header + line. */
    private fun ingredientLines(ing: JsonObject, disableAll: Boolean, out: MutableList<String>) {
        ImportRules.header(string(ing["title"]))?.let { out += it }
        val food = ing["food"] as? JsonObject
        val unit = ing["unit"] as? JsonObject
        val disabled = disableAll || ImportRules.truthy(ing.g("disable_amount", "disableAmount"))
        val note = ImportRules.oneLine(string(ing["note"]))
        val line: String
        if (disabled || (food == null && unit == null)) {
            val referenced = (ing.g("referenced_recipe", "referencedRecipe") as? JsonObject)?.let { string(it["name"]) }
            line = listOf(note, ing.s("display"), ing.s("original_text", "originalText"), referenced)
                .map { ImportRules.oneLine(it) }.firstOrNull { it.isNotEmpty() } ?: return
        } else {
            val q = number(ing["quantity"]) ?: 0.0
            val parts = mutableListOf<String>()
            if (q > 0) parts += ImportRules.quantityText(q)
            unit?.let { u ->
                val useAbbr = ImportRules.truthy(u.g("use_abbreviation", "useAbbreviation"))
                val abbr = ImportRules.oneLine(u.s("abbreviation"))
                val pluralAbbr = ImportRules.oneLine(u.s("plural_abbreviation", "pluralAbbreviation"))
                val name = ImportRules.oneLine(u.s("name"))
                val pluralName = ImportRules.oneLine(u.s("plural_name", "pluralName"))
                val text = if (useAbbr && abbr.isNotEmpty()) {
                    if (q > 1 && pluralAbbr.isNotEmpty()) pluralAbbr else abbr
                } else {
                    if (q > 1 && pluralName.isNotEmpty()) pluralName else name
                }
                if (text.isNotEmpty()) parts += text
            }
            val foodName = food?.let { f ->
                val name = ImportRules.oneLine(f.s("name"))
                val plural = ImportRules.oneLine(f.s("plural_name", "pluralName"))
                (if (q > 1 && plural.isNotEmpty()) plural else name).ifEmpty { null }
            }
            foodName?.let { parts += it }
            var text = parts.joinToString(" ")
            if (note.isNotEmpty()) text = when {
                text.isEmpty() -> note
                foodName != null -> "$text, $note"
                else -> "$text $note"
            }
            line = text
        }
        ImportRules.cleanIngredientLine(line)?.let { out += it }
    }

    // ── Backup ──

    /** A recipe from the backup, already translated to the export JSON shape. */
    class BackupRecipe(val json: JsonObject, val idKey: String, val disableAmount: Boolean, val favorite: Boolean, val userRating: Double?)

    /** `database.json` → recipes (all of the backup's, in order). The other tables aren't kept. */
    fun backupRecipes(db: JsonObject): List<BackupRecipe> {
        fun table(name: String): List<JsonObject> = (db[name] as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()
        fun key(el: JsonElement?) = ImportRules.idKey(string(el))
        fun pos(o: JsonObject) = number(o["position"]) ?: 0.0

        val units = table("ingredient_units").associateBy { key(it["id"]) }
        val foods = table("ingredient_foods").associateBy { key(it["id"]) }
        val recipes = table("recipes")
        val recipeNames = recipes.associate { key(it["id"]) to string(it["name"]) }
        val ingredients = table("recipes_ingredients").groupBy { key(it["recipe_id"]) }
        val instructions = table("recipe_instructions").groupBy { key(it["recipe_id"]) }
        val tagsById = table("tags").associateBy { key(it["id"]) }
        val catsById = table("categories").associateBy { key(it["id"]) }
        val recipeTags = table("recipes_to_tags").groupBy { key(it["recipe_id"]) }
        val recipeCats = table("recipes_to_categories").groupBy { key(it["recipe_id"]) }
        val notes = table("notes").groupBy { key(it["recipe_id"]) }
        val nutrition = table("recipe_nutrition").associateBy { key(it["recipe_id"]) }
        val settings = table("recipe_settings").associateBy { key(it["recipe_id"]) }
        val userRows = table("users_to_recipes").groupBy { key(it["recipe_id"]) }
        val favorites = table("users_to_favorites").map { key(it["recipe_id"]) }.toHashSet()

        return recipes.map { row ->
            val k = key(row["id"])
            val ing = (ingredients[k] ?: emptyList()).sortedBy(::pos).map { r ->
                val m = LinkedHashMap<String, JsonElement>()
                r["title"]?.let { m["title"] = it }
                r["note"]?.let { m["note"] = it }
                r["quantity"]?.let { m["quantity"] = it }
                r["original_text"]?.let { m["original_text"] = it }
                units[key(r["unit_id"])]?.takeIf { string(r["unit_id"]) != null }?.let { m["unit"] = it }
                foods[key(r["food_id"])]?.takeIf { string(r["food_id"]) != null }?.let { m["food"] = it }
                string(r["referenced_recipe_id"])?.let { ref ->
                    recipeNames[ImportRules.idKey(ref)]?.let { m["referenced_recipe"] = JsonObject(mapOf("name" to JsonPrimitive(it))) }
                }
                JsonObject(m)
            }
            val steps = (instructions[k] ?: emptyList()).sortedBy(::pos)
            fun names(links: List<JsonObject>?, field: String, byId: Map<String, JsonObject>) =
                JsonArray((links ?: emptyList()).mapNotNull { byId[key(it[field])]?.let { t -> JsonObject(mapOf("name" to (t["name"] ?: JsonNull))) } })
            val json = JsonObject(
                row + mapOf(
                    "recipe_ingredient" to JsonArray(ing),
                    "recipe_instructions" to JsonArray(steps),
                    "recipe_category" to names(recipeCats[k], "category_id", catsById),
                    "tags" to names(recipeTags[k], "tag_id", tagsById),
                    "notes" to JsonArray(notes[k] ?: emptyList()),
                    "nutrition" to (nutrition[k] ?: JsonNull),
                ),
            )
            val users = userRows[k] ?: emptyList()
            val ratings = users.mapNotNull { number(it["rating"]) }.filter { it > 0 }
            BackupRecipe(
                json = json,
                idKey = k,
                disableAmount = ImportRules.truthy(settings[k]?.get("disable_amount")),
                favorite = k in favorites || users.any { ImportRules.truthy(it["is_favorite"]) },
                userRating = if (ratings.isEmpty()) null else ratings.average(),
            )
        }
    }

    /** Photo folders of a backup recipe: `data/recipes/<id>/images/` with and without hyphens. */
    fun backupPhotoDirs(base: String, rawId: String?): List<String> {
        val dashed = ImportRules.sourceUuid(rawId) ?: rawId?.trim() ?: return emptyList()
        val hex = dashed.replace("-", "")
        return listOf("${base}data/recipes/$dashed/images/", "${base}data/recipes/$hex/images/").distinct()
    }
}
