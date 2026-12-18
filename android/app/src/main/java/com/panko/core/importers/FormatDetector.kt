package com.panko.core.importers

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File

/** `detectFormat` (docs/IMPORTERS.md §4.2; import-detect.json vectors). By signature and content, never by extension alone. */
object FormatDetector {
    internal val json = Json { ignoreUnknownKeys = true }

    private val rkHtml = Regex("itemprop\\s*=\\s*[\"']?recipeId\\b")
    private val schemaHtml = Regex("application/ld\\+json|itemtype\\s*=\\s*[\"']?https?://schema\\.org/Recipe")

    fun isZip(head: ByteArray): Boolean =
        head.size >= 4 && head[0] == 0x50.toByte() && head[1] == 0x4B.toByte() &&
            ((head[2] == 0x03.toByte() && head[3] == 0x04.toByte()) || (head[2] == 0x05.toByte() && head[3] == 0x06.toByte()) ||
                (head[2] == 0x07.toByte() && head[3] == 0x08.toByte()))

    fun isGzip(head: ByteArray): Boolean = head.size >= 2 && head[0] == 0x1F.toByte() && head[1] == 0x8B.toByte()

    /** Whole file on disk: zips are read through the central directory (without loading them in memory). */
    fun detect(fileName: String, file: File): Detection {
        val head = ByteArray(4)
        val n = file.inputStream().use { it.read(head) }
        if (n >= 4 && isZip(head)) {
            return runCatching { ZipSource(file).use { Detection(detectZip(it), ArchiveContainer.ZIP) } }
                .getOrElse { Detection(ArchiveFormat.UNKNOWN, ArchiveContainer.ZIP) }
        }
        if (n >= 2 && isGzip(head)) return Detection(ArchiveFormat.PAPRIKA, ArchiveContainer.FILE)
        return detectBytes(fileName, file.readBytes())
    }

    /** Non-zip file (A2–A3, C, D). */
    fun detectBytes(fileName: String, bytes: ByteArray): Detection {
        if (isGzip(bytes)) return Detection(ArchiveFormat.PAPRIKA, ArchiveContainer.FILE)
        val text = textOf(bytes)
        val first = text.firstOrNull()
        val format = when (first) {
            '{', '[' -> detectJson(fileName, text)
            '<' -> detectHtml(text)
            else -> ArchiveFormat.UNKNOWN
        }
        return Detection(format, ArchiveContainer.FILE)
    }

    /** UTF-8 without BOM or leading whitespace. */
    fun textOf(bytes: ByteArray): String = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF").trimStart()

    fun parseJson(text: String): JsonElement? = runCatching { json.parseToJsonElement(text) }.getOrNull()

    fun detectJson(fileName: String, text: String): ArchiveFormat {
        val root = parseJson(text) ?: return ArchiveFormat.UNKNOWN
        val name = fileName.lowercase()
        return when {
            name.endsWith(".crumb") -> ArchiveFormat.CROUTON
            name.endsWith(".melarecipe") -> ArchiveFormat.MELA
            name.endsWith(".paprikarecipe") -> ArchiveFormat.PAPRIKA
            else -> classifyJson(root)
        }
    }

    /** Rules C1–C7 by content. */
    fun classifyJson(root: JsonElement): ArchiveFormat {
        val v = when (root) {
            is JsonObject -> root
            is JsonArray -> root.firstOrNull { it is JsonObject } as? JsonObject
            else -> null
        } ?: return ArchiveFormat.UNKNOWN
        fun has(k: String) = v.containsKey(k)
        return when {
            has("@context") || has("@type") || has("@graph") -> ArchiveFormat.SCHEMAORG
            has("recipe_ingredient") || has("recipe_instructions") ||
                ((v["recipeIngredient"] as? JsonArray)?.firstOrNull() is JsonObject) -> ArchiveFormat.MEALIE
            has("uid") && (has("directions") || has("ingredients")) -> ArchiveFormat.PAPRIKA
            has("title") && (has("ingredients") || has("instructions")) && !has("name") -> ArchiveFormat.MELA
            has("uuid") && (has("ingredients") || has("steps")) -> ArchiveFormat.CROUTON
            has("name") && (has("recipeIngredient") || has("recipeInstructions")) -> ArchiveFormat.SCHEMAORG
            else -> ArchiveFormat.UNKNOWN
        }
    }

    fun detectHtml(text: String): ArchiveFormat = when {
        rkHtml.containsMatchIn(text) -> ArchiveFormat.RECIPEKEEPER
        schemaHtml.containsMatchIn(text) -> ArchiveFormat.SCHEMAORG
        else -> ArchiveFormat.UNKNOWN
    }

    /** Reglas B1–B7. */
    fun detectZip(zip: ZipSource): ArchiveFormat {
        val names = zip.names
        val lower = names.map { it.lowercase() }
        return when {
            lower.any { it.endsWith(".crumb") } -> ArchiveFormat.CROUTON
            lower.any { it.endsWith(".paprikarecipe") } -> ArchiveFormat.PAPRIKA
            lower.any { it.endsWith(".melarecipe") } -> ArchiveFormat.MELA
            findShallow(names, "recipes.html") != null -> ArchiveFormat.RECIPEKEEPER
            findShallow(names, "database.json") != null -> ArchiveFormat.MEALIE
            else -> {
                names.filter { it.lowercase().endsWith(".json") }.take(5).firstNotNullOfOrNull { entry ->
                    val bytes = runCatching { zip.read(entry) }.getOrNull() ?: return@firstNotNullOfOrNull null
                    parseJson(textOf(bytes))?.let(::classifyJson)
                        ?.takeIf { it == ArchiveFormat.MEALIE || it == ArchiveFormat.SCHEMAORG }
                } ?: ArchiveFormat.UNKNOWN
            }
        }
    }

    /** `<base>` at the root or inside a single folder (the root one wins). */
    fun findShallow(names: List<String>, base: String): String? =
        names.firstOrNull { it.equals(base, ignoreCase = true) }
            ?: names.firstOrNull { n -> n.count { it == '/' } == 1 && n.substringAfter('/').equals(base, ignoreCase = true) }
}
