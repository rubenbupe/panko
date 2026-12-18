package com.panko.core.importers

import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipFile

/** `detectFormat` formats (docs/IMPORTERS.md §4.2). [key] is the value shared with iOS/web/server. */
enum class ArchiveFormat(val key: String) {
    CROUTON("crouton"), PAPRIKA("paprika"), MELA("mela"), RECIPEKEEPER("recipekeeper"),
    SCHEMAORG("schemaorg"), MEALIE("mealie"), UNKNOWN("unknown"),
}

enum class ArchiveContainer(val key: String) { ZIP("zip"), FILE("file") }

data class Detection(val format: ArchiveFormat, val container: ArchiveContainer)

/** Imported tag: original name and Panko palette key. */
data class ImportTag(val name: String, val color: String)

/** Photo pending to be read (source bytes, not re-encoded); null if it can't be read. */
fun interface PhotoSource {
    fun load(): ByteArray?
}

/** Recipe read from another app (the `ImportedRecipe` of §4.1). Photos are read on demand, one at a time. */
data class ArchiveRecipe(
    val id: String,
    val title: String,
    val summary: String = "",
    val servings: Int = 0,
    val prepMinutes: Int = 0,
    val cookMinutes: Int = 0,
    val sourceUrl: String? = null,
    val sourceName: String? = null,
    val notes: String = "",
    val nutrition: String = "",
    val rating: Int = 0,
    val isFavorite: Boolean = false,
    val tags: List<ImportTag> = emptyList(),
    val folders: List<String> = emptyList(),
    val ingredientsText: String = "",
    val stepsText: String = "",
    val createdAt: Long? = null,
    val photos: List<PhotoSource> = emptyList(),
) {
    /** `not_a_recipe`: no title, ingredients or steps. */
    val isEmpty: Boolean get() = title.isEmpty() && ingredientsText.isEmpty() && stepsText.isEmpty()
}

/** Item produced by an importer: a recipe or an entry error (counts under "with errors", doesn't abort). */
sealed interface ImportItem {
    data class Recipe(val entry: String, val recipe: ArchiveRecipe) : ImportItem
    data class Failed(val entry: String, val reason: String) : ImportItem
    /** Expected number of recipes (for progress), when known. */
    data class Total(val count: Int) : ImportItem
}

class EntryException(val reason: String) : IOException(reason)

/** Random-access zip: list of entries (central directory order) and on-demand reading of an entry. */
class ZipSource(file: File) : Closeable {
    private val zip = ZipFile(file)

    /** Entries that count (§4.1): no directories, `__MACOSX/`, `._*`, `.DS_Store` or `Thumbs.db`. */
    val names: List<String> = zip.entries().asSequence().filter { !isIgnored(it) }.map { it.name }.toList()
    private val byName: Map<String, ZipEntry> = zip.entries().asSequence().associateBy { it.name }

    fun has(name: String): Boolean = byName[name]?.isDirectory == false

    /** Bytes of an entry. @throws EntryException if the compression isn't supported or it exceeds 100 MB. */
    fun read(name: String): ByteArray {
        val e = byName[name] ?: throw EntryException("missing")
        if (e.method != ZipEntry.STORED && e.method != ZipEntry.DEFLATED) throw EntryException("unsupported_compression")
        if (e.size > MAX_ENTRY) throw EntryException("too_large")
        return zip.getInputStream(e).use { readLimited(it) }
    }

    fun readOrNull(name: String): ByteArray? = if (has(name)) runCatching { read(name) }.getOrNull() else null

    override fun close() = zip.close()

    companion object {
        const val MAX_ENTRY = 100L * 1024 * 1024

        fun isIgnored(e: ZipEntry): Boolean = e.isDirectory || isIgnored(e.name)

        fun isIgnored(name: String): Boolean {
            if (name.endsWith("/")) return true
            if (name.split('/').any { it == "__MACOSX" }) return true
            val base = name.substringAfterLast('/')
            return base.startsWith("._") || base == ".DS_Store" || base == "Thumbs.db"
        }

        fun readLimited(input: InputStream, limit: Long = MAX_ENTRY): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                total += n
                if (total > limit) throw EntryException("too_large")
                out.write(buf, 0, n)
            }
            return out.toByteArray()
        }
    }
}
