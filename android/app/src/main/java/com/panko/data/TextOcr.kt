package com.panko.data

import android.graphics.BitmapFactory
import android.util.Log
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.panko.core.OcrTextCleaner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** On-device text recognition: the lines of one image (JPEG), in reading order. Empty if nothing was read. */
fun interface TextOcr {
    suspend fun recognize(jpeg: ByteArray): List<String>

    /** Lines of every page, a blank line between pages, cleaned for [com.panko.core.TextRecipeParser]. */
    suspend fun recognizeAll(pagesJpeg: List<ByteArray>): String {
        val lines = mutableListOf<String>()
        for (page in pagesJpeg) {
            lines += runCatching { recognize(page) }.getOrElse { emptyList() }
            lines += ""
        }
        return OcrTextCleaner.clean(lines)
    }
}

/**
 * ML Kit Text Recognition with the bundled Latin model (in the APK: works offline and without Google Play's model
 * download). Covers the Latin-script languages Panko's lexicons have (es, en, ca, gl, eu, fr, it, de, nl, pt).
 */
class MlKitTextOcr : TextOcr {
    private val client by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

    override suspend fun recognize(jpeg: ByteArray): List<String> = withContext(Dispatchers.IO) {
        val bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) ?: return@withContext emptyList()
        try {
            val text = Tasks.await(client.process(InputImage.fromBitmap(bitmap, 0)))
            // Blocks come in reading order (columns included); lines within a block top to bottom.
            text.textBlocks.flatMap { block -> block.lines.map { it.text } }
        } catch (e: Exception) {
            Log.w("PankoOcr", "Text recognition failed", e)
            emptyList()
        } finally {
            bitmap.recycle()
        }
    }
}
