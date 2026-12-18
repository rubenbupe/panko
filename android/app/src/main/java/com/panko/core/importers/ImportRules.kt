package com.panko.core.importers

import com.panko.core.CroutonImporter
import com.panko.core.Html
import com.panko.core.Lexicon
import com.panko.sync.DeterministicIds
import com.panko.sync.Durations
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import java.math.BigDecimal
import java.text.Normalizer
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.util.UUID
import kotlin.math.floor

/** Common functions of the other-apps importers (docs/IMPORTERS.md §1, §4.3–§4.6; import-common.json vectors). */
object ImportRules {
    /** Namespace of the import UUIDv5s (§4.4). */
    val NS_IMPORT: UUID = UUID.fromString("b3a0ab17-c776-49fb-8bb2-d7cb8ce56d52")

    const val MAX_PHOTOS = 20

    private val spaces = Regex("[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+")
    private val marks = Regex("\\p{M}+")

    /** Any whitespace (line breaks included) → one space; trimmed. */
    fun oneLine(s: String?): String = s?.replace(spaces, " ")?.trim() ?: ""

    /** Lowercase, no diacritics or symbols, collapsed spaces (normalizeTitle from @panko/core). */
    fun normalizeTitle(s: String): String {
        val decomposed = Normalizer.normalize(s, Normalizer.Form.NFD)
        val sb = StringBuilder(decomposed.length)
        var i = 0
        while (i < decomposed.length) {
            val cp = decomposed.codePointAt(i)
            if (Character.isLetterOrDigit(cp) || Character.isWhitespace(cp) || Character.isSpaceChar(cp)) sb.appendCodePoint(cp)
            i += Character.charCount(cp)
        }
        return oneLine(sb.toString()).lowercase()
    }

    /** Key to match tags/folders: [normalizeTitle], or the basic form if it ends up empty (e.g. only emojis). */
    fun nameKey(name: String): String = normalizeTitle(name).ifEmpty { oneLine(name).lowercase() }

    private fun fold(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFD).replace(marks, "").lowercase()

    // ── Tiempos ──

    private val plainNumber = Regex("^\\d+([.,]\\d+)?$")
    private val clock = Regex("^(\\d+):(\\d{2})$")
    private val hourMinute = Regex("^(\\d+)\\s*h\\s*(\\d{1,2})$")
    private const val NUM = "\\d+(?:[.,]\\d+)?"

    /** Folded duration word (every lexicon) or units.json symbol (d, h, m, s) → minutes. */
    private val durationMinutes: Map<String, Double> by lazy {
        val out = HashMap<String, Double>()
        for ((word, unit) in Lexicon.merged.durationWords) out[word] = Lexicon.units.durations.getValue(unit).seconds / 60.0
        for (info in Lexicon.units.durations.values) for (sym in info.symbols) out[sym.lowercase()] = info.seconds / 60.0
        out
    }

    /** Number (optionally a range: the end counts) and a word, which must be a duration word (checked after). */
    private val durationPart: Regex by lazy {
        Regex("(?:$NUM\\s*(?:-|–|${Lexicon.alternation(Lexicon.merged.rangeWords)})\\s*)?($NUM)\\s*(\\p{L}+)(?!\\p{L})")
    }
    private const val MAX_MINUTES = 366 * 24 * 60

    /** Free text or ISO 8601 → minutes; null if there's no data at all (§4.3). */
    fun parseDurationText(text: String?): Int? {
        val t = text?.trim() ?: return null
        if (t.isEmpty()) return null
        if (t.startsWith("P") || t.startsWith("p")) Durations.parseMinutes(t)?.let { return it }
        if (plainNumber.matches(t)) return minOf(floor(t.replace(',', '.').toDouble()).toInt(), MAX_MINUTES)
        clock.matchEntire(t)?.let { return minOf(it.groupValues[1].toInt() * 60 + it.groupValues[2].toInt(), MAX_MINUTES) }
        hourMinute.matchEntire(t.lowercase())?.let { return minOf(it.groupValues[1].toInt() * 60 + it.groupValues[2].toInt(), MAX_MINUTES) }
        var total = 0.0
        var any = false
        for (m in durationPart.findAll(fold(t))) {
            val factor = durationMinutes[m.groupValues[2]] ?: continue
            val n = m.groupValues[1].replace(',', '.').toDoubleOrNull() ?: continue
            total += n * factor
            any = true
        }
        if (!any) return null
        return minOf(floor(total), MAX_MINUTES.toDouble()).toInt()
    }

