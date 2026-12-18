package com.panko.core.importers

import com.panko.core.RecipeImporter
import com.panko.core.importers.ImportRules.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Generic schema.org (docs/IMPORTERS.md §8): JSON-LD in `.json`/`.html` (every recipe, depth-first and in order),
 * microdata if the HTML has no JSON-LD, and `.zip` of `.json` (Nextcloud Cookbook). Never downloads images by URL.
 */
object SchemaOrgArchiveImporter {
    /** Recipes of a JSON (object, array, `@graph`, nested). */
    fun recipesIn(root: JsonElement): List<JsonObject> {
        val out = mutableListOf<JsonObject>()
        fun walk(el: JsonElement?) {
            when (el) {
                is JsonArray -> el.forEach(::walk)
                is JsonObject -> if (isRecipe(el)) out += el else el.values.forEach(::walk)
                else -> Unit
            }
        }
        walk(root)
        return out
    }

    private fun typeMatches(s: String) = s == "Recipe" || s.endsWith("/Recipe") || s.endsWith(":Recipe")

    fun isRecipe(o: JsonObject): Boolean = when (val t = o["@type"]) {
        is JsonPrimitive -> t !is JsonNull && typeMatches(t.content.trim())
        is JsonArray -> t.any { it is JsonPrimitive && it !is JsonNull && typeMatches(it.content.trim()) }
        // No @type (detection C6): an object with schema.org ingredients or instructions.
        null -> o.containsKey("recipeIngredient") || o.containsKey("recipeInstructions")
        else -> false
    }

    /** Recipes of an HTML: JSON-LD and, if none, `itemtype=…schema.org/Recipe` microdata. */
    fun recipesInHtml(html: String): List<JsonObject> {
        val fromLd = RecipeImporter.extractJsonLdBlocks(html).flatMap { block ->
            FormatDetector.parseJson(block)?.let(::recipesIn) ?: emptyList()
        }
        if (fromLd.isNotEmpty()) return fromLd
        return Microdata.recipes(html)
    }

    fun map(o: JsonObject, ids: ImportRules.IdAllocator, extraPhotos: List<PhotoSource> = emptyList()): ArchiveRecipe {
        val title = ImportRules.cleanHtml(string(first(o["name"])) ?: string(first(o["headline"])))
        val src = ImportRules.source(listOf(urlOf(o["url"]), urlOf(o["mainEntityOfPage"])), publisherName(o["publisher"]))
        val (prep, cook) = ImportRules.recipeTimes(string(first(o["prepTime"])), string(first(o["cookTime"])), string(first(o["totalTime"])))

        val ingredients = mutableListOf<String>()
        when (val ing = o["recipeIngredient"] ?: o["ingredients"]) {
            is JsonArray -> ing.forEach { el -> string(el)?.let { ingredients += ImportRules.lines(ImportRules.cleanHtmlLines(it), step = false) } }
            is JsonPrimitive -> string(ing)?.let { ingredients += ImportRules.lines(ImportRules.cleanHtmlLines(it), step = false) }
            else -> Unit
        }
        val steps = mutableListOf<String>()
        collectSteps(o["recipeInstructions"], steps)

        val tagNames = listOf("recipeCategory", "recipeCuisine", "keywords").flatMap { tagValues(o[it]) }
        val nutritionObj = when (val n = o["nutrition"]) {
            is JsonObject -> n
            is JsonArray -> n.firstOrNull { it is JsonObject } as? JsonObject
            else -> null
        }
        val nutrition = nutritionObj?.let { n ->
            ImportRules.nutritionLines(ImportRules.nutritionFields.map { f -> f[0]!! to ImportRules.nutritionValue(n[f[1]!!], html = true) })
        } ?: ""

        val photos = extraPhotos + dataUris(o["image"]).map { d -> PhotoSource { ImportRules.decodeBase64(d) } }
        val nativeUuid = listOf(idValue(o["@id"]), idValue(o["identifier"])).firstNotNullOfOrNull { ImportRules.sourceUuid(it) }

        return ArchiveRecipe(
            id = ids.id(nativeUuid, null, title, src.url),
            title = title,
            summary = ImportRules.cleanHtml(string(first(o["description"]))),
            servings = ImportRules.parseServingsText(o["recipeYield"]),
            prepMinutes = prep,
            cookMinutes = cook,
            sourceUrl = src.url,
            sourceName = src.name,
            nutrition = nutrition,
            tags = ImportRules.dedupeTags(tagNames),
            ingredientsText = ingredients.joinToString("\n"),
            stepsText = steps.joinToString("\n"),
            createdAt = ImportRules.parseDate(string(first(o["dateCreated"]))),
            photos = photos.take(ImportRules.MAX_PHOTOS),
        )
    }

    private fun first(el: JsonElement?): JsonElement? = if (el is JsonArray) el.firstOrNull() else el

