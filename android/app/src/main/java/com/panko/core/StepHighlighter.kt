package com.panko.core

/**
 * "Smart highlights" in a step's text: mentioned ingredients, durations
 * (tap → timer) and temperatures. Ranges over the original text, without overlaps and sorted.
 */
object StepHighlighter {
    sealed interface Kind {
        /** Index in the list of ingredient lines passed to [highlight]. */
        data class Ingredient(val lineIndex: Int) : Kind
        data class Duration(val seconds: Int) : Kind
        data class Temp(val value: Int, val unit: String) : Kind
    }

    data class Highlight(val start: Int, val end: Int, val kind: Kind)

    private val wordRegex = Regex("\\p{L}+")

    /** Meaningful words (normalized and singularized) of an ingredient's name, with a recipe language's words ([Lexicon.keywordWords]). */
    fun keywords(ingredientLine: String, kw: KeywordWords = Lexicon.keywordWords(null)): List<String> {
        val p = IngredientParser.parse(ingredientLine)
        if (p.isSection) return emptyList()
        // What's in parentheses or after a comma is usually a clarification ("(opcional)", ", picada").
        // Also what follows a clause word (", para pincelar").
        var core = p.name.replace(Regex("\\([^)]*\\)?"), " ").substringBefore(',').substringBefore(';')
        kw.clauseRegex.find(core)?.let { core = core.substring(0, it.range.first) }
        return wordRegex.findAll(TextUtils.normalize(core)).map { it.value }
            .filter { it.length >= 3 && it !in kw.ignoredWords }
            .map { Lexicon.stem(it, kw) }
            .distinct()
            .toList()
    }

    /**
     * Two hits of the same ingredient are joined across a gap of spaces and letters with at most one word, a stopword
     * ("aceite de oliva").
     */
    private fun isJoinable(gap: String, kw: KeywordWords): Boolean {
        if (!gap.all { it == ' ' || it.isLetter() }) return false
        val words = wordRegex.findAll(TextUtils.normalize(gap)).map { it.value }.toList()
        return words.size <= 1 && words.all { it in kw.stopwords }
    }

    fun highlight(step: String, ingredientLines: List<String>): List<Highlight> {
        val fixed = mutableListOf<Highlight>()
        TimerDetector.matches(step).forEach { fixed += Highlight(it.start, it.end, Kind.Duration(it.seconds)) }
        TemperatureDetector.detect(step).forEach { t ->
            if (fixed.none { overlaps(it, t.start, t.end) }) fixed += Highlight(t.start, t.end, Kind.Temp(t.value, t.unit))
        }

        // Word → first ingredient containing it.
        val owner = HashMap<String, Int>()
        val (kw, lang) = recipeContext(listOf(step) + ingredientLines)
        val keys = ingredientLines.mapIndexed { index, line -> index to keywords(line, kw) }.filter { it.second.isNotEmpty() }
        for ((index, words) in keys) words.forEach { if (it !in owner) owner[it] = index }
        val ingredientHits = mutableListOf<Highlight>()
        if (owner.isNotEmpty()) {
            for (m in wordRegex.findAll(step)) {
                val w = TextUtils.normalize(m.value)
                if (w.length < 3 || w in kw.ignoredWords) continue
                val s = Lexicon.stem(w, kw)
                val idx = owner[s]
                    ?: lang?.let { l -> keys.firstOrNull { (_, ws) -> ws.any { keywordMatches(w, s, it, l) } }?.first }
                    ?: continue
                val start = m.range.first
                val end = m.range.last + 1
                if (fixed.any { overlaps(it, start, end) }) continue
                val prev = ingredientHits.lastOrNull()
                if (prev != null && (prev.kind as Kind.Ingredient).lineIndex == idx && isJoinable(step.substring(prev.end, start), kw)) {
                    ingredientHits[ingredientHits.lastIndex] = prev.copy(end = end)
                } else {
                    ingredientHits += Highlight(start, end, Kind.Ingredient(idx))
                }
            }
        }
        return (fixed + ingredientHits).sortedBy { it.start }
    }

    /** Indices of the ingredients mentioned in the step (in list order). */
    fun mentionedIngredients(step: String, ingredientLines: List<String>): List<Int> =
        highlight(step, ingredientLines).mapNotNull { (it.kind as? Kind.Ingredient)?.lineIndex }.distinct().sorted()

    private val textWordRegex = Regex("[\\p{L}\\p{N}]+")

    /**
     * Language context of a recipe text (step and ingredient lines): the keyword words of its guessed language (with
     * the base languages', [Lexicon.keywordWords]) and, if that language's lexicon glues words (de, nl, eu…), the
     * language whose compound/inflection rules apply (null: exact word matches only).
     */
    private fun recipeContext(texts: List<String>): Pair<KeywordWords, String?> {
        val lang = Lexicon.guessLanguage(texts.flatMap { t -> textWordRegex.findAll(TextUtils.normalize(t)).map { it.value } })
        return Lexicon.keywordWords(lang) to lang?.takeIf { it in Lexicon.morphologyLanguages }
    }

    /** A step word (folded, and its stem) matches an ingredient keyword: equal stems, or one contains the other as a compound part / inflected form. */
    private fun keywordMatches(folded: String, stemmed: String, keyword: String, lang: String): Boolean =
        stemmed == keyword || Lexicon.containsKeyword(folded, keyword, lang) || Lexicon.containsKeyword(keyword, stemmed, lang)

    private fun overlaps(h: Highlight, start: Int, end: Int) = start < h.end && h.start < end
}