    /** A recipe's times: if there's no cook time and total exceeds prep, cook = total − prep. */
    fun recipeTimes(prep: String?, cook: String?, total: String?): Pair<Int, Int> =
        recipeTimes(parseDurationText(prep), parseDurationText(cook), parseDurationText(total))

    fun recipeTimes(prepMin: Int?, cookMin: Int?, totalMin: Int?): Pair<Int, Int> {
        val p = prepMin ?: 0
        var c = cookMin ?: 0
        val t = totalMin ?: 0
        if (c == 0 && t > p) c = t - p
        return p to c
    }

    // ── Raciones ──

    private val digits = Regex("\\d+")

    fun parseServingsText(value: JsonElement?): Int = when (value) {
        null, JsonNull -> 0
        is JsonPrimitive -> if (value.isString) servingsFromText(value.content) else servingsFromNumber(value.doubleOrNull)
        is JsonArray -> value.firstOrNull { el -> el is JsonPrimitive && el !is JsonNull && digits.containsMatchIn(el.content) }
            ?.let { parseServingsText(it) } ?: 0
        is JsonObject -> 0
    }

    fun servingsFromText(text: String?): Int {
        if (text == null) return 0
        for (m in digits.findAll(text)) {
            val n = m.value.trimStart('0').ifEmpty { "0" }
            if (n.length > 4) continue
            val v = n.toInt()
            if (v in 1..1000) return v
        }
        return 0
    }

    private fun servingsFromNumber(n: Double?): Int {
        if (n == null || n.isNaN()) return 0
        val t = floor(n)
        return if (t in 1.0..1000.0) t.toInt() else 0
    }

    /** Number > 0 → rounded (.5 up), max 1000; otherwise null. */
    fun roundServings(n: Double?): Int? {
        if (n == null || n.isNaN() || n <= 0) return null
        return minOf(floor(n + 0.5), 1000.0).toInt().takeIf { it > 0 }
    }

    // ── Fechas ──

    private val dateRegex = Regex(
        "^(\\d{4})-(\\d{2})-(\\d{2})(?:[T ](\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.(\\d{1,9}))?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
    )

    /** ISO-ish → epoch ms; no zone = UTC (§4.3). */
    fun parseDate(text: String?): Long? {
        val t = text?.trim() ?: return null
        val m = dateRegex.matchEntire(t) ?: return null
        val g = m.groupValues
        return runCatching {
            val nanos = g[7].takeIf { it.isNotEmpty() }?.padEnd(9, '0')?.toInt() ?: 0
            val local = LocalDateTime.of(
                g[1].toInt(), g[2].toInt(), g[3].toInt(),
                g[4].ifEmpty { "0" }.toInt(), g[5].ifEmpty { "0" }.toInt(), g[6].ifEmpty { "0" }.toInt(), nanos,
            )
            val zone = g[8]
            val offsetSeconds = when {
                zone.isEmpty() || zone == "Z" -> 0
                else -> {
                    val sign = if (zone[0] == '-') -1 else 1
                    val body = zone.substring(1).replace(":", "")
                    sign * (body.substring(0, 2).toInt() * 3600 + body.substring(2, 4).toInt() * 60)
                }
            }
            val instant = local.toInstant(ZoneOffset.ofTotalSeconds(offsetSeconds))
            instant.epochSecond * 1000 + instant.nano / 1_000_000
        }.getOrNull()
    }

    /** Mela date: seconds since 2001-01-01 UTC (JSON number) → epoch ms. */
    fun melaDate(value: JsonElement?): Long? {
        val p = value as? JsonPrimitive ?: return null
        if (p is JsonNull || p.isString) return null
        val n = p.content.toBigDecimalOrNull() ?: return null
        return n.add(BigDecimal(978307200)).multiply(BigDecimal(1000)).setScale(0, java.math.RoundingMode.FLOOR).toLong()
    }

    // ── Lines ──

    private val mdLink = Regex("\\[([^\\]]*)]\\(([^)]*)\\)")
    private val ingredientBullet = Regex("^[-*•·]\\s+")
    /** "Paso 1:", "Step 2." — the word must be a step word of a lexicon (textImport.stepWords). */
    private val stepPrefix = Regex("^(\\p{L}+)\\s*\\d{1,3}\\s*[:.)\\-–]?\\s*")
    private val stepNumber = Regex("^\\d{1,3}\\s*[.)]\\s+")

    private fun hasStepPrefix(t: String): Boolean =
        stepPrefix.find(t)?.let { fold(it.groupValues[1]) in Lexicon.merged.stepWords } == true

