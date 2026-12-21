package com.panko.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import com.panko.app.R
import com.panko.core.OcrTextCleaner
import com.panko.i18n.AppLocale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/** Files received via share / "Open with" pending to go to the editor (picked up by ImportHost). */
sealed interface SharedMedia {
    data class Images(val uris: List<Uri>) : SharedMedia
    data class Pdf(val uri: Uri) : SharedMedia
    /** `.panko` file (backup or recipe) → the "Import file" flow. */
    data class PankoFile(val uri: Uri) : SharedMedia
}

/**
 * Recipe import from images and PDF (camera, gallery, share / "Open with"). Always ends in a draft for the editor.
 * Local first, like iOS (Vision), so it works offline and signed out:
 *
 * - PDF with extractable text (PdfRenderer, Android 15+) → [RecipeDraft.fromText].
 * - Image, or PDF without text (scanned, or any PDF before Android 15: its first [MAX_PDF_PAGES] pages rendered) →
 *   on-device OCR ([TextOcr], ML Kit; none in the foss flavor) → [OcrTextCleaner] → [RecipeDraft.fromText].
 * - If the local text has no ingredients or steps and the account has server AI ([recognizer]), the AI result is used.
 * - Nothing read: the draft carries the images as photos and [Result.recognized] = false to warn the user.
 */
class MediaImportService(
    private val context: Context,
    private val images: ImageStore,
    /** On-device OCR; null in builds without one (foss flavor): images then go only to the server [recognizer]. */
    private val ocr: TextOcr? = com.panko.flavor.Flavor.textOcr,
) {

    data class Result(val draft: RecipeDraft, val recognized: Boolean)

    /** This build reads text from images on the device (false in the foss flavor: only the server does). */
    val onDeviceOcr: Boolean get() = ocr != null

    /**
     * Server AI recognition from pages/photos (JPEG) and, if any, the text extracted from the PDF.
     * null = not available (signed out, or the account has no AI for that kind): ARCHITECTURE §8.
     */
    fun interface Recognizer {
        /** [pdf]: bytes of the original PDF (null for photos). */
        suspend fun recognize(pagesJpeg: List<ByteArray>, extractedText: String?, pdf: ByteArray?): RecipeDraft?
    }

    @Volatile
    var recognizer: Recognizer? = null

    suspend fun fromImages(uris: List<Uri>): Result = withContext(Dispatchers.IO) {
        val jpegs = uris.mapNotNull { images.jpegFromUri(it) }
        require(jpegs.isNotEmpty()) { AppLocale.str(R.string.data_image_read_failed) }
        val text = ocr?.recognizeAll(jpegs.take(MAX_PDF_PAGES))
        // No fallback title: a photo's name (IMG_2024…) isn't one.
        resolve(localDraft(text, null), pages = jpegs, extractedText = null, pdf = null)
    }

    suspend fun fromPdf(uri: Uri): Result = withContext(Dispatchers.IO) {
        val pfd = context.contentResolver.openFileDescriptor(uri, "r") ?: error(AppLocale.str(R.string.data_pdf_open_failed))
        val (text, pages) = pfd.use { fd ->
            PdfRenderer(fd).use { pdf ->
                val text = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) extractText(pdf) else null
                // With text the pages aren't needed, unless there's a recognizer (they give it context: photos, layout).
                val pages = if (text.isNullOrBlank() || recognizer != null) renderPages(pdf) else emptyList()
                text to pages
            }
        }
        val title = context.uriDisplayName(uri)?.let(::titleFromFileName)
        // No text layer (scanned, or Android < 15 where PdfRenderer can't extract it): OCR of the rendered pages.
        val localText = text?.takeIf { it.isNotBlank() } ?: ocr?.recognizeAll(pages)
        val result = resolve(localDraft(localText, title), pages, text, pdf = {
            runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
        }, attachPages = false)
        require(result.recognized || pages.isNotEmpty()) { AppLocale.str(R.string.data_pdf_no_pages) }
        if (result.recognized || result.draft.title.isNotBlank()) result
        else result.copy(draft = result.draft.copy(title = title ?: ""))
    }

    /** Local draft if it's a recipe; otherwise the server AI's (if any); otherwise the local text or just the photos. */
    private suspend fun resolve(
        local: RecipeDraft?,
        pages: List<ByteArray>,
        extractedText: String?,
        pdf: (suspend () -> ByteArray?)?,
        attachPages: Boolean = true,
    ): Result {
        if (local != null && isRecipe(local)) return Result(local, recognized = true)
        recognizer?.let { r ->
            r.recognize(pages, extractedText, pdf?.invoke())?.let {
                return Result(if (attachPages) withPhotos(it, pages) else it, recognized = true)
            }
        }
        // Some text but no recipe structure: still better than an empty draft (the user fixes it in the editor).
        if (local != null) return Result(local, recognized = true)
        return Result(withPhotos(RecipeDraft(), pages), recognized = false)
    }

    private fun withPhotos(draft: RecipeDraft, jpegs: List<ByteArray>): RecipeDraft =
        if (draft.imageJpeg != null || jpegs.isEmpty()) draft
        else draft.copy(imageJpeg = jpegs.first(), extraImagesJpeg = draft.extraImagesJpeg + jpegs.drop(1))

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.VANILLA_ICE_CREAM)
    private fun extractText(pdf: PdfRenderer): String? = runCatching {
        (0 until minOf(pdf.pageCount, MAX_TEXT_PAGES)).joinToString("\n") { i ->
            pdf.openPage(i).use { page -> page.textContents.joinToString("\n") { it.text } }
        }.trim()
    }.getOrNull()

    private fun renderPages(pdf: PdfRenderer): List<ByteArray> =
        (0 until minOf(pdf.pageCount, MAX_PDF_PAGES)).mapNotNull { i ->
            runCatching {
                pdf.openPage(i).use { page ->
                    val scale = RENDER_WIDTH.toFloat() / page.width.coerceAtLeast(1)
                    val w = RENDER_WIDTH
                    val h = (page.height * scale).toInt().coerceIn(1, RENDER_WIDTH * 3)
                    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    bitmap.eraseColor(Color.WHITE) // pages are transparent by default
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    val out = ByteArrayOutputStream()
                    bitmap.compress(Bitmap.CompressFormat.JPEG, 90, out)
                    bitmap.recycle()
                    out.toByteArray()
                }
            }.getOrNull()
        }

    companion object {
        const val MAX_PDF_PAGES = 6
        private const val MAX_TEXT_PAGES = 20
        private const val RENDER_WIDTH = 1600

        /** Draft from local (OCR or PDF) text; null if there's no text. [fallbackTitle] if the parser finds none. */
        fun localDraft(text: String?, fallbackTitle: String?): RecipeDraft? {
            if (text.isNullOrBlank()) return null
            val draft = RecipeDraft.fromText(text)
            return if (draft.title.isBlank() && !fallbackTitle.isNullOrBlank()) draft.copy(title = fallbackTitle) else draft
        }

        /** The text had recipe structure (it's not just a title or loose text). */
        fun isRecipe(draft: RecipeDraft): Boolean = draft.ingredientsText.isNotBlank() || draft.stepsText.isNotBlank()

        fun titleFromFileName(name: String): String =
            name.substringBeforeLast('.').replace('_', ' ').replace('-', ' ').trim()
    }
}
