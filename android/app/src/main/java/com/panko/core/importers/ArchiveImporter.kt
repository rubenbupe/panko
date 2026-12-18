package com.panko.core.importers

import com.panko.core.CroutonImporter
import com.panko.core.CroutonRecipe
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Import of files from other apps (docs/IMPORTERS.md §4–§9), recipe by recipe and in source order.
 * Pure (no Android): the caller opens the [ZipSource] (and closes it) or passes the bytes of the standalone file, and walks the
 * lazy sequence; photos are read on demand ([PhotoSource]) while the zip stays open.
 */
object ArchiveImporter {
    /** @param zip the container if [detection] is zip; @param bytes the whole file if not. */
    fun items(fileName: String, detection: Detection, zip: ZipSource?, bytes: ByteArray?): Sequence<ImportItem> = sequence {
        val format = detection.format
        val ids = ImportRules.IdAllocator(format.key)
        if (detection.container == ArchiveContainer.ZIP) {
            val z = zip ?: return@sequence
            when (format) {
                ArchiveFormat.CROUTON -> perEntry(z, ".crumb") { _, b -> crouton(b) }
                ArchiveFormat.PAPRIKA -> perEntry(z, ".paprikarecipe") { _, b -> PaprikaImporter.map(PaprikaImporter.decode(b), ids) }
                ArchiveFormat.MELA -> perEntry(z, ".melarecipe") { _, b -> MelaImporter.map(MelaImporter.decode(b), ids) }
                ArchiveFormat.RECIPEKEEPER -> recipeKeeperZip(z, ids)
                ArchiveFormat.MEALIE -> mealieZip(z, ids)
                ArchiveFormat.SCHEMAORG -> schemaZip(z, ids)
                ArchiveFormat.UNKNOWN -> Unit
            }
        } else {
            val b = bytes ?: return@sequence
            when (format) {
                ArchiveFormat.CROUTON -> single(fileName, checkEmpty = false) { crouton(b) }
                ArchiveFormat.PAPRIKA -> single(fileName) { PaprikaImporter.map(PaprikaImporter.decode(b), ids) }
                ArchiveFormat.MELA -> single(fileName) { MelaImporter.map(MelaImporter.decode(b), ids) }
                ArchiveFormat.RECIPEKEEPER -> {
                    val recipes = RecipeKeeperImporter.parse(FormatDetector.textOf(b), ids) { null }
                    multi(fileName, recipes.map { Result.success(it) })
                }
                ArchiveFormat.SCHEMAORG -> {
                    val text = FormatDetector.textOf(b)
                    val objects = if (text.startsWith("<")) {
                        SchemaOrgArchiveImporter.recipesInHtml(text)
                    } else {
                        val root = FormatDetector.parseJson(text)
                        if (root == null) {
                            yield(ImportItem.Total(1))
                            yield(ImportItem.Failed(fileName, "unreadable_json"))
                            return@sequence
                        }
                        SchemaOrgArchiveImporter.recipesIn(root)
                    }
                    multi(fileName, objects.map { o -> runCatching { SchemaOrgArchiveImporter.map(o, ids) } })
                }
                ArchiveFormat.MEALIE -> {
                    val root = FormatDetector.parseJson(FormatDetector.textOf(b))
                    val objects = mealieObjects(root)
                    if (root == null || objects.isEmpty()) {
                        yield(ImportItem.Total(1))
                        yield(ImportItem.Failed(fileName, if (root == null) "unreadable_json" else "not_a_recipe"))
                    } else if (objects.size == 1 && root is JsonObject) {
                        single(fileName) { MealieImporter.map(objects[0], ids) }
                    } else {
                        multi(fileName, objects.map { o -> runCatching { MealieImporter.map(o, ids) } })
                    }
                }
                ArchiveFormat.UNKNOWN -> Unit
            }
        }
    }

    private fun crouton(bytes: ByteArray): ArchiveRecipe = fromCrouton(CroutonImporter.parse(bytes.toString(Charsets.UTF_8)))

    /** Crouton (§2) in the common model: `summary` "", `rating` 0, no folders. */
    fun fromCrouton(r: CroutonRecipe): ArchiveRecipe = ArchiveRecipe(
        id = r.id, title = r.title, servings = r.servings, prepMinutes = r.prepMinutes, cookMinutes = r.cookMinutes,
        sourceUrl = r.sourceUrl, sourceName = r.sourceName, notes = r.notes, nutrition = r.nutrition, isFavorite = r.isFavorite,
        tags = r.tags.map { ImportTag(it.name, it.color) }, ingredientsText = r.ingredientsText, stepsText = r.stepsText,
        createdAt = r.createdAt, photos = r.imagesBase64.map { b64 -> PhotoSource { ImportRules.decodeBase64(b64) } },
    )

    private fun check(r: ArchiveRecipe): ArchiveRecipe = if (r.isEmpty) throw EntryException("not_a_recipe") else r

    private fun failure(e: Throwable): String = (e as? EntryException)?.reason ?: (e.message ?: e.javaClass.simpleName)

    /** [checkEmpty] false for Crouton: keeps its own rule (§2; error only with neither name nor uuid, decided by CroutonImporter). */
    private suspend fun SequenceScope<ImportItem>.single(name: String, checkEmpty: Boolean = true, read: () -> ArchiveRecipe) {
        yield(ImportItem.Total(1))
        yield(
            runCatching { read() }.mapCatching { if (checkEmpty) check(it) else it }
                .fold({ ImportItem.Recipe(name, it) }, { ImportItem.Failed(name, failure(it)) }),
        )
    }

