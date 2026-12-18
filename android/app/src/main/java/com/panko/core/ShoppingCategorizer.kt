package com.panko.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

fun categorize(name: String): String = ShoppingCategorizer.categorize(name)

/** Shopping aisles and dictionary classification (shared/data/aisles.json; fixture shared/fixtures/categories.json). */
object ShoppingCategorizer {
    data class Aisle(val id: String, private val spanish: String) {
        /** Translated name (docs/I18N.md: aisles are stored by id and shown in the app language). */
        val label: String get() = labelRes[id]?.let { com.panko.i18n.AppLocale.strOr(it, spanish) } ?: spanish
    }

    private val labelRes = mapOf(
        "produce" to com.panko.app.R.string.aisle_produce,
        "meat" to com.panko.app.R.string.aisle_meat,
        "dairy" to com.panko.app.R.string.aisle_dairy,
        "bakery" to com.panko.app.R.string.aisle_bakery,
        "pantry" to com.panko.app.R.string.aisle_pantry,
        "spices" to com.panko.app.R.string.aisle_spices,
        "frozen" to com.panko.app.R.string.aisle_frozen,
        "drinks" to com.panko.app.R.string.aisle_drinks,
        "other" to com.panko.app.R.string.aisle_other,
    )

    val aisles: List<Aisle> = listOf(
        Aisle("produce", "Frutas y verduras"),
        Aisle("meat", "Carne y pescado"),
        Aisle("dairy", "Lácteos y huevos"),
        Aisle("bakery", "Panadería"),
        Aisle("pantry", "Despensa"),
        Aisle("spices", "Especias"),
        Aisle("frozen", "Congelados"),
        Aisle("drinks", "Bebidas"),
        Aisle("other", "Otros"),
    )

    fun label(id: String): String = (aisles.firstOrNull { it.id == id } ?: aisles.last()).label
    fun order(id: String): Int = aisles.indexOfFirst { it.id == id }.let { if (it < 0) aisles.size else it }

    private class Term(val words: List<String>, val length: Int, val category: String)

    /** One-word terms of a language that glues words (compounds, inflections), for matching inside a word. */
    private class MorphologyTerms(val lang: String, val terms: Map<String, String>)

    private class AisleIndex(
        val regular: Map<String, List<Term>>,
        val forced: Map<String, List<Term>>,
        val regularParts: List<MorphologyTerms>,
        val forcedParts: List<MorphologyTerms>,
    )

    /**
     * Aisle dictionary generated from the Open Food Facts ingredients taxonomy (shared/data/aisles.json, ODbL 1.0;
     * regenerate with shared/aisles/build_aisles.py), packaged as a Java resource. Shape:
     * `{languages, aisles: {lang: {aisle: [terms]}}, forced: {lang: {aisle: [terms]}}}`; terms are already normalized.
     */
    internal val aisleJson: JsonObject by lazy {
        val stream = ShoppingCategorizer::class.java.getResourceAsStream("/aisles.json")
            ?: error("aisles.json resource missing (android/app/build.gradle.kts packages shared/data)")
        Json.parseToJsonElement(stream.bufferedReader(Charsets.UTF_8).use { it.readText() }).jsonObject
    }

    /** Terms of every language merged by aisle (union, first language's order first). */
    internal fun mergedTerms(key: String): Map<String, Set<String>> {
        val out = LinkedHashMap<String, LinkedHashSet<String>>()
        for ((_, byAisle) in aisleJson[key]?.jsonObject ?: JsonObject(emptyMap())) {
            for ((category, terms) in byAisle.jsonObject) {
                val set = out.getOrPut(category) { LinkedHashSet() }
                for (t in terms.jsonArray) set += t.jsonPrimitive.content
            }
        }
        return out
    }

    private val index: AisleIndex by lazy {
        fun build(key: String): Map<String, List<Term>> {
            val result = HashMap<String, MutableList<Term>>()
            for ((category, terms) in mergedTerms(key)) {
                for (term in terms) {
                    val words = term.split(' ')
                    result.getOrPut(words[0]) { mutableListOf() }.add(Term(words, term.length, category))
                }
            }
            return result
        }
        fun buildParts(key: String): List<MorphologyTerms> {
            val byLang = aisleJson[key]?.jsonObject ?: return emptyList()
            return Lexicon.morphologyLanguages.mapNotNull { lang ->
                val byAisle = byLang[lang]?.jsonObject ?: return@mapNotNull null
                val terms = LinkedHashMap<String, String>()
                for ((aisle, list) in byAisle) {
                    for (t in list.jsonArray) {
                        val term = t.jsonPrimitive.content
                        if (' ' !in term) terms.putIfAbsent(term, aisle)
                    }
                }
                MorphologyTerms(lang, terms)
            }
        }
        AisleIndex(regular = build("aisles"), forced = build("forced"), regularParts = buildParts("aisles"), forcedParts = buildParts("forced"))
    }

    private val wordRegex = Regex("[\\p{L}\\p{N}]+")

    /** Same as words() in core: lowercase, no accents, split on anything that is not a letter or digit. */
    internal fun words(name: String): List<String> = wordRegex.findAll(TextUtils.normalize(name)).map { it.value }.toList()

    /** A word matches a term word as is or with a plural suffix of any lexicon ("tomates" → "tomate"). */
    private fun wordMatches(word: String, term: String) =
        word == term || Lexicon.merged.pluralSuffixes.any { word == term + it }

    /**
     * Longest term that appears as whole words (each word may carry a plural -s/-es) or, for a language that glues
     * words, as part of one word (Knoblauchzehen ⊃ knoblauch, tipularekin ⊃ tipula); ties go to the earliest.
     * Lengths are UTF-16 units, like JS `.length` in core.
     */
    private fun longestMatch(words: List<String>, index: Map<String, List<Term>>, parts: List<MorphologyTerms>): String? {
        var best: String? = null
        var bestLength = 0
        for (start in words.indices) {
            val word = words[start]
            for (p in parts) {
                for (part in Lexicon.keywordCandidates(word, p.lang)) {
                    val category = p.terms[part] ?: continue
                    if (part.length > bestLength) {
                        best = category
                        bestLength = part.length
                    }
                }
            }
            val keys = linkedSetOf(word)
            for (suffix in Lexicon.merged.pluralSuffixes) if (word.endsWith(suffix)) keys.add(word.dropLast(suffix.length))
            for (key in keys) {
                for (term in index[key].orEmpty()) {
                    if (term.length <= bestLength || start + term.words.size > words.size) continue
                    if (term.words.indices.all { wordMatches(words[start + it], term.words[it]) }) {
                        best = term.category
                        bestLength = term.length
                    }
                }
            }
        }
        return best
    }

    /** Aisle of an item: a forced term wins; otherwise the longest dictionary term found; otherwise "other". */
    fun categorize(name: String): String {
        val ws = words(name)
        return longestMatch(ws, index.forced, index.forcedParts) ?: longestMatch(ws, index.regular, index.regularParts) ?: "other"
    }
}
