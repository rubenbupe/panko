package com.panko.sync

import com.panko.sync.J.arr
import com.panko.sync.J.bool
import com.panko.sync.J.obj
import com.panko.sync.J.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The `panko.export` v1 document (docs/PANKO-FORMAT.md; shared/schema/panko-export.schema.json), the same one the web
 * and iOS write: `{format, version: 1, exportedAt, spaceName, records: {<type>: [{id, ...values}]}}`. Photos are never
 * inlined: they travel as `photos/<sha256>.<ext>` archive entries next to the document and the [manifest].
 * Each record carries its full record values (no clocks, meta, space or dirty state), so importing it is lossless.
 * Pure (no Android/Room): [writeArchive] writes the archive, [com.panko.data.BackupManager] reads it and
 * [SyncEngine] seeds the records.
 */
object PankoExport {
    const val FORMAT = "panko.export"
    const val VERSION = 1
    const val ARCHIVE_FORMAT = "panko-archive"
    const val ARCHIVE_VERSION = 1
    const val RECIPE_FORMAT = "panko.recipe"

    /** Exported types, in the document's order (feedItemState is per-user and never exported). */
    val TYPES = listOf(
        RecordTypes.RECIPE, RecordTypes.COLLECTION, RecordTypes.TAG, RecordTypes.MEAL_PLAN_ENTRY,
        RecordTypes.SHOPPING_ITEM, RecordTypes.FEED, RecordTypes.COOK_LOG, RecordTypes.MEAL_SECTION,
    )

    /** Keys that aren't record values (local/sync metadata); dropped on export and import. */
    private val STRIP = setOf("id", "spaceId", "meta", "updatedAt", "dirty")
    private val UUID_RE = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    private val SHA_RE = Regex("^[0-9a-f]{64}$")

    /** A record: its type, lowercase id and record values. */
    data class Row(val type: String, val id: String, val values: Values)

    fun isDocument(root: JsonObject): Boolean =
        root["format"].string() == FORMAT && (root["version"] as? JsonPrimitive)?.content == VERSION.toString()

    /** `{id, ...values}` of one record. */
    fun record(id: String, values: Values): JsonObject =
        JsonObject(linkedMapOf<String, JsonElement>("id" to JsonPrimitive(id.lowercase())) + values.filterKeys { it !in STRIP })

    /** The `records` object: every exported type (empty arrays included), deleted records left out. */
    fun records(rows: List<Row>): JsonObject {
        val byType = rows.filter { it.type in TYPES && it.values["deleted"].bool() != true }.groupBy { it.type }
        return JsonObject(TYPES.associateWith { t -> JsonArray(byType[t].orEmpty().map { record(it.id, it.values) }) })
    }

    fun document(rows: List<Row>, spaceName: String, exportedAt: Long): JsonObject = JsonObject(
        linkedMapOf(
            "format" to JsonPrimitive(FORMAT),
            "version" to JsonPrimitive(VERSION),
            "exportedAt" to JsonPrimitive(exportedAt),
            "spaceName" to JsonPrimitive(spaceName),
            "records" to records(rows),
        ),
    )

    /** `manifest.json` of a `.panko` archive (shared/schema/panko-archive-manifest.schema.json). */
    fun manifest(createdAt: Long, platform: String): JsonObject = JsonObject(
        linkedMapOf(
            "format" to JsonPrimitive(ARCHIVE_FORMAT),
            "version" to JsonPrimitive(ARCHIVE_VERSION),
            "createdAt" to JsonPrimitive(createdAt),
            "app" to JsonPrimitive("panko"),
            "platform" to JsonPrimitive(platform),
        ),
    )

    /** The recipe of a single recipe document (`{format: "panko.recipe", ...}` or `{format, recipe: {...}}`), or null. */
    fun recipeDocument(root: JsonObject): JsonObject? {
        if (root["format"].string() != RECIPE_FORMAT) return null
        return root["recipe"].obj() ?: root
    }

    /** Recipe record fields a `panko.recipe` document can carry (the rest — ids, links, metadata — is dropped). */
    private val RECIPE_FIELDS = setOf(
        "title", "summary", "language", "source", "author", "yield", "prepTime", "cookTime", "totalTime", "ingredients",
        "steps", "notes", "nutrition", "images", "video", "categories", "cuisines", "rating", "isFavorite", "createdAt",
    )

    /**
     * A selection export: only [recipeIds], with their folders, tags and cook logs (no plan, shopping or feeds), as the
     * web's selection export.
     */
    fun selection(rows: List<Row>, recipeIds: Set<String>): List<Row> {
        fun ids(v: JsonElement?) = v.arr().orEmpty().mapNotNull { it.string() }
        val recipes = rows.filter { it.type == RecordTypes.RECIPE && it.id in recipeIds }
        val folders = recipes.flatMap { ids(it.values["collectionIds"]) }.toSet()
        val tags = recipes.flatMap { ids(it.values["tagIds"]) }.toSet()
        return rows.filter { r ->
            when (r.type) {
                RecordTypes.RECIPE -> r.id in recipeIds
                RecordTypes.COLLECTION -> r.id in folders
                RecordTypes.TAG -> r.id in tags
                RecordTypes.COOK_LOG -> r.values["recipeId"].string() in recipeIds
                else -> false
            }
        }
    }