    private suspend fun SequenceScope<ImportItem>.multi(name: String, results: List<Result<ArchiveRecipe>>) {
        yield(ImportItem.Total(results.size))
        results.forEachIndexed { n, res ->
            val entry = "$name#$n"
            yield(res.mapCatching(::check).fold({ ImportItem.Recipe(entry, it) }, { ImportItem.Failed(entry, failure(it)) }))
        }
    }

    private suspend fun SequenceScope<ImportItem>.perEntry(zip: ZipSource, ext: String, map: (String, ByteArray) -> ArchiveRecipe) {
        val entries = zip.names.filter { it.endsWith(ext, ignoreCase = true) }
        yield(ImportItem.Total(entries.size))
        val crouton = ext == ".crumb"
        for (entry in entries) {
            val item = runCatching { map(entry, zip.read(entry)) }
                .mapCatching { if (crouton) it else check(it) }
                .fold({ ImportItem.Recipe(entry, it) }, { ImportItem.Failed(entry, failure(it)) })
            yield(item)
        }
    }

    private suspend fun SequenceScope<ImportItem>.recipeKeeperZip(zip: ZipSource, ids: ImportRules.IdAllocator) {
        val html = FormatDetector.findShallow(zip.names, "recipes.html") ?: return
        val base = if (html.contains('/')) html.substringBeforeLast('/') + "/" else ""
        val bytes = runCatching { zip.read(html) }.getOrElse {
            yield(ImportItem.Total(1))
            yield(ImportItem.Failed(html, failure(it)))
            return
        }
        val recipes = RecipeKeeperImporter.parse(FormatDetector.textOf(bytes), ids) { rel ->
            val path = base + rel
            if (zip.has(path)) PhotoSource { zip.readOrNull(path) } else null
        }
        multi(html, recipes.map { Result.success(it) })
    }

    private fun mealieObjects(root: JsonElement?): List<JsonObject> = when (root) {
        is JsonObject -> listOf(root)
        is JsonArray -> root.mapNotNull { it as? JsonObject }
        else -> emptyList()
    }

    private suspend fun SequenceScope<ImportItem>.mealieZip(zip: ZipSource, ids: ImportRules.IdAllocator) {
        val database = FormatDetector.findShallow(zip.names, "database.json")
        if (database != null) {
            val base = if (database.contains('/')) database.substringBeforeLast('/') + "/" else ""
            val recipes = runCatching {
                val root = FormatDetector.parseJson(FormatDetector.textOf(zip.read(database))) as? JsonObject
                    ?: throw EntryException("unreadable_json")
                MealieImporter.backupRecipes(root)
            }.getOrElse {
                yield(ImportItem.Total(1))
                yield(ImportItem.Failed(database, failure(it)))
                return
            }
            multi(database, recipes.map { r ->
                runCatching {
                    val rawId = ImportRules.string(r.json["id"])
                    MealieImporter.map(
                        r.json, ids,
                        photo = MealieImporter.findPhoto(zip, MealieImporter.backupPhotoDirs(base, rawId)),
                        disableAmount = r.disableAmount, favorite = r.favorite, userRating = r.userRating,
                    )
                }
            })
            return
        }
        val entries = zip.names.filter { it.endsWith(".json", ignoreCase = true) }
        yield(ImportItem.Total(entries.size))
        for (entry in entries) {
            val item = runCatching {
                val root = FormatDetector.parseJson(FormatDetector.textOf(zip.read(entry))) as? JsonObject
                    ?: throw EntryException("unreadable_json")
                check(MealieImporter.map(root, ids, photo = MealieImporter.findPhoto(zip, MealieImporter.photoDirsForJson(entry))))
            }.fold({ ImportItem.Recipe(entry, it) }, { ImportItem.Failed(entry, failure(it)) })
            yield(item)
        }
    }

    private suspend fun SequenceScope<ImportItem>.schemaZip(zip: ZipSource, ids: ImportRules.IdAllocator) {
        val entries = zip.names.filter { it.endsWith(".json", ignoreCase = true) }
        // JSON files are small: all are read first to know the total; photos are read afterwards, one at a time.
        val parsed = entries.map { entry ->
            entry to runCatching {
                FormatDetector.parseJson(FormatDetector.textOf(zip.read(entry)))?.let(SchemaOrgArchiveImporter::recipesIn)
                    ?: throw EntryException("unreadable_json")
            }
        }
        yield(ImportItem.Total(parsed.sumOf { (_, r) -> r.getOrNull()?.size ?: 1 }))
        for ((entry, result) in parsed) {
            val objects = result.getOrElse {
                yield(ImportItem.Failed(entry, failure(it)))
                continue
            }
            val dir = if (entry.contains('/')) entry.substringBeforeLast('/') + "/" else ""
            val full = listOf("full.jpg", "full.jpeg", "full.png", "full.webp").map { dir + it }.firstOrNull { zip.has(it) }
            val extra = listOfNotNull(full?.let { p -> PhotoSource { zip.readOrNull(p) } })
            objects.forEachIndexed { n, o ->
                val name = "$entry#$n"
                yield(
                    runCatching { check(SchemaOrgArchiveImporter.map(o, ids, extra)) }
                        .fold({ ImportItem.Recipe(name, it) }, { ImportItem.Failed(name, failure(it)) }),
                )
            }
        }
    }
}
