package com.panko.core

/**
 * Which ingredients a step's text mentions (port of iOS `StepIngredientMatcher`).
 *
 * Unlike [StepHighlighter.mentionedIngredients] (which assigns each word to the first ingredient containing it and
 * skips times/temperatures, meant for painting ranges), here an ingredient counts if **any** of its
 * keywords appears in the step, just like on iOS: that's what the tabular view needs to infer the tree.
 */
object StepIngredientMatcher {
    private val wordRegex = Regex("[\\p{L}\\p{N}]+")

    /** Same approximate singular as [StepHighlighter] (and iOS): the lexicons' stem rules. */
    internal fun stem(word: String): String = Lexicon.stem(word)

    /** Normalized words (lowercase, no accents) of a text. */
    internal fun words(text: String): List<String> = wordRegex.findAll(TextUtils.normalize(text)).map { it.value }.toList()

    /** Indices (in [lines]) of the ingredients mentioned in the step. Section headers never match. */
    fun indices(step: String, lines: List<String>): List<Int> = indicesWithKeywords(step, keywords(lines))

    /** Keywords of each line, to reuse them across several steps. */
    fun keywords(lines: List<String>): List<List<String>> = lines.map(StepHighlighter::keywords)

    /** Same as [indices] with the keywords precomputed (one list per ingredient line). */
    fun indicesWithKeywords(step: String, keywords: List<List<String>>): List<Int> {
        val stepWords = words(step).mapTo(HashSet(), ::stem)
        return keywords.indices.filter { i -> keywords[i].any { it in stepWords } }
    }

    fun ingredients(step: String, lines: List<String>): List<String> = indices(step, lines).map { lines[it] }
}

/**
 * Cooking for Engineers–style "tabular recipe" (port of `TabularRecipe.swift`): ingredients are rows on the
 * left and each step is a block to their right spanning the rows of what it combines (single ingredients or the
 * result of earlier steps). The ingredient → step relation is inferred with [StepIngredientMatcher].
 *
 * A tree is built: leaves are ingredients and each step is a node whose children are the ingredients that
 * appear for the first time and the groups (earlier steps) the ingredients it mentions already belonged to.
 * A step that mentions nothing continues the last step with ingredients ("Hornea 30 minutos"). Walking the tree
 * depth-first, each step's rows end up contiguous.
 */
