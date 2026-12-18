package com.panko.core

import com.panko.app.R
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.net.URI

/** Pure import result (the image is a URL; the download happens in the data layer). */
data class ImportedRecipe(
    val title: String,
    val summary: String,
    val imageUrl: String?,
    val servings: Int,
    val prepMinutes: Int,
    val cookMinutes: Int,
    val ingredientsText: String,
    val stepsText: String,
    val sourceUrl: String,
    val sourceName: String?,
    /** One line per item ("Calorías: 320 kcal"). */
    val nutrition: String = "",
    /** Up to 4 additional photos (besides [imageUrl]). */
    val extraImageUrls: List<String> = emptyList(),
    /** The recipe's totalTime (or prep + cook if it doesn't declare it). */
    val totalMinutes: Int = 0,
)

class RecipeNotFoundException : Exception(CoreText.str(R.string.core_recipe_not_found, "No se encontró ninguna receta en esta página"))

/** HTML → JSON-LD → [ImportedRecipe]. No network: testable with fixtures. */
object RecipeImporter {
    private val json = Json { isLenient = true; ignoreUnknownKeys = true }
    private val scriptRegex = Regex(
        "<script[^>]*type\\s*=\\s*[\"']?application/ld\\+json[\"']?[^>]*>(.*?)</script>",
        setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
    )
    private val firstInt = Regex("\\d+")

    fun extractJsonLdBlocks(html: String): List<String> =
        scriptRegex.findAll(html).map { it.groupValues[1].trim() }
            .map { it.removePrefix("<!--").removeSuffix("-->").removePrefix("//<![CDATA[").removeSuffix("//]]>").trim() }
            .filter { it.isNotEmpty() }
            .toList()

    /** @throws RecipeNotFoundException if there's no JSON-LD of type Recipe. */
    fun parse(html: String, url: String): ImportedRecipe {
        for (block in extractJsonLdBlocks(html)) {
            val element = runCatching { json.parseToJsonElement(block) }.getOrNull() ?: continue
            val recipe = findRecipe(element) ?: continue
            return map(recipe, url)
        }
        throw RecipeNotFoundException()
    }

    fun findRecipe(element: JsonElement): JsonObject? = when (element) {
        is JsonArray -> element.firstNotNullOfOrNull { findRecipe(it) }
        is JsonObject -> when {
            isRecipe(element) -> element
            else -> listOfNotNull(element["@graph"], element["mainEntity"]).firstNotNullOfOrNull { findRecipe(it) }
        }
        else -> null
    }

    private fun isRecipe(obj: JsonObject): Boolean {
        fun matches(s: String) = s == "Recipe" || s.endsWith("/Recipe") || s.endsWith(":Recipe")
        return when (val type = obj["@type"]) {
            is JsonPrimitive -> type.isString && matches(type.content)
            is JsonArray -> type.any { it is JsonPrimitive && it.isString && matches(it.content) }
            else -> false
        }
    }

    fun map(obj: JsonObject, url: String): ImportedRecipe {
        val prep = IsoDuration.minutes(string(obj["prepTime"]))
        var cook = IsoDuration.minutes(string(obj["cookTime"]))
        val total = IsoDuration.minutes(string(obj["totalTime"]))
        if (prep == 0 && cook == 0 && total > 0) cook = total

        val ingredients = (obj["recipeIngredient"] ?: obj["ingredients"]).let { el ->
            when (el) {
                is JsonArray -> el.mapNotNull { string(it) }.map { Html.toPlainText(it) }.filter { it.isNotEmpty() }
                is JsonPrimitive -> string(el)?.let { Html.toPlainLines(it) } ?: emptyList()
                else -> emptyList()
            }
        }
        val steps = mutableListOf<String>()
        collectSteps(obj["recipeInstructions"], steps)

        val images = imageUrls(obj["image"])
        return ImportedRecipe(
            title = string(obj["name"])?.let { Html.toPlainText(it) } ?: "",
            summary = string(obj["description"])?.let { Html.toPlainText(it) } ?: "",
            imageUrl = images.firstOrNull(),
            servings = firstInteger(obj["recipeYield"]) ?: 0,
            prepMinutes = prep,
            cookMinutes = cook,
            ingredientsText = ingredients.joinToString("\n"),
            stepsText = steps.joinToString("\n"),
            sourceUrl = url,
            sourceName = sourceName(url),
            nutrition = nutrition(obj["nutrition"]),
            extraImageUrls = extraImages(images),
            totalMinutes = if (total > 0) total else prep + cook,
        )
    }

