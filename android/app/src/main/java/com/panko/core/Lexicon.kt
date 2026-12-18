package com.panko.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormatSymbols
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor

/** One language's lexicon (shared/data/lexicon/<lang>.json, schema shared/schema/lexicon.schema.json). Words are folded. */
@Serializable
data class LexiconFile(
    val language: String,
    /** CLDR plural rules by category (`other` implied). */
    val pluralRules: Map<String, String> = emptyMap(),
    val units: Map<String, LexiconUnit> = emptyMap(),
    val caseSensitiveUnitAliases: Map<String, String> = emptyMap(),
    val articles: List<String> = emptyList(),
    val rangeWords: List<String> = emptyList(),
    val ofWords: List<String> = emptyList(),
    val durations: Map<String, List<String>> = emptyMap(),
    val temperatureWords: List<String> = emptyList(),
    val stopwords: List<String> = emptyList(),
    val ignoredWords: List<String> = emptyList(),
    val clauseWords: List<String> = emptyList(),
    val qualifierWords: List<String> = emptyList(),
    val stemRules: List<StemRule> = emptyList(),
    val pluralSuffixes: List<String> = emptyList(),
    val addVerbs: List<String> = emptyList(),
    val listConjunctions: List<String> = emptyList(),
    val textImport: TextImportWords = TextImportWords(),
    val nutrition: Map<String, NutritionEntry> = emptyMap(),
    /** Plural rules of a regional variant (`pt-PT`) that differs from [pluralRules]. */
    val regionalPluralRules: Map<String, Map<String, String>> = emptyMap(),
    /** Compound nouns written as one word (de, nl): keywords match at the start or end of a longer word. */
    val compounds: CompoundRules? = null,
    /** Endings glued to nouns (eu): a keyword matches keyword + ending. */
    val inflectionSuffixes: InflectionRules? = null,
    /** Names written when the person left one empty ("Sin título"). */
    val defaultNames: DefaultNames? = null,
    // `conversionText` (TS import-time measurement converter) is not used on Android: ignored when decoding.
)

@Serializable
data class CompoundRules(val minKeywordLength: Int, val minRestLength: Int, val linkingElements: List<String> = emptyList())

@Serializable
data class DefaultNames(val untitledRecipe: String, val unnamed: String)

@Serializable
data class InflectionRules(val suffixes: List<String>, val minStemLength: Int)

@Serializable
data class LexiconUnit(val aliases: List<String> = emptyList(), val display: Map<String, String>? = null)

@Serializable
data class StemRule(val suffix: String, val minLength: Int)

@Serializable
data class TextImportWords(
    val ingredientHeaders: List<String> = emptyList(),
    val stepHeaders: List<String> = emptyList(),
    val noteHeaders: List<String> = emptyList(),
    val notInlineHeaders: List<String> = emptyList(),
    val servingsNouns: List<String> = emptyList(),
    val servingsPrefixes: List<String> = emptyList(),
    val yieldNouns: List<String> = emptyList(),
    val stepWords: List<String> = emptyList(),
)

@Serializable
data class NutritionEntry(val label: String, val aliases: List<String> = emptyList())

/** shared/data/units.json (schema shared/schema/units.schema.json). */
@Serializable
data class UnitsData(
    val units: Map<String, UnitInfo>,
    val conversions: Conversions,
    val durations: Map<String, DurationInfo>,
)

@Serializable
data class UnitInfo(
    val dimension: String,
    val system: String,
    val toBase: Double? = null,
    val symbols: List<String> = emptyList(),
    val format: UnitFormat? = null,
)

@Serializable
data class UnitFormat(val maxFractionDigits: Int, val wholeFrom: Double? = null)

@Serializable
data class Conversions(
    val metric: Map<String, List<ConversionCandidate>>,
    val imperial: Map<String, List<ConversionCandidate>>,
)

/** value = quantity × multiply ÷ divide[0] ÷ divide[1]…; `min` (inclusive) and `below` (exclusive) test that value. */
@Serializable
data class ConversionCandidate(
    val unit: String,
    val multiply: Double? = null,
    val divide: List<Double> = emptyList(),
    val min: Double? = null,
    val below: Double? = null,
) {
    fun apply(value: Double): Double {
        var v = if (multiply != null) value * multiply else value
        for (d in divide) v /= d
        return v
    }
}