    /** Markdown links → text, and no `**`. */
    fun stripMarkdown(s: String): String = s.replace(mdLink, "$1").replace("**", "")

    fun cleanIngredientLine(line: String?): String? = cleanLine(line, step = false)

    fun cleanStepLine(line: String?): String? = cleanLine(line, step = true)

    private fun cleanLine(line: String?, step: Boolean): String? {
        if (line == null) return null
        var t = oneLine(stripMarkdown(line))
        if (t.startsWith("#")) {
            t = t.trimStart('#').trim().removeSuffix(":").trim()
            return if (t.isEmpty()) null else "# $t"
        }
        t = if (!step) {
            t.replaceFirst(ingredientBullet, "")
        } else {
            when {
                hasStepPrefix(t) -> t.replaceFirst(stepPrefix, "")
                stepNumber.containsMatchIn(t) -> t.replaceFirst(stepNumber, "")
                else -> t.replaceFirst(ingredientBullet, "")
            }
        }
        t = t.trim()
        return t.ifEmpty { null }
    }

    /** Splits a block of text by line breaks and cleans each line (§4.5). */
    fun lines(block: String?, step: Boolean): List<String> {
        if (block.isNullOrEmpty()) return emptyList()
        return block.split(Regex("\r\n|\r|\n")).mapNotNull { if (step) cleanStepLine(it) else cleanIngredientLine(it) }
    }

    /** Structural header: `# <title without a trailing ":">` (null if it ends up empty). */
    fun header(title: String?): String? {
        val t = oneLine(title).removeSuffix(":").trim()
        return if (t.isEmpty()) null else "# $t"
    }

    /** Notas/descripciones: `\r\n` → `\n`, recortado. */
    fun multiline(s: String?): String = s?.replace("\r\n", "\n")?.replace('\r', '\n')?.trim() ?: ""

    /** HTML → single-line plain text (tags → space, entities, `**`), like `cleanHtml` from @panko/core. */
    fun cleanHtml(s: String?): String = oneLine(Html.decodeEntities((s ?: "").replace(Regex("<[^>]+>"), " ")).replace(Regex("\\*\\*(.+?)\\*\\*"), "$1"))

    /** Like [cleanHtml] but keeping line breaks (`<br>`, `</p>`, `</li>` → break). */
    fun cleanHtmlLines(s: String?): String {
        val text = (s ?: "").replace(Regex("<br\\s*/?>|</p>|</li>", RegexOption.IGNORE_CASE), "\n").replace(Regex("<[^>]+>"), " ")
        return Html.decodeEntities(text).replace(Regex("\\*\\*(.+?)\\*\\*"), "$1")
            .split(Regex("\r\n|\r|\n| | ")).joinToString("\n") { oneLine(it) }
    }

    // ── Ids ──

    private val uuidDashed = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    private val uuidHex = Regex("^[0-9a-fA-F]{32}$")

    /** Source UUID in canonical form (lowercase, with hyphens); null if it's not a UUID or it's the nil one. */
    fun sourceUuid(value: String?): String? {
        var t = value?.trim() ?: return null
        if (t.startsWith("urn:uuid:", ignoreCase = true)) t = t.substring(9)
        if (t.startsWith("{") && t.endsWith("}")) t = t.substring(1, t.length - 1)
        t = t.trim().lowercase()
        val canonical = when {
            uuidDashed.matches(t) -> t
            uuidHex.matches(t) -> "${t.substring(0, 8)}-${t.substring(8, 12)}-${t.substring(12, 16)}-${t.substring(16, 20)}-${t.substring(20)}"
            else -> return null
        }
        return canonical.takeIf { it != "00000000-0000-0000-0000-000000000000" }
    }

    /** Mealie `idKey`: no hyphens and lowercase. */
    fun idKey(value: String?): String = (value ?: "").trim().replace("-", "").lowercase()

    fun uuidv5(name: String): String = DeterministicIds.uuidv5(NS_IMPORT, name)

    fun nativeId(format: String, native: String): String = uuidv5("$format\n${native.trim()}")

    fun fallbackName(format: String, title: String, sourceUrl: String?, occurrence: Int): String =
        "$format\n${normalizeTitle(title)}\n${sourceUrl ?: ""}" + (if (occurrence > 0) "\n$occurrence" else "")

    fun fallbackId(format: String, title: String, sourceUrl: String?, occurrence: Int): String =
        uuidv5(fallbackName(format, title, sourceUrl, occurrence))

