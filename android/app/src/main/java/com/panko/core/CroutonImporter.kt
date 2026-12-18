package com.panko.core

import com.panko.app.R
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.math.BigDecimal
import java.math.RoundingMode
import java.net.URI
import java.util.UUID
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.min

/** Imported tag: original name and Panko palette key. */
data class CroutonTag(val name: String, val color: String)

/**
 * Crouton recipe (.crumb) already mapped to Panko's fields (docs/IMPORTERS.md §2).
 * [imagesBase64]: base64 JPEGs, in order (main, additional…, `sourceImage` last); decoded one at a time.
 */
data class CroutonRecipe(
    val id: String,
    val title: String,
    val servings: Int,
    val prepMinutes: Int,
    val cookMinutes: Int,
    val sourceUrl: String?,
    val sourceName: String?,
    val notes: String,
    val nutrition: String,
    val isFavorite: Boolean,
    val tags: List<CroutonTag>,
    val ingredientsText: String,
    val stepsText: String,
    val imagesBase64: List<String>,
    /** Creation date (ms), if the `.crumb` has the optional `dateCreated`. */
    val createdAt: Long? = null,
) {
    val imageCount: Int get() = imagesBase64.size
}

/** Pure Crouton importer: a `.crumb` (UTF-8 JSON) → [CroutonRecipe]. No Android or I/O. */
object CroutonImporter {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun parse(text: String): CroutonRecipe = parse(json.parseToJsonElement(text))

    fun parse(element: JsonElement): CroutonRecipe {
        val root = element as? JsonObject ?: throw IllegalArgumentException(CoreText.str(R.string.core_crouton_not_recipe, "El archivo no es una receta de Crouton"))
        val title = TextUtils.collapseWhitespace(root.str("name") ?: "")
        require(title.isNotEmpty() || root.containsKey("uuid")) { CoreText.str(R.string.core_crouton_not_recipe, "El archivo no es una receta de Crouton") }

        val id = root.str("uuid")?.trim()?.let { raw -> runCatching { UUID.fromString(raw).toString() }.getOrNull() }
            ?.lowercase() ?: UUID.randomUUID().toString()

        val webLink = root.str("webLink")?.trim()?.takeIf { it.isNotEmpty() }
        val sourceName = root.str("sourceName")?.trim()?.takeIf { it.isNotEmpty() } ?: webLink?.let(::hostOf)

        // Every tag as is, even one called "Favorite": tags never become favorites.
        val tags = mutableListOf<CroutonTag>()
        val seenTags = HashSet<String>()
        root.arr("tags").forEach { el ->
            val tag = el as? JsonObject ?: return@forEach
            val name = TextUtils.collapseWhitespace(tag.str("name") ?: "")
            if (name.isEmpty()) return@forEach
            if (seenTags.add(normalizedTagName(name))) tags += CroutonTag(name, tagColor(tag.str("color")))
        }

        val ingredients = root.arr("ingredients").mapNotNull { it as? JsonObject }
            .sortedBy { it.num("order") ?: 0.0 }
            .mapNotNull(::ingredientLine)
        val steps = root.arr("steps").mapNotNull { it as? JsonObject }
            .sortedBy { it.num("order") ?: 0.0 }
            .mapNotNull { s ->
                val text = TextUtils.collapseWhitespace(s.str("step") ?: "")
                when {
                    text.isEmpty() -> null
                    (s["isSection"] as? JsonPrimitive)?.booleanOrNull == true -> "# $text"
                    else -> text
                }
            }

        val images = root.arr("images").mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.takeIf { s -> s.isNotBlank() } } +
            listOfNotNull(root.str("sourceImage")?.takeIf { it.isNotBlank() })

