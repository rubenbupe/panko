package com.panko.core.importers

import com.panko.core.importers.TolerantHtml.Element
import com.panko.core.importers.TolerantHtml.Text

/**
 * Recipe Keeper (docs/IMPORTERS.md §7): `recipes.html` with one `div.recipe-details` per recipe, read only by `itemprop`.
 * [resolvePhoto] receives the photo's (already validated) relative path and returns its reader, or null if it doesn't exist.
 */
object RecipeKeeperImporter {
    private val photoProp = Regex("^photo(\\d+)$")

    fun parse(html: String, ids: ImportRules.IdAllocator, resolvePhoto: (String) -> PhotoSource?): List<ArchiveRecipe> {
        val root = TolerantHtml.parse(html)
        val blocks = root.descendants().filter { it.tag == "div" && it.classContains("recipe-details") }
            // Only the outermost ones (in case a block nests another with the same class).
            .filter { b -> generateSequence(b.parent) { it.parent }.none { it.tag == "div" && it.classContains("recipe-details") } }
            .toList()
        return blocks.map { map(it, ids, resolvePhoto) }
    }

    private fun value(e: Element): String =
        if (e.tag == "meta") e.attr("content") ?: "" else e.text()

    private fun map(block: Element, ids: ImportRules.IdAllocator, resolvePhoto: (String) -> PhotoSource?): ArchiveRecipe {
        val props = block.descendants().filter { it.attr("itemprop") != null }.toList()
        fun all(name: String) = props.filter { it.attr("itemprop") == name }
        fun first(name: String): String? = all(name).firstOrNull()?.let { ImportRules.oneLine(value(it)) }

        val title = ImportRules.oneLine(first("name"))
        val sourceText = first("recipeSource")
        val src = ImportRules.source(listOf(sourceText), sourceText)
        val (prep, cook) = ImportRules.recipeTimes(first("prepTime"), first("cookTime"), null)
        val tags = (all("recipeCourse") + all("recipeCategory")).map { value(it) }
        val folders = ImportRules.dedupeTags(all("recipeCollection").map { value(it) }).map { it.name }

        val nutrition = ImportRules.nutritionLines(
            ImportRules.nutritionFields.map { f ->
                val label = f[0]!!
                val key = f[3]!!
                val v = first(key)?.takeIf { it.isNotEmpty() }?.let { raw ->
                    val unit = f[4]
                    if (unit != null && Regex("^\\d+([.,]\\d+)?$").matches(raw)) "$raw $unit" else raw
                }
                label to v
            },
        )

        val notesEl = all("recipeNotes").firstOrNull()
        val notes = notesEl?.let { el ->
            val ps = el.descendants().filter { it.tag == "p" }.toList()
            if (ps.isEmpty()) ImportRules.multiline(el.text())
            else ps.map { ImportRules.oneLine(it.text()) }.filter { it.isNotEmpty() }.joinToString("\n")
        } ?: ""

        // Photos: photo0, photo1… by number; if there are none, the <img class="recipe-photo">.
        val numbered = props.mapNotNull { e ->
            photoProp.matchEntire(e.attr("itemprop") ?: "")?.let { it.groupValues[1].toInt() to e }
        }.sortedBy { it.first }.map { it.second }
        val photoEls = numbered.ifEmpty { block.descendants().filter { it.tag == "img" && it.hasClass("recipe-photo") }.toList() }
        val photos = photoEls.mapNotNull { it.attr("src") }.mapNotNull(::safePath).distinct().mapNotNull(resolvePhoto)
            .take(ImportRules.MAX_PHOTOS)

        val idRaw = first("recipeId")
        return ArchiveRecipe(
            id = ids.id(idRaw, idRaw, title, src.url),
            title = title,
            servings = ImportRules.servingsFromText(first("recipeYield")),
            prepMinutes = prep,
            cookMinutes = cook,
            sourceUrl = src.url,
            sourceName = src.name,
            notes = notes,
            nutrition = nutrition,
            rating = ImportRules.rating(first("recipeRating")?.replace(',', '.')?.toDoubleOrNull()),
            isFavorite = first("recipeIsFavourite").equals("true", ignoreCase = true),
            tags = ImportRules.dedupeTags(tags),
            folders = folders,
            ingredientsText = paragraphs(all("recipeIngredients").firstOrNull(), step = false).joinToString("\n"),
            stepsText = paragraphs(all("recipeDirections").firstOrNull(), step = true).joinToString("\n"),
            createdAt = null,
            photos = photos,
        )
    }

    /** Each `<p>` = one line; a `<p>` whose text is entirely in `<b>`/`<strong>` is a header. */
    private fun paragraphs(el: Element?, step: Boolean): List<String> {
        if (el == null) return emptyList()
        return el.descendants().filter { it.tag == "p" }.mapNotNull { p ->
            val text = ImportRules.oneLine(p.text())
            if (text.isEmpty()) return@mapNotNull null
            if (isAllBold(p)) ImportRules.header(text)
            else if (step) ImportRules.cleanStepLine(text) else ImportRules.cleanIngredientLine(text)
        }.toList()
    }

    private fun isAllBold(p: Element): Boolean {
        var bold = false
        var plain = false
        fun walk(e: Element, inBold: Boolean) {
            for (c in e.children) when (c) {
                is Text -> if (c.text.isNotBlank()) { if (inBold) bold = true else plain = true }
                is Element -> walk(c, inBold || c.tag == "b" || c.tag == "strong")
            }
        }
        walk(p, false)
        return bold && !plain
    }

    /** Path relative to the `recipes.html` folder, without leaving it; null if absolute, remote or with `..`. */
    fun safePath(src: String): String? {
        val s = src.trim().replace('\\', '/')
        if (s.isEmpty() || s.startsWith("/") || s.contains("://") || s.startsWith("data:", ignoreCase = true)) return null
        val parts = s.split('/').filter { it.isNotEmpty() && it != "." }
        if (parts.isEmpty() || parts.any { it == ".." }) return null
        return parts.joinToString("/")
    }
}