    private fun urlOf(el: JsonElement?): String? = when (el) {
        is JsonPrimitive -> string(el)
        is JsonObject -> string(el["@id"]) ?: string(el["url"])
        is JsonArray -> el.firstNotNullOfOrNull { urlOf(it) }
        else -> null
    }

    private fun publisherName(el: JsonElement?): String? = when (el) {
        is JsonPrimitive -> string(el)
        is JsonObject -> string(el["name"])
        is JsonArray -> el.firstNotNullOfOrNull { publisherName(it) }
        else -> null
    }?.let { ImportRules.cleanHtml(it) }

    private fun idValue(el: JsonElement?): String? = when (el) {
        is JsonPrimitive -> if (el.isString) el.content else null
        is JsonObject -> string(el["value"])
        is JsonArray -> el.firstNotNullOfOrNull { idValue(it) }
        else -> null
    }

    private fun tagValues(el: JsonElement?): List<String> = when (el) {
        is JsonPrimitive -> string(el)?.split(',')?.map { ImportRules.cleanHtml(it) } ?: emptyList()
        is JsonArray -> el.flatMap { tagValues(it) }
        else -> emptyList()
    }

    /** Only `data:image/…;base64,` URIs. */
    private fun dataUris(el: JsonElement?): List<String> {
        val out = mutableListOf<String>()
        fun collect(e: JsonElement?) {
            when (e) {
                is JsonPrimitive -> string(e)?.trim()?.let { if (it.startsWith("data:image/", ignoreCase = true) && it.contains(";base64,")) out += it }
                is JsonArray -> e.forEach(::collect)
                is JsonObject -> { collect(e["url"]); collect(e["contentUrl"]) }
                else -> Unit
            }
        }
        collect(el)
        return out
    }

    private fun typeOf(o: JsonObject): String = when (val t = o["@type"]) {
        is JsonPrimitive -> t.content
        is JsonArray -> t.firstOrNull()?.let { (it as? JsonPrimitive)?.content } ?: ""
        else -> ""
    }.substringAfterLast('/').substringAfterLast(':')

    private fun collectSteps(el: JsonElement?, out: MutableList<String>) {
        when (el) {
            is JsonPrimitive -> string(el)?.let { out += ImportRules.lines(ImportRules.cleanHtmlLines(it), step = true) }
            is JsonArray -> el.forEach { collectSteps(it, out) }
            is JsonObject -> {
                val type = typeOf(el)
                val items = el["itemListElement"]
                when {
                    type == "HowToSection" || (items != null && el["text"] == null && type != "ItemList") -> {
                        ImportRules.header(ImportRules.cleanHtml(string(el["name"])))?.let { out += it }
                        collectSteps(items, out)
                    }
                    type == "ItemList" -> collectSteps(items, out)
                    else -> {
                        val text = string(el["text"])?.takeIf { it.isNotBlank() } ?: string(el["name"])
                        text?.let { ImportRules.cleanStepLine(ImportRules.cleanHtml(it)) }?.let { out += it }
                    }
                }
            }
            else -> Unit
        }
    }

    /** `itemtype=…schema.org/Recipe` microdata → objects with schema.org keys (text). */
    object Microdata {
        private val recipeType = Regex("https?://schema\\.org/Recipe\\b", RegexOption.IGNORE_CASE)
        private val listProps = setOf("recipeIngredient", "ingredients", "recipeInstructions", "recipeCategory", "recipeCuisine", "keywords", "image")

        fun recipes(html: String): List<JsonObject> {
            val root = TolerantHtml.parse(html)
            return root.descendants().filter { it.attr("itemscope") != null && recipeType.containsMatchIn(it.attr("itemtype") ?: "") }
                .map { toJson(it, top = true) }.toList()
        }

        private fun toJson(scope: TolerantHtml.Element, top: Boolean = false): JsonObject {
            val map = LinkedHashMap<String, MutableList<JsonElement>>()
            fun walk(e: TolerantHtml.Element) {
                for (c in e.children) {
                    if (c !is TolerantHtml.Element) continue
                    val props = c.attr("itemprop")?.split(Regex("\\s+"))?.filter { it.isNotEmpty() } ?: emptyList()
                    if (props.isNotEmpty()) {
                        val v: JsonElement = if (c.attr("itemscope") != null) {
                            toJson(c)
                        } else {
                            JsonPrimitive(
                                when (c.tag) {
                                    "meta" -> c.attr("content") ?: ""
                                    "img", "source" -> c.attr("src") ?: ""
                                    "a", "link" -> c.attr("href") ?: c.text()
                                    "time" -> c.attr("datetime") ?: c.text()
                                    else -> c.attr("content") ?: c.text()
                                },
                            )
                        }
                        props.forEach { map.getOrPut(it) { mutableListOf() } += v }
                    }
                    if (c.attr("itemscope") == null) walk(c)
                }
            }
            walk(scope)
            val obj = map.mapValues { (k, v) -> if (k in listProps || v.size > 1) JsonArray(v) else v.first() }
            return JsonObject(if (top) obj + ("@type" to JsonPrimitive("Recipe")) else obj)
        }
    }
}