    /**
     * Writes a `.panko` archive (docs/PANKO-FORMAT.md §1): `manifest.json`, `panko.json` ([document]) and every photo
     * the document's recipes reference that [photo] has (by hash and recipe id; a missing one is skipped), one at a
     * time and stored uncompressed. Returns the number of photos written. A single recipe export is this archive with a
     * one-recipe [selection].
     */
    fun writeArchive(
        out: java.io.OutputStream,
        document: JsonObject,
        createdAt: Long,
        platform: String,
        photo: (hash: String, recipeId: String) -> ByteArray?,
    ): Int {
        fun encode(json: JsonObject) = SyncJson.encodeToString(JsonElement.serializer(), json).toByteArray(Charsets.UTF_8)
        val zip = java.util.zip.ZipOutputStream(out.buffered())
        zip.putNextEntry(java.util.zip.ZipEntry(MANIFEST_ENTRY))
        zip.write(encode(manifest(createdAt, platform)))
        zip.closeEntry()
        zip.putNextEntry(java.util.zip.ZipEntry(DOCUMENT_ENTRY))
        zip.write(encode(document))
        zip.closeEntry()
        val photos = LinkedHashMap<String, String>()
        for (r in document["records"].obj()?.get(RecordTypes.RECIPE).arr().orEmpty()) {
            val o = r.obj() ?: continue
            val id = o["id"].string() ?: continue
            for (h in referencedBlobs(RecordTypes.RECIPE, o)) photos.putIfAbsent(h, id)
        }
        var count = 0
        for ((hash, recipeId) in photos) {
            val bytes = photo(hash, recipeId) ?: continue
            zip.putNextEntry(
                java.util.zip.ZipEntry("$PHOTOS_PREFIX$hash.${photoExtension(bytes)}").apply {
                    method = java.util.zip.ZipEntry.STORED
                    size = bytes.size.toLong()
                    compressedSize = bytes.size.toLong()
                    crc = java.util.zip.CRC32().apply { update(bytes) }.value
                },
            )
            zip.write(bytes)
            zip.closeEntry()
            count++
        }
        zip.finish()
        zip.flush()
        return count
    }

    const val MANIFEST_ENTRY = "manifest.json"
    const val DOCUMENT_ENTRY = "panko.json"
    const val PHOTOS_PREFIX = "photos/"

    /** Extension of a photo entry, from its content. */
    fun photoExtension(b: ByteArray): String = when {
        b.size >= 3 && b[0] == 0xFF.toByte() && b[1] == 0xD8.toByte() && b[2] == 0xFF.toByte() -> "jpg"
        b.size >= 4 && b[0] == 0x89.toByte() && b[1] == 0x50.toByte() && b[2] == 0x4E.toByte() && b[3] == 0x47.toByte() -> "png"
        b.size >= 12 && String(b, 0, 4, Charsets.ISO_8859_1) == "RIFF" && String(b, 8, 4, Charsets.ISO_8859_1) == "WEBP" -> "webp"
        b.size >= 12 && String(b, 4, 4, Charsets.ISO_8859_1) == "ftyp" -> "heic"
        b.size >= 3 && String(b, 0, 3, Charsets.ISO_8859_1) == "GIF" -> "gif"
        else -> "bin"
    }

    /** record values of a new recipe record from a `panko.recipe` document: no collections or tags, alive. */
    fun recipeValues(recipe: JsonObject, now: Long): Values {
        val values = LinkedHashMap<String, JsonElement>()
        for ((k, v) in recipe) if (k in RECIPE_FIELDS) values[k] = v
        if ((values["createdAt"] as? JsonPrimitive)?.content?.toLongOrNull() == null) values["createdAt"] = JsonPrimitive(now)
        values["collectionIds"] = JsonArray(emptyList())
        values["tagIds"] = JsonArray(emptyList())
        values["deleted"] = JsonPrimitive(false)
        return values
    }

    /**
     * Records of an imported document: known types only (no feedItemState), lowercase UUID ids, values without
     * metadata keys and `deleted = false` (an import always brings records back to life).
     */
    fun rows(root: JsonObject): List<Row> {
        val records = root["records"].obj() ?: return emptyList()
        return TYPES.flatMap { type ->
            records[type].arr().orEmpty().mapNotNull { el ->
                val o = el.obj() ?: return@mapNotNull null
                val id = o["id"].string()?.lowercase()?.takeIf { UUID_RE.matches(it) } ?: return@mapNotNull null
                val values = LinkedHashMap<String, JsonElement>()
                for ((k, v) in o) if (k !in STRIP) values[k] = v
                values["deleted"] = JsonPrimitive(false)
                Row(type, id, values)
            }
        }
    }

    /** Photo hashes a record references: recipe `images[].hash`, step `imageHash` and its cutouts (`cutouts[].hash`/`raw`). */
    fun referencedBlobs(type: String, values: Values): List<String> {
        if (type != RecordTypes.RECIPE) return emptyList()
        val out = LinkedHashSet<String>()
        values["images"].arr()?.forEach { it.obj()?.get("hash").string()?.lowercase()?.let(out::add) }
        values["steps"].arr()?.forEach { s ->
            s.obj()?.get("items").arr()?.forEach { item -> item.obj()?.get("imageHash").string()?.lowercase()?.let(out::add) }
        }
        com.panko.core.Cutout.blobs(com.panko.core.Cutout.entries(values["cutouts"])).forEach { out += it.lowercase() }
        return out.filter { SHA_RE.matches(it) }
    }
}
