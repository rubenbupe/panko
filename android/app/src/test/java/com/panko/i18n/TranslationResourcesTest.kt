package com.panko.i18n

import com.panko.core.Lexicon
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/**
 * Every UI language of shared/data/languages.json has every string of the default (Spanish) resources, with the same
 * format arguments and the plural quantities its language uses; no stale extras; locales_config.xml lists them all
 * (docs/I18N.md). Lint (MissingTranslation, ExtraTranslation, MissingQuantity, StringFormat*) checks the same in
 * `:app:lintDebug`.
 */
class TranslationResourcesTest {
    private val res: File = listOf(File("src/main/res"), File("app/src/main/res")).first { it.isDirectory }

    /** a string resource: plain text, plural items or array items */
    data class Entry(val texts: Map<String, String>, val kind: String)

    private fun parse(dir: File): Map<String, Entry> {
        val out = linkedMapOf<String, Entry>()
        val factory = DocumentBuilderFactory.newInstance()
        for (file in dir.listFiles { f -> f.extension == "xml" }.orEmpty().sortedBy { it.name }) {
            val root = factory.newDocumentBuilder().parse(file).documentElement
            if (root.tagName != "resources") continue
            val children = root.childNodes
            for (i in 0 until children.length) {
                val el = children.item(i) as? Element ?: continue
                if (el.getAttribute("translatable") == "false") continue
                val name = el.getAttribute("name")
                when (el.tagName) {
                    "string" -> out[name] = Entry(mapOf("" to el.textContent), "string")
                    "plurals", "string-array" -> {
                        val items = el.getElementsByTagName("item")
                        val texts = linkedMapOf<String, String>()
                        for (j in 0 until items.length) {
                            val item = items.item(j) as Element
                            texts[item.getAttribute("quantity").ifEmpty { "$j" }] = item.textContent
                        }
                        out[name] = Entry(texts, el.tagName)
                    }
                }
            }
        }
        return out
    }

    private val formatRegex = Regex("""%(\d+\$)?[-#+ 0,(]*\d*(\.\d+)?([sdfxXoceEgGbh])""")

    private fun formats(text: String): List<String> {
        var implicit = 0
        return formatRegex.findAll(text.replace("%%", "")).map { m ->
            val index = m.groupValues[1].removeSuffix("$").ifEmpty { (++implicit).toString() }
            "$index:${m.groupValues[3]}"
        }.sorted().toList()
    }

    /** plural categories a language uses for the counts 0…1000 (CLDR rules of its lexicon) */
    private fun requiredQuantities(code: String): Set<String> =
        (0..1000).map { Lexicon.pluralCategory(it.toDouble(), code) }.toSet() + "other"

    /** values folder of a UI language: es → values (default), en → values-en, pt-BR → values-pt-rBR */
    private fun folderOf(code: String): String =
        if (code == Lexicon.defaultLanguage) "values"
        else "values-" + code.split('-').let { if (it.size > 1) "${it[0]}-r${it[1]}" else it[0] }

    /** every gap of one language against the default resources */
    fun issues(code: String, source: Map<String, Entry>, target: Map<String, Entry>): List<String> {
        val out = mutableListOf<String>()
        for ((name, entry) in source) {
            val t = target[name]
            if (t == null) { out += "$code: missing ${entry.kind} $name"; continue }
            if (t.kind != entry.kind) { out += "$code: $name is a ${t.kind}, not a ${entry.kind}"; continue }
            val sourceFormats = entry.texts.values.flatMap { formats(it) }.toSet()
            when (entry.kind) {
                "string" -> {
                    val text = t.texts.getValue("")
                    if (text.isBlank() && entry.texts.getValue("").isNotBlank()) out += "$code: $name is empty"
                    if (formats(text) != formats(entry.texts.getValue(""))) out += "$code: $name formats ${formats(text)} ≠ source ${formats(entry.texts.getValue(""))}"
                }
                "plurals" -> {
                    val missing = requiredQuantities(code) - t.texts.keys
                    if (missing.isNotEmpty()) out += "$code: plurals $name lacks ${missing.sorted()}"
                    for ((q, text) in t.texts) {
                        if (text.isBlank()) out += "$code: plurals $name/$q is empty"
                        // a form may leave out the count («one» → "a recipe") but adds no new argument
                        if (!sourceFormats.containsAll(formats(text))) out += "$code: plurals $name/$q formats ${formats(text)} not in source $sourceFormats"
                    }
                }
                else -> if (t.texts.size != entry.texts.size) out += "$code: array $name has ${t.texts.size} items, source ${entry.texts.size}"
            }
        }
        for (name in target.keys - source.keys) out += "$code: extra ${target.getValue(name).kind} $name"
        return out
    }

    @Test fun everyLanguageHasEveryString() {
        val source = parse(File(res, "values"))
        assertTrue(source.isNotEmpty())
        val problems = Lexicon.uiLanguages.filter { it != Lexicon.defaultLanguage }.flatMap { code ->
            val dir = File(res, folderOf(code))
            if (!dir.isDirectory) listOf("$code: missing folder ${dir.name}") else issues(code, source, parse(dir))
        }
        assertEquals(emptyList<String>(), problems)
    }

    @Test fun noFolderForAnUnsupportedLanguage() {
        val expected = Lexicon.uiLanguages.map(::folderOf).toSet()
        val qualifiers = Regex("""^values-([a-z]{2,3})(-r[A-Z]{2})?$""")
        val found = res.listFiles().orEmpty().map { it.name }.filter { qualifiers.matches(it) }.toSet()
        assertEquals(emptySet<String>(), found - expected)
    }

    @Test fun localesConfigListsEveryLanguage() {
        val root = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(res, "xml/locales_config.xml")).documentElement
        val items = root.getElementsByTagName("locale")
        val listed = (0 until items.length).map { (items.item(it) as Element).getAttribute("android:name") }
        assertEquals(Lexicon.uiLanguages.sorted(), listed.sorted())
    }

    @Test fun theCheckCatchesGaps() {
        val source = mapOf(
            "a" to Entry(mapOf("" to "%1\$s y %2\$d"), "string"),
            "b" to Entry(mapOf("one" to "%1\$d receta", "other" to "%1\$d recetas"), "plurals"),
            "c" to Entry(mapOf("" to "Hola"), "string"),
        )
        val target = mapOf(
            "a" to Entry(mapOf("" to "%1\$s and %2\$s"), "string"),
            "b" to Entry(mapOf("other" to "%1\$d recipes"), "plurals"),
            "z" to Entry(mapOf("" to "stale"), "string"),
        )
        assertEquals(
            listOf(
                "en: a formats [1:s, 2:s] ≠ source [1:s, 2:d]",
                "en: plurals b lacks [one]",
                "en: missing string c",
                "en: extra string z",
            ),
            issues("en", source, target),
        )
    }
}
