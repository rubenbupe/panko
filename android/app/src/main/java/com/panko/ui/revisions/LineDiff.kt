package com.panko.ui.revisions

import com.panko.core.RecipeText

/**
 * Client-side line diff for ingredients/steps (flattened to lines, section headers as "Name:").
 * LCS over the lines between the common prefix and suffix; unchanged runs far from a change are collapsed.
 */
object LineDiff {
    sealed interface Row {
        data class Same(val text: String) : Row
        data class Added(val text: String) : Row
        data class Removed(val text: String) : Row
        /** Unchanged lines hidden behind "N unchanged lines". */
        data class Collapsed(val lines: List<String>) : Row
    }

    /** Lines of context kept around each change. */
    private const val CONTEXT = 1
    /** Above this many cells the middle is shown as all-removed + all-added instead of an LCS. */
    private const val MAX_CELLS = 1_000_000

    fun isHeader(line: String) = RecipeText.isSection(line)

    /** Raw edit script (Same / Removed / Added). */
    fun diff(a: List<String>, b: List<String>): List<Row> {
        var start = 0
        while (start < a.size && start < b.size && a[start] == b[start]) start++
        var endA = a.size
        var endB = b.size
        while (endA > start && endB > start && a[endA - 1] == b[endB - 1]) { endA--; endB-- }
        val out = ArrayList<Row>()
        for (i in 0 until start) out += Row.Same(a[i])
        val midA = a.subList(start, endA)
        val midB = b.subList(start, endB)
        if (midA.size.toLong() * midB.size > MAX_CELLS) {
            midA.forEach { out += Row.Removed(it) }
            midB.forEach { out += Row.Added(it) }
        } else {
            val n = midA.size
            val m = midB.size
            // lcs[i][j] = LCS length of midA[i..] and midB[j..]
            val lcs = Array(n + 1) { IntArray(m + 1) }
            for (i in n - 1 downTo 0) for (j in m - 1 downTo 0) {
                lcs[i][j] = if (midA[i] == midB[j]) lcs[i + 1][j + 1] + 1 else maxOf(lcs[i + 1][j], lcs[i][j + 1])
            }
            var i = 0
            var j = 0
            while (i < n || j < m) {
                when {
                    i < n && j < m && midA[i] == midB[j] -> { out += Row.Same(midA[i]); i++; j++ }
                    j < m && (i == n || lcs[i][j + 1] >= lcs[i + 1][j]) -> { out += Row.Added(midB[j]); j++ }
                    else -> { out += Row.Removed(midA[i]); i++ }
                }
            }
        }
        for (i in endA until a.size) out += Row.Same(a[i])
        // Within a change block, removals before additions read better.
        return reorderBlocks(out)
    }

    private fun reorderBlocks(rows: List<Row>): List<Row> {
        val out = ArrayList<Row>(rows.size)
        var i = 0
        while (i < rows.size) {
            if (rows[i] is Row.Same) { out += rows[i]; i++; continue }
            val block = ArrayList<Row>()
            while (i < rows.size && rows[i] !is Row.Same) { block += rows[i]; i++ }
            out += block.filterIsInstance<Row.Removed>()
            out += block.filterIsInstance<Row.Added>()
        }
        return out
    }

    /** Edit script with unchanged runs collapsed (keeping [CONTEXT] lines next to each change). */
    fun rows(a: List<String>, b: List<String>): List<Row> {
        val raw = diff(a, b)
        if (raw.none { it !is Row.Same }) return if (raw.isEmpty()) raw else listOf(Row.Collapsed(raw.map { (it as Row.Same).text }))
        val out = ArrayList<Row>()
        var i = 0
        while (i < raw.size) {
            if (raw[i] !is Row.Same) { out += raw[i]; i++; continue }
            val runStart = i
            while (i < raw.size && raw[i] is Row.Same) i++
            val run = raw.subList(runStart, i).map { (it as Row.Same).text }
            val keepHead = if (runStart > 0) CONTEXT else 0
            val keepTail = if (i < raw.size) CONTEXT else 0
            if (run.size <= keepHead + keepTail + 1) {
                run.forEach { out += Row.Same(it) }
            } else {
                run.take(keepHead).forEach { out += Row.Same(it) }
                out += Row.Collapsed(run.subList(keepHead, run.size - keepTail))
                run.takeLast(keepTail).forEach { out += Row.Same(it) }
            }
        }
        return out
    }
}