        return CroutonRecipe(
            id = id,
            title = title,
            servings = root.int("serves"),
            prepMinutes = root.int("duration"),
            cookMinutes = root.int("cookingDuration"),
            sourceUrl = webLink,
            sourceName = sourceName,
            notes = root.str("notes")?.trim() ?: "",
            nutrition = root.str("neutritionalInfo")?.trim() ?: "",
            isFavorite = false,
            tags = tags,
            ingredientsText = ingredients.joinToString("\n"),
            stepsText = steps.joinToString("\n"),
            imagesBase64 = images,
            createdAt = root.str("dateCreated")?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() },
        )
    }

    /** Tag name for matching: lowercase, no diacritics, collapsed spaces. */
    fun normalizedTagName(name: String): String = TextUtils.normalize(name)

    private fun ingredientLine(obj: JsonObject): String? {
        val name = TextUtils.collapseWhitespace(((obj["ingredient"] as? JsonObject)?.str("name")) ?: "")
        val quantity = obj["quantity"] as? JsonObject
        val amount = quantity?.num("amount") ?: 0.0
        val type = quantity?.str("quantityType")
        if (quantity == null || amount <= 0.0 || type == "RECIPE") return name.ifEmpty { null }
        val secondary = quantity.num("secondaryAmount")
        val range = secondary != null && secondary > amount
        val amountText = if (range) "${formatAmount(amount)}-${formatAmount(secondary!!)}" else formatAmount(amount)
        val unit = when (type) {
            "GRAMS" -> "g"
            "KGS" -> "kg"
            "MILLS" -> "ml"
            "LITRES" -> "l"
            "TEASPOON" -> "cdta"
            "TABLESPOON" -> "cda"
            "CUP" -> if ((if (range) secondary!! else amount) <= 1.0) "taza" else "tazas"
            "OUNCE" -> "oz"
            "POUND" -> "lb"
            else -> null // ITEM and unknown
        }
        return listOfNotNull(amountText, unit, name.ifEmpty { null }).joinToString(" ")
    }

    private val fractions = listOf(0.5 to "½", 0.25 to "¼", 1.0 / 3 to "⅓", 2.0 / 3 to "⅔", 0.75 to "¾")

    /** ½ ¼ ⅓ ⅔ ¾ attached to the integer part (tolerance 0.01); otherwise a decimal with a comma and up to 2 decimals. */
    fun formatAmount(value: Double): String {
        val whole = floor(value)
        val frac = value - whole
        if (frac < 0.01) return whole.toLong().toString()
        if (frac > 0.99) return (whole.toLong() + 1).toString()
        fractions.firstOrNull { abs(frac - it.first) <= 0.01 }?.let { (_, glyph) ->
            return if (whole >= 1) "${whole.toLong()}$glyph" else glyph
        }
        return BigDecimal(value).setScale(2, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString().replace('.', ',')
    }

    private val hues = listOf(
        "red" to 4.0, "orange" to 35.0, "yellow" to 48.0, "green" to 135.0, "teal" to 190.0,
        "blue" to 211.0, "indigo" to 241.0, "purple" to 283.0, "pink" to 349.0,
    )

    /** Closest palette color by hue (IMPORTERS §1.1). */
    fun tagColor(hex: String?): String {
        val clean = hex?.trim()?.removePrefix("#") ?: return "blue"
        if (clean.length != 6 && clean.length != 8) return "blue"
        val v = clean.substring(0, 6).toLongOrNull(16) ?: return "blue"
        val r = ((v shr 16) and 0xFF) / 255.0
        val g = ((v shr 8) and 0xFF) / 255.0
        val b = (v and 0xFF) / 255.0
        val max = maxOf(r, g, b)
        val minC = minOf(r, g, b)
        if (max == 0.0 || (max - minC) / max < 0.2) return "gray"
        val d = max - minC
        var hue = when (max) {
            r -> 60.0 * (((g - b) / d) % 6.0)
            g -> 60.0 * ((b - r) / d + 2.0)
            else -> 60.0 * ((r - g) / d + 4.0)
        }
        hue %= 360.0
        if (hue < 0) hue += 360.0
        var best = hues[0].first
        var bestDist = Double.MAX_VALUE
        for ((name, h) in hues) {
            val diff = abs(hue - h)
            val dist = min(diff, 360.0 - diff)
            if (dist < bestDist) {
                bestDist = dist
                best = name
            }
        }
        return best
    }

    private fun hostOf(url: String): String? = runCatching { URI(url).host }.getOrNull()
        ?.lowercase()?.removePrefix("www.")?.takeIf { it.isNotEmpty() }

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.num(key: String): Double? = (this[key] as? JsonPrimitive)?.doubleOrNull
    private fun JsonObject.int(key: String): Int = num(key)?.takeIf { it > 0 }?.let { Math.round(it).toInt() } ?: 0
    private fun JsonObject.arr(key: String): List<JsonElement> = (this[key] as? JsonArray) ?: emptyList()
}