@Serializable
data class DurationInfo(
    val seconds: Int,
    val inSteps: Boolean,
    val symbols: List<String> = emptyList(),
    val stepSymbols: List<String> = emptyList(),
)

/** shared/data/languages.json. */
@Serializable
data class LanguagesData(
    val ui: List<UiLanguage>,
    @SerialName("default") val defaultLanguage: String,
    val fallback: String,
)

@Serializable
data class UiLanguage(val code: String, val region: String, val name: String = code)

@Serializable
private data class LexiconIndex(val languages: List<String>)

/**
 * Words that decide an ingredient's keywords and how step words match them (highlights, tabular view):
 * [Lexicon.keywordWords].
 */
class KeywordWords(
    val stopwords: Set<String>,
    /** stopwords + ignoredWords. */
    val ignoredWords: Set<String>,
    val clauseWords: List<String>,
    val stemRules: List<StemRule>,
) {
    /** "para …", "to …", "for …": what follows a clause word is a purpose, not the ingredient. */
    val clauseRegex: Regex by lazy {
        Regex("(?<![\\p{L}\\p{N}_])(?:${Lexicon.alternation(clauseWords)})(?![\\p{L}\\p{N}_])", RegexOption.IGNORE_CASE)
    }
}

/** Every lexicon merged (detection uses all languages, whatever the UI language). */
class MergedLexicon(
    /** Folded word → canonical unit (lexicon aliases and units.json symbols). */
    val unitAliases: Map<String, String>,
    /** Exact-case word → canonical unit ("T" → tbsp). */
    val caseSensitiveUnitAliases: Map<String, String>,
    val articles: Set<String>,
    val rangeWords: Set<String>,
    val ofWords: Set<String>,
    /** Folded word → duration unit (lexicon words; symbols are in [Lexicon.units]). */
    val durationWords: Map<String, String>,
    val temperatureWords: Set<String>,
    val stopwords: Set<String>,
    /** stopwords + ignoredWords. */
    val ignoredWords: Set<String>,
    val clauseWords: List<String>,
    val qualifierWords: List<String>,
    val stemRules: List<StemRule>,
    val pluralSuffixes: List<String>,
    val addVerbs: Set<String>,
    val listConjunctions: List<String>,
    val ingredientHeaders: Set<String>,
    val stepHeaders: Set<String>,
    val noteHeaders: Set<String>,
    val notInlineHeaders: Set<String>,
    val servingsNouns: List<String>,
    val servingsPrefixes: List<String>,
    val yieldNouns: List<String>,
    val stepWords: Set<String>,
    /** Folded label or alias → nutrition field. */
    val nutritionLabels: Map<String, String>,
)

/**
 * Language data for recipe text (docs/I18N.md "Recipe-text languages"; port of core/src/domain/lexicon.ts). Detection
 * merges the lexicons of every language; display (unit names, decimal separator) uses the display locale = the app's
 * locale ([CoreText.locale], Spanish in JVM tests).
 *
 * Data: shared/data/lexicon/<lang>.json, units.json and languages.json, packaged as Java resources straight from
 * shared/data (android/app/build.gradle.kts), loaded lazily.
 */
object Lexicon {
    private val json = Json { ignoreUnknownKeys = true }

    private fun resource(path: String): String {
        val stream = Lexicon::class.java.getResourceAsStream(path)
            ?: error("$path resource missing (android/app/build.gradle.kts packages shared/data)")
        return stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
    }

    val languagesData: LanguagesData by lazy { json.decodeFromString(LanguagesData.serializer(), resource("/languages.json")) }
    val units: UnitsData by lazy { json.decodeFromString(UnitsData.serializer(), resource("/units.json")) }

    /** Lexicons in merge order (shared/data/lexicon/index.json). */
    val lexicons: Map<String, LexiconFile> by lazy {
        val index = json.decodeFromString(LexiconIndex.serializer(), resource("/lexicon/index.json"))
        index.languages.associateWith { json.decodeFromString(LexiconFile.serializer(), resource("/lexicon/$it.json")) }
    }

    /** Languages with a lexicon (detection uses all of them). */
    val lexiconLanguages: List<String> get() = lexicons.keys.toList()
    /** Languages of the app's interface. */
    val uiLanguages: List<String> get() = languagesData.ui.map { it.code }
    val defaultLanguage: String get() = languagesData.defaultLanguage
    val fallbackLanguage: String get() = languagesData.fallback

