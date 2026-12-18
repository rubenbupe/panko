package com.panko.core

import java.text.Normalizer

data class TextRecipe(
    val title: String,
    val summary: String,
    val servings: Int,
    val ingredientsText: String,
    val stepsText: String,
    val notes: String,
)

/**
 * Recipe pasted as free text → fields (docs/SPEC.md → Import from text; fixtures text-import.json and
 * text-import-social.json). Tolerates social media descriptions: section titles with emojis, "¿…?", without colons or in
 * uppercase, emoji bullets, lists on the same line as the title and hashtags. Port of PankoKit/TextRecipeParser.swift.
 */
object TextRecipeParser {
    private enum class Block { PREAMBLE, INGREDIENTS, STEPS, NOTES }

    private const val END = "(?![\\p{L}\\p{N}_])"

    private val bulletRegex = Regex("^[-•*·▪◦‣–—]+\\s*")

    /** Emojis and symbols at the start of the line (social media bullets: "🥔 1 kg de patatas", "✅ …"). */
    private val leadingSymbolsRegex = Regex("^[^\\p{L}\\p{N}¿¡(\"'«\\[]+")
    private val trailingSymbolsRegex = Regex("[^\\p{L}\\p{N}).!?»\"'\\]]+$")

    /** "Paso 1:", "Step 2.", "3)" — the word must be a lexicon step word (checked in [numberingLength]). */
    private val numberingRegex = Regex("^(?:(\\p{L}+)\\s*\\d+\\s*[:.)–-]?|\\d+\\s*[.):–-](?=\\s|$))\\s*")
    private val diacritics = Regex("\\p{Mn}+")

    /** Headings and servings words of every lexicon (shared/data/lexicon/<lang>.json → textImport). */
    private class Patterns(
        val servings: List<Regex>,
        val headerServings: Regex,
        val headerServingsStrip: Regex,
        val headerQualifierStrip: Regex,
    )

    private val patterns: Patterns by lazy {
        val lex = Lexicon.merged
        val nouns = Lexicon.alternation(lex.servingsNouns)
        val prefixes = Lexicon.alternation(lex.servingsPrefixes)
        val headerNouns = Lexicon.alternation(lex.servingsNouns + lex.yieldNouns)
        Patterns(
            servings = listOf(
                Regex("^(\\d+)\\s+(?:$nouns)$END", RegexOption.IGNORE_CASE),
                Regex("^(?:$prefixes)\\s+(\\d+)$END", RegexOption.IGNORE_CASE),
            ),
            headerServings = Regex("(?<![\\p{L}\\p{N}_])(?:(?:$prefixes) )?(\\d+)\\s*(?:$headerNouns)?$"),
            headerServingsStrip = Regex("\\s*(?:(?:$prefixes) )?\\d+\\s*(?:$headerNouns)?$"),
            headerQualifierStrip = Regex("\\s+(?:${Lexicon.alternation(lex.qualifierWords)})\\s+.*$"),
        )
    }

    fun parse(text: String): TextRecipe {
        val lines = text.lines().map { it.trim() }.filterNot(::isHashtagLine)
        val titleIndex = lines.indexOfFirst { it.isNotEmpty() }
        if (titleIndex < 0) return TextRecipe("", "", 0, "", "", "")
        val title = cleanTitle(lines[titleIndex])
        val rest = lines.drop(titleIndex + 1)
        val hasHeaders = rest.any { header(it) != null }
        var numberedSteps = false
        var blankAfterStep = false

        var block = Block.PREAMBLE
        var servings = 0
        val summary = mutableListOf<String>()
        val ingredients = mutableListOf<String>()
        val steps = mutableListOf<String>()
        val notes = mutableListOf<String>()

        for (line in rest) {
            val next = header(line)
            if (next != null) {
                block = next.block
                if (servings == 0) next.servings?.let { servings = it }
                next.inline?.let { inline ->
                    // "Ingredientes: 200 g de harina, 2 huevos" on a single line.
                    val items = if (next.block == Block.INGREDIENTS && !inline.contains(".")) inline.split(", ") else listOf(inline)
                    for (item in items.map { it.trim() }.filter { it.isNotEmpty() }) {
                        when (next.block) {
                            Block.INGREDIENTS -> ingredients += cleanIngredient(item)
                            Block.STEPS -> steps += cleanStep(item)
                            else -> notes += item
                        }
                    }
                }
                continue
            }
            if (line.isEmpty()) {
                if (block == Block.STEPS && steps.isNotEmpty()) blankAfterStep = true
                continue
            }
            when (block) {
                Block.PREAMBLE -> {
                    val n = if (servings == 0) servings(line) else null
                    when {
                        n != null -> servings = n
                        hasHeaders -> summary += line
                        else -> cleanStep(line).takeIf { it.isNotEmpty() }?.let { steps += it }
                    }
                }
                Block.INGREDIENTS -> cleanIngredient(line).takeIf { it.isNotEmpty() }?.let { ingredients += it }
                Block.STEPS -> {
                    val isNumbered = numberingLength(cleanIngredient(line)) > 0
                    if (numberedSteps && !isNumbered && blankAfterStep) {
                        // Loose text after the numbered steps (sign-off, "¿Te atreves?"): goes to notes.
                        block = Block.NOTES
                        notes += line
                        continue
                    }
                    numberedSteps = numberedSteps || isNumbered
                    blankAfterStep = false
                    cleanStep(line).takeIf { it.isNotEmpty() }?.let { steps += it }
                }
                Block.NOTES -> notes += line
            }
        }
        return TextRecipe(
            title = title,
            summary = summary.joinToString(" "),
            servings = servings,
            ingredientsText = ingredients.joinToString("\n"),
            stepsText = steps.joinToString("\n"),
            notes = notes.joinToString("\n"),
        )
    }