    /** Assigns ids within a file (§4.4); counts the repetitions of the fallback key. */
    class IdAllocator(private val format: String) {
        private val seen = HashMap<String, Int>()

        fun id(nativeUuid: String?, nativeId: String?, title: String, sourceUrl: String?): String {
            sourceUuid(nativeUuid)?.let { return it }
            nativeId?.trim()?.takeIf { it.isNotEmpty() }?.let { return nativeId(format, it) }
            val key = fallbackName(format, title, sourceUrl, 0)
            val n = seen[key] ?: 0
            seen[key] = n + 1
            return fallbackId(format, title, sourceUrl, n)
        }
    }

    // ── Fuente ──

    private val httpUrl = Regex("^https?://", RegexOption.IGNORE_CASE)

    fun isHttpUrl(s: String?): Boolean = s != null && httpUrl.containsMatchIn(s.trim())

    data class Source(val url: String?, val name: String?)

    fun source(urlCandidates: List<String?>, nameCandidate: String?): Source {
        val url = urlCandidates.firstOrNull { isHttpUrl(it) }?.trim()
        val name = nameCandidate?.trim()?.takeIf { it.isNotEmpty() && !isHttpUrl(it) } ?: url?.let(::hostOf)
        return Source(url, name)
    }

    /** Lowercase host of a URL without `www.`. */
    fun hostOf(url: String): String? {
        val afterScheme = url.trim().substringAfter("://", "").takeIf { it.isNotEmpty() } ?: return null
        var host = afterScheme.takeWhile { it != '/' && it != '?' && it != '#' }
        host = host.substringAfterLast('@')
        if (!host.startsWith("[")) host = host.substringBefore(':')
        host = host.lowercase().removePrefix("www.")
        return host.ifEmpty { null }
    }

    // ── Quantities, rating, images ──

    fun quantityText(x: Double): String = CroutonImporter.formatAmount(x)

    /** Personal rating → 0–5 (rounded to the nearest integer, .5 up). */
    fun rating(value: Double?): Int {
        if (value == null || value.isNaN()) return 0
        return floor(value + 0.5).toInt().coerceIn(0, 5)
    }

    fun rating(el: JsonElement?): Int = rating(number(el))

    /** Does it have a supported image signature (JPEG, PNG, WebP, HEIC, GIF)? */
    fun isImage(b: ByteArray?): Boolean {
        if (b == null) return false
        fun ascii(from: Int, to: Int) = String(b, from, to - from, Charsets.ISO_8859_1)
        return when {
            b.size >= 3 && b[0] == 0xFF.toByte() && b[1] == 0xD8.toByte() && b[2] == 0xFF.toByte() -> true
            b.size >= 8 && b[0] == 0x89.toByte() && ascii(1, 4) == "PNG" -> true
            b.size >= 12 && ascii(0, 4) == "RIFF" && ascii(8, 12) == "WEBP" -> true
            b.size >= 12 && ascii(4, 8) == "ftyp" && Regex("hei[cx]|mif1|msf1|heim|heis|hevc|hevx").containsMatchIn(ascii(8, 12)) -> true
            b.size >= 6 && ascii(0, 3) == "GIF" -> true
            else -> false
        }
    }

    /** Base64 (with or without a `data:…,` prefix) → bytes; null if it isn't valid base64. */
    fun decodeBase64(s: String?): ByteArray? {
        if (s.isNullOrBlank()) return null
        val clean = s.substringAfter(",", s).trim()
        return runCatching { java.util.Base64.getMimeDecoder().decode(clean) }.getOrNull()
    }

    // ── Nutrition ──

    /**
     * (label, schema.org key, Mealie key, Recipe Keeper key, Recipe Keeper unit), in the §4.3 order. Labels are the
     * lexicon's nutrition labels in the default language (es; sodium is written as salt, "Sal").
     */
    val nutritionFields: List<List<String?>> by lazy {
        fun label(field: String) = Lexicon.nutritionLabel(field, Lexicon.defaultLanguage)
        listOf(
            listOf(label("servingSize"), "servingSize", null, "recipeNutServingSize", null),
            listOf(label("calories"), "calories", "calories", "recipeNutCalories", null),
            listOf(label("fat"), "fatContent", "fat_content", "recipeNutTotalFat", "g"),
            listOf(label("saturatedFat"), "saturatedFatContent", "saturated_fat_content", "recipeNutSaturatedFat", "g"),
            listOf(label("carbs"), "carbohydrateContent", "carbohydrate_content", "recipeNutTotalCarbohydrate", "g"),
            listOf(label("sugar"), "sugarContent", "sugar_content", "recipeNutSugars", "g"),
            listOf(label("fiber"), "fiberContent", "fiber_content", "recipeNutDietaryFiber", "g"),
            listOf(label("protein"), "proteinContent", "protein_content", "recipeNutProtein", "g"),
            listOf(label("salt"), "sodiumContent", "sodium_content", "recipeNutSodium", "mg"),
            listOf(label("cholesterol"), "cholesterolContent", "cholesterol_content", "recipeNutCholesterol", "mg"),
        )
    }