    /** Primary language subtag of a BCP 47 tag, lowercase (`es-MX` → `es`, `pt_BR` → `pt`); "" if none. */
    fun primaryLanguage(tag: String?): String = (tag ?: "").trim().lowercase().split('-', '_').first()

    /**
     * UI language for a tag: the entry with the same code (`pt-BR`), else the first entry of its language
     * (`pt-AO` → `pt-PT`, `es-MX` → `es`), else the fallback; null if the tag is empty.
     */
    fun uiLanguageOf(tag: String?): String? {
        val lang = primaryLanguage(tag)
        if (lang.isEmpty()) return null
        val full = normalizeTag(tag!!)
        languagesData.ui.firstOrNull { it.code == full }?.let { return it.code }
        return languagesData.ui.firstOrNull { primaryLanguage(it.code) == lang }?.code ?: fallbackLanguage
    }

    private val regionRegex = Regex("^[A-Za-z]{2}$")

    /** Normalized BCP 47 tag: `pt_br` → `pt-BR`, `ES` → `es`. */
    fun normalizeTag(tag: String): String {
        val parts = tag.trim().split('-', '_')
        val lang = parts[0].lowercase()
        val region = parts.getOrNull(1)
        return if (region != null && regionRegex.matches(region)) "$lang-${region.uppercase()}" else lang
    }

    /** Name of a UI language in itself (`Español`), for pickers. */
    fun languageName(code: String): String = languagesData.ui.firstOrNull { it.code == code }?.name ?: code

    /** BCP 47 tag for a UI language without a region (`es` → `es-ES`). */
    fun defaultRegion(lang: String): String = languagesData.ui.firstOrNull { it.code == lang }?.region ?: lang

    /** Lexicon of a language, or of the fallback language if there is none. */
    fun lexiconFor(lang: String?): LexiconFile = lexicons[primaryLanguage(lang)] ?: lexicons.getValue(fallbackLanguage)

    // ── Display locale ──

    /** Locale of what the shared code writes (unit names, decimal separator): the app's UI locale. */
    fun displayLocale(): Locale = CoreText.locale()

    /**
     * Display language: the locale's language if it has a lexicon (its UI variant when it has several: `pt-PT`), else
     * the fallback language.
     */
    fun displayLanguage(locale: Locale = displayLocale()): String {
        val tag = locale.toLanguageTag()
        val lang = primaryLanguage(tag)
        if (lang !in lexicons) return fallbackLanguage
        val ui = uiLanguageOf(tag)
        return if (ui != null && ui != lang && primaryLanguage(ui) == lang) ui else lang
    }

    /** Decimal separator of a locale ("," for es, "." for en). */
    fun decimalSeparator(locale: Locale = displayLocale()): Char = DecimalFormatSymbols.getInstance(locale).decimalSeparator

    // ── CLDR plural rules (from the lexicons, so every platform picks the same form) ──

    data class PluralOperands(val n: Double, val i: Double, val v: Double, val w: Double, val f: Double, val t: Double, val e: Double) {
        operator fun get(name: Char): Double = when (name) {
            'n' -> n
            'i' -> i
            'v' -> v
            'w' -> w
            'f' -> f
            't' -> t
            'e' -> e
            else -> error("unknown plural operand: $name")
        }
    }

    private val trailingZeros = Regex("\\.?0+$")

    /** CLDR operands of a non-negative number written in plain decimal notation (up to 6 decimals). */
    fun pluralOperands(value: Double): PluralOperands {
        val n = abs(value)
        val s = BigDecimal(n).setScale(6, RoundingMode.HALF_UP).toPlainString().replace(trailingZeros, "")
        val int = s.substringBefore('.')
        val frac = if ('.' in s) s.substringAfter('.') else ""
        val fracTrimmed = frac.trimEnd('0')
        return PluralOperands(
            n = n,
            i = int.toDouble(),
            v = frac.length.toDouble(),
            w = fracTrimmed.length.toDouble(),
            f = if (frac.isEmpty()) 0.0 else frac.toDouble(),
            t = if (fracTrimmed.isEmpty()) 0.0 else fracTrimmed.toDouble(),
            e = 0.0,
        )
    }