    private class Header(val block: Block, val servings: Int?, val inline: String?)

    /**
     * Section titles with or without colons, emojis or question marks: "✨ ¿Qué necesitamos?",
     * "INGREDIENTES (4 personas):", "Elaboración 👇" or "Ingredientes: 200 g de harina, 2 huevos".
     */
    private fun header(line: String): Header? {
        var head = line
        var inline: String? = null
        val colon = line.indexOf(':')
        if (colon >= 0) {
            head = line.substring(0, colon)
            inline = line.substring(colon + 1).trim().takeIf { it.isNotEmpty() }
        }
        val key = normalizedKey(head)
        if (key.isEmpty() || key.split(" ").size > 6) return null
        val p = patterns
        val servings = p.headerServings.find(key)?.groupValues?.get(1)?.toIntOrNull()
        val base = key.replace(p.headerServingsStrip, "").replace(p.headerQualifierStrip, "").trim()
        val lex = Lexicon.merged
        val block = when (base) {
            in lex.ingredientHeaders -> Block.INGREDIENTS
            in lex.stepHeaders -> Block.STEPS
            in lex.noteHeaders -> Block.NOTES
            else -> return null
        }
        // A step line starting with "Receta:" followed by long text is not a title.
        if (inline != null && base in lex.notInlineHeaders) return null
        return Header(block, servings, inline)
    }

    /** Lowercase, no accents, no emojis or punctuation, collapsed spaces. */
    private fun normalizedKey(s: String): String {
        val folded = fold(s)
        val sb = StringBuilder()
        var i = 0
        while (i < folded.length) {
            val cp = folded.codePointAt(i)
            if (Character.isLetter(cp) || Character.isDigit(cp)) sb.appendCodePoint(cp) else sb.append(' ')
            i += Character.charCount(cp)
        }
        return sb.split(' ').filter { it.isNotEmpty() }.joinToString(" ")
    }

    private fun fold(s: String): String = Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(diacritics, "")

    private fun isHashtagLine(line: String): Boolean {
        val tokens = line.split(Regex("\\s+")).filter { it.isNotEmpty() }
        return tokens.isNotEmpty() && tokens.all { it.startsWith("#") || it.startsWith("@") }
    }

    /** Title without emojis at the ends; those in UPPERCASE become sentence case. */
    private fun cleanTitle(line: String): String {
        var t = strip(trailingSymbolsRegex, strip(leadingSymbolsRegex, line))
        if (t.isEmpty()) t = line
        val letters = t.filter { it.isLetter() }
        if (letters.length > 3 && letters == letters.uppercase()) {
            val lower = t.lowercase()
            t = lower.take(1).uppercase() + lower.drop(1)
        }
        return t
    }

    private fun servings(line: String): Int? {
        val folded = fold(line)
        for (regex in patterns.servings) {
            regex.find(folded)?.let { return it.groupValues[1].toIntOrNull() }
        }
        return null
    }

    /** Length of a step's numbering prefix ("Paso 1: ", "2. "), 0 if there is none. */
    private fun numberingLength(line: String): Int {
        val m = numberingRegex.find(line) ?: return 0
        val word = m.groups[1]?.value
        if (word != null && fold(word) !in Lexicon.merged.stepWords) return 0
        return m.value.length
    }

    private fun cleanIngredient(line: String) = strip(leadingSymbolsRegex, strip(bulletRegex, line))
    private fun cleanStep(line: String): String {
        val s = cleanIngredient(line)
        return s.substring(numberingLength(s)).trim()
    }
    private fun strip(regex: Regex, line: String) = line.replace(regex, "").trim()
}