    /** Nutrition value: single-line text; JSON number as a decimal with a dot and no trailing zeros. */
    fun nutritionValue(el: JsonElement?, html: Boolean): String? = when (el) {
        null, JsonNull -> null
        is JsonPrimitive -> if (el.isString) {
            (if (html) cleanHtml(el.content) else oneLine(el.content)).ifEmpty { null }
        } else {
            el.content.toBigDecimalOrNull()?.let { plainDecimal(it) } ?: el.content.takeIf { it != "true" && it != "false" }
        }
        else -> null
    }

    fun plainDecimal(d: BigDecimal): String = d.stripTrailingZeros().toPlainString()

    fun nutritionLines(values: List<Pair<String, String?>>): String =
        values.mapNotNull { (label, v) -> v?.takeIf { it.isNotEmpty() }?.let { "$label: $it" } }.joinToString("\n")

    // ── Etiquetas ──

    /** Removes empty and repeated ones (same normalized form; the first spelling wins). */
    fun dedupeTags(names: List<String?>): List<ImportTag> {
        val seen = HashSet<String>()
        val out = mutableListOf<ImportTag>()
        for (raw in names) {
            val name = oneLine(raw)
            if (name.isEmpty()) continue
            if (seen.add(nameKey(name))) out += ImportTag(name, "blue")
        }
        return out
    }

    // ── JSON ──

    fun string(el: JsonElement?): String? = when (el) {
        null, JsonNull -> null
        is JsonPrimitive -> el.content
        else -> null
    }

    fun number(el: JsonElement?): Double? = when (el) {
        null, JsonNull -> null
        is JsonPrimitive -> if (el.isString) el.content.trim().replace(',', '.').toDoubleOrNull() else el.doubleOrNull
        else -> null
    }

    fun truthy(el: JsonElement?): Boolean = when (el) {
        null, JsonNull -> false
        is JsonPrimitive -> el.booleanOrNull ?: when (el.content.trim().lowercase()) {
            "1", "true", "yes" -> true
            else -> (el.doubleOrNull ?: 0.0) != 0.0
        }
        else -> false
    }

    /** Duplicate decision (§1). */
    enum class Decision { IMPORT, SKIP, RESTORE }

    /** Duplicate index of an import (§1, import-common.json#dedupe vectors). */
    class Dedupe {
        private val activeIds = HashSet<String>()
        private val urls = HashSet<String>()
        /** normalizeTitle → any without sourceURL? (only recipes from before the import). */
        private val titles = HashMap<String, Boolean>()

        /** Non-deleted recipe that already existed before the import. */
        fun addExisting(id: String, title: String, sourceUrl: String?) {
            activeIds += id
            urlKey(sourceUrl)?.let { urls += it }
            val t = normalizeTitle(title)
            if (t.isNotEmpty()) titles[t] = (titles[t] ?: false) || urlKey(sourceUrl) == null
        }

        fun isActive(id: String) = id in activeIds

        /** [inTrash]: a deleted recipe with that id exists. */
        fun decide(id: String, title: String, sourceUrl: String?, inTrash: Boolean): Decision {
            if (id in activeIds) return Decision.SKIP
            if (inTrash) return Decision.RESTORE
            val url = urlKey(sourceUrl)
            if (url != null && url in urls) return Decision.SKIP
            val t = normalizeTitle(title)
            if (t.isNotEmpty()) {
                val anyWithoutUrl = titles[t]
                if (anyWithoutUrl != null && (anyWithoutUrl || url == null)) return Decision.SKIP
            }
            return Decision.IMPORT
        }

        /** Recipe created or restored in this import: counts for rules 1 and 2. */
        fun accept(id: String, sourceUrl: String?) {
            activeIds += id
            urlKey(sourceUrl)?.let { urls += it }
        }

        private fun urlKey(url: String?): String? = url?.trim()?.trimEnd('/')?.takeIf { it.isNotEmpty() }
    }
}
