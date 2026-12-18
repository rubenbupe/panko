package com.panko.core

/**
 * Cleanup of OCR-recognized lines before handing them to [TextRecipeParser]: joins lines that continue the previous
 * sentence (OCR breaks paragraphs at line wraps) and collapses runs of blank lines. Port of PankoKit OCRTextCleaner.
 */
object OcrTextCleaner {
    fun clean(lines: List<String>): String {
        val out = mutableListOf<String>()
        for (raw in lines) {
            val line = raw.trim()
            if (line.isEmpty()) {
                if (out.lastOrNull()?.isNotEmpty() == true) out.add("")
                continue
            }
            val last = out.lastOrNull()
            if (last != null && last.isNotEmpty() && isContinuation(line, last)) {
                out[out.size - 1] = if (last.endsWith("-")) last.dropLast(1) + line else "$last $line"
            } else {
                out.add(line)
            }
        }
        return out.joinToString("\n").trim()
    }

    internal fun isContinuation(line: String, previous: String): Boolean {
        val first = line.firstOrNull() ?: return false
        if (!first.isLowerCase()) return false
        val end = previous.lastOrNull() ?: return false
        if (end in ".:!?") return false
        // A short ingredient ("sal", "pimienta") on its own line isn't a continuation.
        val prevStartsWithQuantity = previous.first().isDigit() || previous.first() in "-•*·"
        val lineIsShort = words(line) <= 3
        if (prevStartsWithQuantity && lineIsShort && words(previous) <= 6) return false
        return words(previous) >= 4
    }

    private fun words(s: String) = s.split(' ').count { it.isNotEmpty() }
}