data class TabularRecipe(
    val steps: List<Step>,
    /** Ingredients used, in table order. */
    val rows: List<Row>,
    /** Ingredients that don't appear in any step (they go at the end), in their original order. */
    val unused: List<Int>,
    val blocks: List<Block>,
    /** Steps that can't be tied to any ingredient (e.g. "Precalienta el horno" at the start). */
    val unanchoredSteps: List<Int>,
    /** Number of step columns (not counting the ingredients one). */
    val columnCount: Int,
) {
    data class Step(
        /** Visible number (1, 2, 3…), not counting section headers. */
        val number: Int,
        val text: String,
        val section: String?,
        /** Indices (in the ingredient lines) that the text mentions. */
        val mentioned: List<Int>,
    )

    data class Row(
        /** Index in the original ingredient lines. */
        val ingredient: Int,
        /** Step (index in [steps]) where it's first used. */
        val step: Int,
        /** Empty columns `1..leaderEnd` between the ingredient and its step (0 = none). */
        val leaderEnd: Int,
    )

    data class Block(
        /** Index in [steps]. */
        val step: Int,
        /** Rows (indices in [rows]) it spans. */
        val rows: IntRange,
        /** Columns (from 1; 0 is the ingredients one) it occupies. */
        val columns: IntRange,
    )

    fun block(forStep: Int): Block? = blocks.firstOrNull { it.step == forStep }

    /** Table rows that belong to the step (the ones its block spans). */
    fun rows(forStep: Int): IntRange? = block(forStep)?.rows

    private sealed interface Child {
        data class Ingredient(val index: Int) : Child
        data class StepRef(val index: Int) : Child
    }

    companion object {
        fun build(ingredients: List<String>, steps: List<String>): TabularRecipe {
            // Numbered steps (section headers are kept as context).
            val stepList = mutableListOf<Step>()
            var section: String? = null
            val keywords = StepIngredientMatcher.keywords(ingredients)
            for (line in steps) {
                if (RecipeText.isSection(line)) {
                    section = RecipeText.sectionName(line)
                    continue
                }
                val mentioned = StepIngredientMatcher.indicesWithKeywords(line, keywords)
                stepList += Step(stepList.size + 1, line, section, mentioned)
            }
            val n = stepList.size

            val children = MutableList(n) { emptyList<Child>() }
            val stepParent = arrayOfNulls<Int>(n)
            val ingredientParent = HashMap<Int, Int>()
            val unanchored = mutableListOf<Int>()
            var lastAnchored: Int? = null

            fun root(step: Int): Int {
                var s = step
                while (true) s = stepParent[s] ?: return s
            }

            for ((i, step) in stepList.withIndex()) {
                val kids = mutableListOf<Child>()
                val seen = HashSet<Child>()
                for (ingredient in step.mentioned) {
                    val owner = ingredientParent[ingredient]
                    val child: Child = if (owner != null) {
                        Child.StepRef(root(owner))
                    } else {
                        ingredientParent[ingredient] = i
                        Child.Ingredient(ingredient)
                    }
                    if (seen.add(child)) kids += child
                }
                // No mention, or "Añade el curry" (only new ingredients with an "add" verb): continues the previous one.
                val joinsPrevious = kids.isEmpty() || (addsToPrevious(step.text) && kids.none { it is Child.StepRef })
                val last = lastAnchored
                if (joinsPrevious && last != null && Child.StepRef(root(last)) !in kids) {
                    kids.add(0, Child.StepRef(root(last)))
                }
                if (kids.isEmpty()) {
                    unanchored += i
                    continue
                }
                kids.filterIsInstance<Child.StepRef>().forEach { stepParent[it.index] = i }
                children[i] = kids
                lastAnchored = i
            }

            // Height of each step = its column (children are always earlier steps, so a single pass is enough).
            val height = IntArray(n)
            val minStep = IntArray(n) { it } // oldest step in the subtree
            for (i in 0 until n) {
                if (children[i].isEmpty()) continue
                var h = 1
                for (c in children[i]) if (c is Child.StepRef) {
                    h = maxOf(h, height[c.index] + 1)
                    minStep[i] = minOf(minStep[i], minStep[c.index])
                }
                height[i] = h
            }
            val columnCount = height.maxOrNull() ?: 0

            val order = compareBy<Child>(
                { if (it is Child.StepRef) 0 else 1 },
                { if (it is Child.StepRef) minStep[it.index] else (it as Child.Ingredient).index },
                { if (it is Child.StepRef) it.index else 0 },
            )

            val rows = mutableListOf<Row>()
            val blocks = mutableListOf<Block>()
            fun visit(step: Int) {
                val first = rows.size
                for (child in children[step].sortedWith(order)) {
                    when (child) {
                        is Child.StepRef -> visit(child.index)
                        is Child.Ingredient -> rows += Row(child.index, step, height[step] - 1)
                    }
                }
                val end = stepParent[step]?.let { height[it] - 1 } ?: columnCount
                blocks += Block(step, first..(rows.size - 1), height[step]..maxOf(end, height[step]))
            }
            val roots = (0 until n).filter { children[it].isNotEmpty() && stepParent[it] == null }
            roots.sortedWith(compareBy({ minStep[it] }, { it })).forEach(::visit)
            blocks.sortBy { it.step }

            val unused = ingredients.indices.filter {
                !RecipeText.isSection(ingredients[it]) && ingredients[it].isNotBlank() && it !in ingredientParent
            }

            return TabularRecipe(stepList, rows, unused, blocks, unanchored, columnCount)
        }

        /**
         * Verbs that add something to what's already going ("Añade", "Incorpora", "Agrega", "Stir in"…): every
         * lexicon's `addVerbs`.
         */
        fun addsToPrevious(text: String): Boolean = StepIngredientMatcher.words(text).any { it in Lexicon.merged.addVerbs }

        private val sentenceEnd = Regex("[.!?;:](\\s|$)")

        /** Short text of a step: the first sentence, cut at a word if it exceeds [maxLength]. */
        fun summary(text: String, maxLength: Int = 60): String {
            val trimmed = text.trim()
            var sentence = trimmed
            var more = false
            sentenceEnd.find(trimmed)?.let { m ->
                more = trimmed.substring(m.range.last + 1).isNotBlank()
                sentence = if (more) trimmed.substring(0, m.range.first) else trimmed
            }
            if (sentence.length <= maxLength) return if (more) "$sentence…" else sentence
            val cut = sentence.take(maxLength)
            val space = cut.lastIndexOf(' ')
            val base = if (space >= 0) cut.substring(0, space) else cut
            return base.trim(' ', ',', ';', ':') + "…"
        }
    }
}
