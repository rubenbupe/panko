package com.panko.core.importers

import com.panko.core.importers.ImportRules.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject

/** Mela (docs/IMPORTERS.md §6): `.melarecipe` = UTF-8 JSON; texts with Markdown. */
object MelaImporter {
    const val WANT_TO_COOK_TAG = "Por probar"

    fun decode(bytes: ByteArray): JsonObject {
        val el = FormatDetector.parseJson(FormatDetector.textOf(bytes)) ?: throw EntryException("unreadable_json")
        return el as? JsonObject ?: throw EntryException("not_a_recipe")
    }

    private fun md(s: String?): String = ImportRules.multiline(s?.let(ImportRules::stripMarkdown))

    fun map(o: JsonObject, ids: ImportRules.IdAllocator): ArchiveRecipe {
        val title = ImportRules.oneLine(string(o["title"]))
        val link = string(o["link"])
        val src = ImportRules.source(listOf(link), link)
        val (prep, cook) = ImportRules.recipeTimes(string(o["prepTime"]), string(o["cookTime"]), string(o["totalTime"]))
        val tagNames = ((o["categories"] as? JsonArray)?.map { string(it) } ?: emptyList()) +
            listOfNotNull(WANT_TO_COOK_TAG.takeIf { ImportRules.truthy(o["wantToCook"]) })
        val images = (o["images"] as? JsonArray)?.mapNotNull { string(it)?.takeIf { s -> s.isNotBlank() } } ?: emptyList()
        return ArchiveRecipe(
            id = ids.id(string(o["id"]), string(o["id"]), title, src.url),
            title = title,
            summary = md(string(o["text"])),
            servings = ImportRules.parseServingsText(o["yield"]),
            prepMinutes = prep,
            cookMinutes = cook,
            sourceUrl = src.url,
            sourceName = src.name,
            notes = md(string(o["notes"])),
            nutrition = md(string(o["nutrition"])),
            isFavorite = ImportRules.truthy(o["favorite"]),
            tags = ImportRules.dedupeTags(tagNames),
            ingredientsText = ImportRules.lines(string(o["ingredients"]), step = false).joinToString("\n"),
            stepsText = ImportRules.lines(string(o["instructions"]), step = true).joinToString("\n"),
            createdAt = ImportRules.melaDate(o["date"]),
            photos = images.map { d -> PhotoSource { ImportRules.decodeBase64(d) } },
        )
    }
}