    private val orRegex = Regex("\\s+or\\s+")
    private val andRegex = Regex("\\s+and\\s+")
    private val relationRegex = Regex("^\\s*([niwvfte])\\s*(?:%\\s*(\\d+))?\\s*(!?=)\\s*([\\d.,\\s]+?)\\s*$")

    /** Does a CLDR rule ("i = 1 and v = 0", "n % 10 = 2..4 and n % 100 != 12..14") hold for these operands? */
    fun pluralRuleMatches(rule: String, ops: PluralOperands): Boolean = rule.split(orRegex).any { and ->
        and.split(andRegex).all { relation ->
            val m = relationRegex.find(relation) ?: error("unsupported plural rule: $relation")
            val operand = ops[m.groupValues[1][0]]
            val x = m.groupValues[2].takeIf { it.isNotEmpty() }?.let { operand % it.toDouble() } ?: operand
            val inList = m.groupValues[4].split(',').any { item ->
                val bounds = item.trim().split("..").map { it.toDouble() }
                if (bounds.size == 1) x == bounds[0] else x == floor(x) && x >= bounds[0] && x <= bounds[1]
            }
            if (m.groupValues[3] == "=") inList else !inList
        }
    }

    private val pluralOrder = listOf("zero", "one", "two", "few", "many")

    /**
     * CLDR plural category of a quantity in a language (its lexicon's `pluralRules`). The quantity is rounded to 3
     * decimals (as displayed), and a fraction below one reads like one unit ("½ taza", "½ cup").
     */
    fun pluralCategory(quantity: Double?, lang: String): String {
        var n = floor(abs(quantity ?: 1.0) * 1000 + 0.5) / 1000
        if (n > 0 && n < 1) n = 1.0
        val lexicon = lexiconFor(lang)
        val rules = lexicon.regionalPluralRules[normalizeTag(lang)] ?: lexicon.pluralRules
        val ops = pluralOperands(n)
        for (category in pluralOrder) {
            val rule = rules[category] ?: continue
            if (pluralRuleMatches(rule, ops)) return category
        }
        return "other"
    }

    // ── Merged lexicon (detection) ──

    val merged: MergedLexicon by lazy { buildMerged() }

    private fun buildMerged(): MergedLexicon {
        val all = lexicons.values.toList()
        fun flat(pick: (LexiconFile) -> List<String>): List<String> = all.flatMap(pick).distinct()
        val unitAliases = LinkedHashMap<String, String>()
        for ((unit, info) in units.units) for (s in info.symbols) unitAliases[s.lowercase()] = unit
        val caseSensitive = LinkedHashMap<String, String>()
        val durationWords = LinkedHashMap<String, String>()
        val nutritionLabels = LinkedHashMap<String, String>()
        val stemRules = mutableListOf<StemRule>()
        for (lex in all) {
            for ((unit, entry) in lex.units) for (a in entry.aliases) unitAliases.putIfAbsent(a, unit)
            for ((word, unit) in lex.caseSensitiveUnitAliases) caseSensitive.putIfAbsent(word, unit)
            for ((unit, ws) in lex.durations) for (w in ws) durationWords.putIfAbsent(w, unit)
            for ((field, entry) in lex.nutrition) {
                for (w in listOf(fold(entry.label)) + entry.aliases) nutritionLabels.putIfAbsent(w, field)
            }
            for (r in lex.stemRules) if (r !in stemRules) stemRules += r
        }
        val stopwords = flat { it.stopwords }.toSet()
        return MergedLexicon(
            unitAliases = unitAliases,
            caseSensitiveUnitAliases = caseSensitive,
            articles = flat { it.articles }.toSet(),
            rangeWords = flat { it.rangeWords }.toSet(),
            ofWords = flat { it.ofWords }.toSet(),
            durationWords = durationWords,
            temperatureWords = flat { it.temperatureWords }.toSet(),
            stopwords = stopwords,
            ignoredWords = stopwords + flat { it.ignoredWords },
            clauseWords = flat { it.clauseWords },
            qualifierWords = flat { it.qualifierWords },
            stemRules = stemRules,
            pluralSuffixes = flat { it.pluralSuffixes },
            addVerbs = flat { it.addVerbs }.toSet(),
            listConjunctions = flat { it.listConjunctions },
            ingredientHeaders = flat { it.textImport.ingredientHeaders }.toSet(),
            stepHeaders = flat { it.textImport.stepHeaders }.toSet(),
            noteHeaders = flat { it.textImport.noteHeaders }.toSet(),
            notInlineHeaders = flat { it.textImport.notInlineHeaders }.toSet(),
            servingsNouns = flat { it.textImport.servingsNouns },
            servingsPrefixes = flat { it.textImport.servingsPrefixes },
            yieldNouns = flat { it.textImport.yieldNouns },
            stepWords = flat { it.textImport.stepWords }.toSet(),
            nutritionLabels = nutritionLabels,
        )
    }

