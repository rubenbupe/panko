package com.panko.data

import com.panko.core.OcrTextCleaner

/**
 * On-device text recognition: the lines of one image (JPEG), in reading order. Empty if nothing was read. Provided by
 * the build flavor ([com.panko.flavor.Flavor.textOcr]: ML Kit in the full flavor, none in the foss flavor).
 */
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