    /** schema.org key → lexicon nutrition field whose label is written (sodium is written as salt). */
    private val nutritionFields = listOf(
        "calories" to "calories",
        "fatContent" to "fat",
        "saturatedFatContent" to "saturatedFat",
        "carbohydrateContent" to "carbs",
        "sugarContent" to "sugar",
        "fiberContent" to "fiber",
        "proteinContent" to "protein",
        "sodiumContent" to "salt",
    )

    /**
     * NutritionInformation → "Calorías: 320 kcal\nGrasas: 12 g…" (order from the SPEC; labels from the lexicon of the
     * default language, es).
     */
    fun nutrition(el: JsonElement?): String {
        val obj = when (el) {
            is JsonObject -> el
            is JsonArray -> el.firstOrNull { it is JsonObject } as? JsonObject
            else -> null
        } ?: return ""
        return nutritionFields.mapNotNull { (key, field) ->
            val label = Lexicon.nutritionLabel(field, Lexicon.defaultLanguage)
            string(obj[key])?.let { Html.toPlainText(it) }?.takeIf { it.isNotEmpty() }?.let { "$label: $it" }
        }.joinToString("\n")
    }

    /** Every image URL in order (string | [string] | {url} | [{url}]), without repeats. */
    fun imageUrls(el: JsonElement?): List<String> {
        val out = mutableListOf<String>()
        fun collect(e: JsonElement?) {
            when (e) {
                is JsonPrimitive -> string(e)?.trim()?.takeIf { it.isNotBlank() }?.let { out += it }
                is JsonArray -> e.forEach { collect(it) }
                is JsonObject -> (imageUrl(e["url"]) ?: imageUrl(e["contentUrl"]))?.let { out += it.trim() }
                else -> Unit
            }
        }
        collect(el)
        return out.distinct()
    }

    /**
     * Additional photos: up to 4 after the main one. Those that are just another crop/size of the
     * same photo are dropped (e.g. tortilla-1x1.jpg / tortilla-16x9.jpg), comparing the name without digits.
     */
    private fun extraImages(all: List<String>): List<String> {
        fun key(u: String) = u.substringBefore('?').substringAfterLast('/').replace(Regex("[0-9]+"), "")
        val seen = mutableSetOf<String>()
        return all.filter { seen.add(key(it)) }.drop(1).take(4)
    }

    fun sourceName(url: String): String? =
        runCatching { URI(url.trim()).host }.getOrNull()?.lowercase()?.removePrefix("www.")

    private fun string(el: JsonElement?): String? = when (el) {
        is JsonPrimitive -> if (el.isString) el.content else el.content.takeIf { it != "null" }
        is JsonArray -> el.firstNotNullOfOrNull { string(it) }
        else -> null
    }

    private fun imageUrl(el: JsonElement?): String? = when (el) {
        is JsonPrimitive -> string(el)?.takeIf { it.isNotBlank() }
        is JsonArray -> el.firstNotNullOfOrNull { imageUrl(it) }
        is JsonObject -> imageUrl(el["url"]) ?: imageUrl(el["contentUrl"])
        else -> null
    }

    private fun firstInteger(el: JsonElement?): Int? = when (el) {
        is JsonPrimitive -> firstInt.find(el.content)?.value?.toIntOrNull()
        is JsonArray -> el.firstNotNullOfOrNull { firstInteger(it) }
        else -> null
    }

    private fun collectSteps(el: JsonElement?, out: MutableList<String>) {
        when (el) {
            is JsonPrimitive -> string(el)?.let { out += Html.toPlainLines(it) }
            is JsonArray -> el.forEach { collectSteps(it, out) }
            is JsonObject -> {
                val type = string(el["@type"]) ?: ""
                val items = el["itemListElement"]
                if (type == "HowToSection" || (items != null && el["text"] == null)) {
                    val name = string(el["name"])?.let { Html.toPlainText(it) }?.trimEnd(':')?.trim()
                    if (!name.isNullOrEmpty()) out += "$name:"
                    collectSteps(items, out)
                } else {
                    val text = string(el["text"]) ?: string(el["name"])
                    text?.let { Html.toPlainText(it) }?.takeIf { it.isNotEmpty() }?.let { out += it }
                }
            }
            else -> Unit
        }
    }
}