    /** Lowercase, no diacritics, collapsed spaces (lexicon words are stored folded). */
    fun fold(s: String): String = TextUtils.normalize(s)

    // ── Keyword words (highlights, tabular view) ──

    private val keywordWordsCache = java.util.concurrent.ConcurrentHashMap<String, KeywordWords>()

    /**
     * Keyword words for a recipe language: those of the base languages (languages.json `default` and `fallback`),
     * which always apply, plus those of [lang] (the recipe's guessed language) if it has a lexicon. Other lexicons
     * don't take part, so one language's stopwords or stem rules never change matching in another ("allo" is a
     * stopword in Italian and garlic in Galician; an Italian -o rule would make "pimiento" and "pimienta" one stem).
     */
    fun keywordWords(lang: String?): KeywordWords {
        val key = if (lang != null && lang in lexicons) lang else ""
        return keywordWordsCache.getOrPut(key) {
            val langs = (listOf(primaryLanguage(defaultLanguage), primaryLanguage(fallbackLanguage)) + listOfNotNull(key.ifEmpty { null }))
                .distinct().filter { it in lexicons }
            val lexs = langs.map { lexicons.getValue(it) }
            val stemRules = mutableListOf<StemRule>()
            for (lex in lexs) for (r in lex.stemRules) if (r !in stemRules) stemRules += r
            val stopwords = lexs.flatMap { it.stopwords }.toSet()
            KeywordWords(
                stopwords = stopwords,
                ignoredWords = stopwords + lexs.flatMap { it.ignoredWords },
                clauseWords = lexs.flatMap { it.clauseWords }.distinct(),
                stemRules = stemRules,
            )
        }
    }

    /**
     * Approximate singular with the stem rules of the base languages and the recipe's ([keywordWords]):
     * "tomates"/"tomate" → "tomat", "limones"/"limón" → "limon".
     */
    fun stem(word: String, kw: KeywordWords = keywordWords(null)): String {
        var w = word
        for (rule in kw.stemRules) {
            if (w.codePointCount(0, w.length) >= rule.minLength && w.endsWith(rule.suffix)) w = w.dropLast(rule.suffix.length)
        }
        return w
    }

    /** Regex alternation of words, longest first (so a prefix never shadows a longer word), escaped. */
    fun alternation(words: Iterable<String>): String = words.distinct()
        .sortedWith(compareByDescending<String> { it.length }.thenBy { it })
        .joinToString("|") { Regex.escape(it) }

    /** Display name of a unit in a language ("tazas"), or null if the unit is shown as its symbol. */
    fun unitDisplayName(unit: String, quantity: Double?, lang: String): String? {
        val display = lexiconFor(lang).units[unit]?.display ?: lexicons[fallbackLanguage]?.units?.get(unit)?.display ?: return null
        return display[pluralCategory(quantity, lang)] ?: display["other"]
    }

    /** Title written for a recipe without one ("Sin título"); the fallback language's if the language has none. */
    fun untitledRecipe(lang: String = displayLanguage()): String =
        (lexiconFor(lang).defaultNames ?: lexicons.getValue(fallbackLanguage).defaultNames!!).untitledRecipe

    /** Name written for a folder or tag without one ("Sin nombre"). */
    fun unnamed(lang: String = displayLanguage()): String =
        (lexiconFor(lang).defaultNames ?: lexicons.getValue(fallbackLanguage).defaultNames!!).unnamed

    /** Label of a nutrition field in a language ("Calorías"). */
    fun nutritionLabel(field: String, lang: String = displayLanguage()): String = lexiconFor(lang).nutrition.getValue(field).label

