package com.panko.data

import com.panko.app.R
import com.panko.core.ImportedRecipe
import com.panko.core.RecipeImporter
import com.panko.core.RecipeNotFoundException
import com.panko.i18n.AppLocale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Recipe draft for the editor (from web import). */
data class RecipeDraft(
    val title: String = "",
    val summary: String = "",
    val servings: Int = 0,
    val prepMinutes: Int = 0,
    val cookMinutes: Int = 0,
    val sourceUrl: String? = null,
    val sourceName: String? = null,
    val ingredientsText: String = "",
    val stepsText: String = "",
    val notes: String = "",
    val nutrition: String = "",
    val imageJpeg: ByteArray? = null,
    val extraImagesJpeg: List<ByteArray> = emptyList(),
) {
    companion object {
        /** Draft from pasted text (TextRecipeParser). */
        fun fromText(text: String): RecipeDraft {
            val t = com.panko.core.TextRecipeParser.parse(text)
            return RecipeDraft(
                title = t.title, summary = t.summary, servings = t.servings,
                ingredientsText = t.ingredientsText, stepsText = t.stepsText, notes = t.notes,
            )
        }
    }
}

/** Import networking: downloads HTML + image and delegates the pure mapping to [RecipeImporter]. */
class RecipeImportService(private val images: ImageStore) {

    suspend fun import(url: String): RecipeDraft = withContext(Dispatchers.IO) {
        val clean = url.trim()
        val (html, finalUrl) = download(clean)
        val imported: ImportedRecipe = RecipeImporter.parse(decode(html, html.toString(Charsets.UTF_8)), finalUrl)
        draft(imported, finalUrl, clean)
    }

    /** Downloads the page (decoded text and final URL) to analyze it here or send it to the server AI. */
    suspend fun fetchPage(url: String): Pair<String, String> = fetchText(url)

    /** Draft from already downloaded HTML, or null if there's no structured recipe data. */
    suspend fun draftFromHtmlOrNull(html: String, finalUrl: String, sourceUrl: String): RecipeDraft? = withContext(Dispatchers.IO) {
        val imported = try {
            RecipeImporter.parse(html, finalUrl)
        } catch (e: RecipeNotFoundException) {
            return@withContext null
        }
        draft(imported, finalUrl, sourceUrl)
    }

    /**
     * Imports from already loaded HTML (e.g. Discover's in-app browser, useful with sites that block
     * automated downloads). If there's no recipe in that HTML, downloading the URL is tried.
     */
    suspend fun importFromHtml(html: String, url: String): RecipeDraft = withContext(Dispatchers.IO) {
        val imported = runCatching { RecipeImporter.parse(html, url) }.getOrNull()
        if (imported != null) draft(imported, url, url) else import(url)
    }

    /**
     * Discover: opens a post and checks whether it contains a recipe (JSON-LD). Without downloading images.
     * @throws IOException if the page couldn't be downloaded (it'll be retried).
     */
    suspend fun classifyPost(url: String, now: Long): com.panko.core.PostRecipeInfo = withContext(Dispatchers.IO) {
        val (bytes, finalUrl) = download(url.trim(), connectTimeoutMs = 10_000, readTimeoutMs = 15_000)
        com.panko.core.DiscoverClassifier.classify(decode(bytes, bytes.toString(Charsets.UTF_8)), finalUrl, now)
    }

    /** Downloads a page as text (to discover feeds). Returns the text and the final URL. */
    suspend fun fetchText(url: String): Pair<String, String> = withContext(Dispatchers.IO) {
        val (bytes, finalUrl) = download(url.trim())
        decode(bytes, bytes.toString(Charsets.UTF_8)) to finalUrl
    }

    /** Draft (with photos) of an already analyzed recipe, e.g. the one preloaded in the Discover feed. */
    suspend fun draftFrom(imported: ImportedRecipe, finalUrl: String, sourceUrl: String): RecipeDraft =
        withContext(Dispatchers.IO) { draft(imported, finalUrl, sourceUrl) }

    private fun draft(imported: ImportedRecipe, finalUrl: String, sourceUrl: String): RecipeDraft {
        fun fetchImage(img: String): ByteArray? =
            runCatching { download(URL(URL(finalUrl), img).toString()).first }.getOrNull()
                ?.let { images.jpegFromBytes(it) }
        val image = imported.imageUrl?.let(::fetchImage)
        val mainHash = image?.let(ImageStore::sha256)
        val extras = imported.extraImageUrls.mapNotNull(::fetchImage)
            .distinctBy(ImageStore::sha256)
            .filter { ImageStore.sha256(it) != mainHash }
        return RecipeDraft(
            title = imported.title,
            summary = imported.summary,
            servings = imported.servings,
            prepMinutes = imported.prepMinutes,
            cookMinutes = imported.cookMinutes,
            sourceUrl = sourceUrl,
            sourceName = imported.sourceName,
            ingredientsText = imported.ingredientsText,
            stepsText = imported.stepsText,
            nutrition = imported.nutrition,
            imageJpeg = image,
            extraImagesJpeg = extras,
        )
    }

    /** Re-decodes if the page declares a charset other than UTF-8 in <meta charset>. */
    private fun decode(bytes: ByteArray, utf8: String): String {
        val declared = Regex("<meta[^>]+charset=[\"']?([A-Za-z0-9_-]+)", RegexOption.IGNORE_CASE)
            .find(utf8.take(4096))?.groupValues?.get(1)
        if (declared == null || declared.equals("utf-8", true)) return utf8
        return runCatching { String(bytes, charset(declared)) }.getOrDefault(utf8)
    }

    /** GET following redirects (also http → https). Returns bytes and the final URL. */
    private fun download(url: String, connectTimeoutMs: Int = 15_000, readTimeoutMs: Int = 20_000): Pair<ByteArray, String> {
        var current = url
        repeat(6) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                setRequestProperty("User-Agent", USER_AGENT)
                setRequestProperty("Accept", "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml,image/*,*/*;q=0.8")
                setRequestProperty("Accept-Language", "es-ES,es;q=0.9,en;q=0.8")
            }
            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val location = conn.getHeaderField("Location") ?: throw IOException(AppLocale.str(R.string.data_redirect_no_target))
                    current = URL(URL(current), location).toString()
                    return@repeat
                }
                if (code !in 200..299) throw IOException(AppLocale.str(R.string.data_page_error, code))
                return conn.inputStream.use { it.readBytes() } to current
            } finally {
                conn.disconnect()
            }
        }
        throw IOException(AppLocale.str(R.string.data_too_many_redirects))
    }

    companion object {
        const val USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
    }
}
