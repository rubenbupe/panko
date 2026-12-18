package com.panko.core.importers

import com.panko.core.importers.ImportRules.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import java.io.ByteArrayInputStream
import java.util.zip.GZIPInputStream

/** Paprika 3 (docs/IMPORTERS.md §5): each recipe is gzip-compressed UTF-8 JSON (or uncompressed JSON). */
object PaprikaImporter {
    /** Bytes of an entry → JSON (decompresses gzip). @throws EntryException if it can't be read. */
    fun decode(bytes: ByteArray): JsonObject {
        val raw = if (FormatDetector.isGzip(bytes)) {
            runCatching { GZIPInputStream(ByteArrayInputStream(bytes)).use { ZipSource.readLimited(it) } }
                .getOrElse { if (it is EntryException) throw it else throw EntryException("unreadable_gzip") }
        } else {
            bytes
        }
        val el = FormatDetector.parseJson(FormatDetector.textOf(raw)) ?: throw EntryException("unreadable_json")
        return el as? JsonObject ?: throw EntryException("not_a_recipe")
    }

    fun map(o: JsonObject, ids: ImportRules.IdAllocator): ArchiveRecipe {
        val title = ImportRules.oneLine(string(o["name"]))
        val src = ImportRules.source(listOf(string(o["source_url"]), string(o["source"])), string(o["source"]))
        val (prep, cook) = ImportRules.recipeTimes(string(o["prep_time"]), string(o["cook_time"]), string(o["total_time"]))
        val categories = (o["categories"] as? JsonArray)?.map { el ->
            (el as? JsonObject)?.let { string(it["name"]) } ?: string(el)
        } ?: emptyList()

        // Main photo + additional ones (those with `data`), without repeating the same `data`.
        val datas = mutableListOf<String>()
        string(o["photo_data"])?.takeIf { it.isNotBlank() }?.let { datas += it.trim() }
        (o["photos"] as? JsonArray)?.forEach { p ->
            val d = (p as? JsonObject)?.let { string(it["data"]) }?.trim()?.takeIf { it.isNotEmpty() } ?: return@forEach
            if (d !in datas) datas += d
        }

        return ArchiveRecipe(
            id = ids.id(string(o["uid"]), string(o["uid"]), title, src.url),
            title = title,
            summary = ImportRules.multiline(string(o["description"])),
            servings = ImportRules.parseServingsText(o["servings"]),
            prepMinutes = prep,
            cookMinutes = cook,
            sourceUrl = src.url,
            sourceName = src.name,
            notes = ImportRules.multiline(string(o["notes"])),
            nutrition = ImportRules.multiline(string(o["nutritional_info"])),
            rating = ImportRules.rating(o["rating"]),
            isFavorite = ImportRules.truthy(o["on_favorites"]),
            tags = ImportRules.dedupeTags(categories),
            ingredientsText = ImportRules.lines(string(o["ingredients"]), step = false).joinToString("\n"),
            stepsText = ImportRules.lines(string(o["directions"]), step = true).joinToString("\n"),
            createdAt = ImportRules.parseDate(string(o["created"])),
            photos = datas.map { d -> PhotoSource { ImportRules.decodeBase64(d) } },
        )
    }
}