    /** Nutrition field of a label ("Hidratos de carbono" → carbs), in any language; null if unknown. */
    fun nutritionFieldOf(label: String): String? = merged.nutritionLabels[fold(label)]

    // ── Compounds and inflections (languages that glue words or endings: de, nl, eu) ──

    /** Languages whose lexicon has `compounds` or `inflectionSuffixes`, in lexicon order. */
    val morphologyLanguages: List<String> by lazy {
        lexicons.filterValues { it.compounds != null || it.inflectionSuffixes != null }.keys.toList()
    }

    private fun cpLength(s: String): Int = s.codePointCount(0, s.length)

    /**
     * Whether the folded [word] contains the folded [keyword] under language [lang]'s rules: as the start or the end of
     * a compound (Knoblauchzehe ⊃ knoblauch, Bratkartoffeln ⊃ kartoffel + plural), or followed by an inflection ending
     * (tipularekin ⊃ tipula). Equal words are not "contained" (callers compare those first).
     */
    fun containsKeyword(word: String, keyword: String, lang: String): Boolean {
        val lex = lexicons[primaryLanguage(lang)] ?: return false
        if (word == keyword) return false
        val wl = cpLength(word)
        val kl = cpLength(keyword)
        val c = lex.compounds
        if (c != null && kl >= c.minKeywordLength && wl > kl) {
            if (word.startsWith(keyword) && wl - kl >= c.minRestLength) return true
            for (suffix in listOf("") + lex.pluralSuffixes) {
                val tail = keyword + suffix
                if (word.endsWith(tail) && wl - cpLength(tail) >= c.minRestLength) return true
            }
        }
        val inf = lex.inflectionSuffixes
        return inf != null && kl >= inf.minStemLength && word.startsWith(keyword) && word.substring(keyword.length) in inf.suffixes
    }

    /**
     * The parts of a folded word that may be keywords under [lang]'s rules: compound starts and ends (with or without a
     * plural ending) and the stem left by an inflection ending. For dictionary lookups.
     */
    fun keywordCandidates(word: String, lang: String): List<String> {
        val lex = lexicons[primaryLanguage(lang)] ?: return emptyList()
        val chars = word.codePoints().toArray()
        fun join(from: Int, to: Int) = String(chars, from, to - from)
        val out = LinkedHashSet<String>()
        lex.compounds?.let { c ->
            for (i in c.minKeywordLength..(chars.size - c.minRestLength)) out += join(0, i)
            for (suffix in listOf("") + lex.pluralSuffixes) {
                if (!word.endsWith(suffix)) continue
                val bodyEnd = chars.size - cpLength(suffix)
                for (j in c.minRestLength..(bodyEnd - c.minKeywordLength)) out += join(j, bodyEnd)
            }
        }
        lex.inflectionSuffixes?.let { inf ->
            for (suffix in inf.suffixes) {
                if (!word.endsWith(suffix)) continue
                val stemEnd = chars.size - cpLength(suffix)
                if (stemEnd >= inf.minStemLength) out += join(0, stemEnd)
            }
        }
        out -= word
        return out.filter { containsKeyword(word, it, lang) }
    }

    /** Function words of each lexicon (stopwords, articles, of/range/clause words, list conjunctions), in lexicon order. */
    private val functionWords: List<Pair<String, Set<String>>> by lazy {
        lexicons.map { (lang, l) ->
            lang to (l.stopwords + l.articles + l.ofWords + l.rangeWords + l.clauseWords + l.listConjunctions).toSet()
        }
    }

    /**
     * Language of a text from its folded words, by the function words of each lexicon: the language with the most
     * hits, at least 2 and more than any other; null if unclear.
     */
    fun guessLanguage(foldedWords: Iterable<String>): String? {
        val fw = functionWords
        val counts = IntArray(fw.size)
        for (w in foldedWords) fw.forEachIndexed { i, f -> if (w in f.second) counts[i]++ }
        var best = -1
        var second = 0
        counts.forEachIndexed { i, n ->
            if (best < 0 || n > counts[best]) {
                if (best >= 0) second = maxOf(second, counts[best])
                best = i
            } else second = maxOf(second, n)
        }
        return if (best >= 0 && counts[best] >= 2 && counts[best] > second) fw[best].first else null
    }
}
