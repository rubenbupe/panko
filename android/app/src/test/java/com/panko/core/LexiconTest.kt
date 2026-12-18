package com.panko.core

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

/** Shared language data (shared/data/lexicon, units.json, languages.json) and the units vectors (shared/vectors/units.json). */
class LexiconTest {
    private val vectors = Fixtures.vector("units.json").jsonObject

    @Test
    fun formatQuantityVectors() {
        val cases = vectors.getValue("formatQuantity").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val value = o.getValue("value").jsonPrimitive.double
            val unit = o["unit"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content
            val decimals = o.getValue("style").jsonPrimitive.content == "decimals"
            val locale = o["locale"]?.jsonPrimitive?.content
            val expected = o.getValue("expect").jsonPrimitive.content
            // Through the display locale and with an explicit locale.
            withDisplayLocale(locale) {
                assertEquals("formatQuantity($value, $unit, $decimals, $locale)", expected, Scaling.formatQuantity(value, unit, decimals))
            }
            val explicit = Locale.forLanguageTag(locale ?: "es-ES")
            assertEquals("formatQuantity($value, $unit, $decimals, locale=$locale)", expected, Scaling.formatQuantity(value, unit, decimals, explicit))
        }
    }

    @Test
    fun displayUnitVectors() {
        val cases = vectors.getValue("displayUnit").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val unit = o["unit"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content
            val quantity = o["quantity"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.double
            val lang = o["lang"]?.jsonPrimitive?.content
            // Android returns "" for no unit where the reference returns null.
            val expected = o["expect"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content ?: ""
            val actual = if (lang == null) UnitConverter.displayUnit(unit, quantity) else UnitConverter.displayUnit(unit, quantity, lang)
            assertEquals("displayUnit($unit, $quantity, $lang)", expected, actual)
            if (lang != null) {
                // The display language follows the display locale.
                withDisplayLocale(lang) { assertEquals("displayUnit($unit, $quantity) in $lang", expected, UnitConverter.displayUnit(unit, quantity)) }
            }
        }
    }

    @Test
    fun pluralCategoryVectors() {
        val cases = vectors.getValue("pluralCategory").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val lang = o.getValue("lang").jsonPrimitive.content
            val quantity = o.getValue("quantity").jsonPrimitive.double
            assertEquals("pluralCategory($quantity, $lang)", o.getValue("expect").jsonPrimitive.content, Lexicon.pluralCategory(quantity, lang))
        }
    }

    @Test
    fun pluralOperands() {
        val ops = Lexicon.pluralOperands(1.50)
        assertEquals(1.5, ops.n, 0.0)
        assertEquals(1.0, ops.i, 0.0)
        assertEquals(1.0, ops.v, 0.0)
        assertEquals(5.0, ops.f, 0.0)
        val whole = Lexicon.pluralOperands(1000000.0)
        assertEquals(0.0, whole.v, 0.0)
        assertEquals(1000000.0, whole.i, 0.0)
        assertTrue(Lexicon.pluralRuleMatches("n % 10 = 2..4 and n % 100 != 12..14", Lexicon.pluralOperands(23.0)))
        assertTrue(!Lexicon.pluralRuleMatches("n % 10 = 2..4 and n % 100 != 12..14", Lexicon.pluralOperands(13.0)))
        assertTrue(!Lexicon.pluralRuleMatches("n = 2..4", Lexicon.pluralOperands(2.5)))
    }

    @Test
    fun uiLanguagesFromLanguagesJson() {
        val languages = Fixtures.json("../data/languages.json").jsonObject.getValue("ui").jsonArray
        assertEquals(languages.map { it.jsonObject.getValue("code").jsonPrimitive.content }, Lexicon.uiLanguages)
        assertEquals("es", Lexicon.defaultLanguage)
        assertEquals("en", Lexicon.fallbackLanguage)
        assertEquals("es", Lexicon.uiLanguageOf("es-MX"))
        assertEquals("en", Lexicon.uiLanguageOf("en_GB"))
        assertEquals("pt-BR", Lexicon.uiLanguageOf("pt_br"))
        assertEquals("pt-PT", Lexicon.uiLanguageOf("pt-AO"))
        assertEquals("pt-PT", Lexicon.uiLanguageOf("pt"))
        assertEquals("en", Lexicon.uiLanguageOf("ja-JP"))
        assertNull(Lexicon.uiLanguageOf(""))
        assertEquals("es-ES", Lexicon.defaultRegion("es"))
        assertEquals("en-US", Lexicon.defaultRegion("en"))
        assertEquals("ja", Lexicon.defaultRegion("ja"))
        assertEquals("Português (Brasil)", Lexicon.languageName("pt-BR"))
        assertEquals("pt-BR", Lexicon.normalizeTag("pt_br"))
        assertEquals("es", Lexicon.normalizeTag("ES"))
        assertEquals("es", Lexicon.normalizeTag("es-419"))
    }

    @Test
    fun displayLanguageAndSeparator() {
        // JVM tests without an app: Spanish.
        assertEquals("es", Lexicon.displayLanguage())
        assertEquals(',', Lexicon.decimalSeparator())
        assertEquals("en", Lexicon.displayLanguage(Locale.forLanguageTag("en-GB")))
        assertEquals("en", Lexicon.displayLanguage(Locale.forLanguageTag("ja-JP")))
        // A language with several UI variants displays as the variant; without a lexicon, as the fallback.
        val pt = if ("pt" in Lexicon.lexicons) listOf("pt-BR", "pt-PT") else listOf("en", "en")
        assertEquals(pt[0], Lexicon.displayLanguage(Locale.forLanguageTag("pt-BR")))
        assertEquals(pt[1], Lexicon.displayLanguage(Locale.forLanguageTag("pt-AO")))
        assertEquals('.', Lexicon.decimalSeparator(Locale.forLanguageTag("en-US")))
        assertEquals(',', Lexicon.decimalSeparator(Locale.forLanguageTag("de-DE")))
    }

    @Test
    fun mergedLexiconFollowsIndexOrder() {
        val index = Fixtures.json("../data/lexicon/index.json").jsonObject.getValue("languages").jsonArray
        assertEquals(index.map { it.jsonPrimitive.content }, Lexicon.lexiconLanguages)
        val m = Lexicon.merged
        assertEquals("cup", m.unitAliases["tazas"])
        assertEquals("cup", m.unitAliases["cups"])
        assertEquals("g", m.unitAliases["g"])
        assertEquals("tbsp", m.caseSensitiveUnitAliases["T"])
        assertEquals("tsp", m.caseSensitiveUnitAliases["t"])
        assertTrue("a" in m.rangeWords && "to" in m.rangeWords)
        assertTrue("para" in m.stopwords && "with" in m.ignoredWords && "para" in m.ignoredWords)
        assertEquals(listOf(StemRule("s", 4), StemRule("e", 5)), m.stemRules.take(2))
        assertEquals("tomat", Lexicon.stem("tomates"))
        assertEquals("limon", Lexicon.stem("limones"))
        assertEquals("sal", Lexicon.stem("sal"))
        assertEquals("calories", Lexicon.nutritionFieldOf("Calorías"))
        assertEquals("carbs", Lexicon.nutritionFieldOf("Hidratos de carbono"))
        assertEquals("salt", Lexicon.nutritionFieldOf("Salt"))
        assertNull(Lexicon.nutritionFieldOf("Vitamina C"))
        assertEquals("Sal", Lexicon.nutritionLabel("salt", "es"))
        assertEquals("Carbohydrates", Lexicon.nutritionLabel("carbs", "en"))
    }

    @Test
    fun unitsJsonConversionsAndFormats() {
        val u = Lexicon.units
        assertEquals(15, u.units.size)
        assertEquals(1, u.units.getValue("g").format?.maxFractionDigits)
        assertEquals(10.0, u.units.getValue("g").format?.wholeFrom)
        assertNull(u.units.getValue("cup").format)
        assertEquals(listOf("kg", "g"), u.conversions.metric.getValue("oz").map { it.unit })
        assertEquals(3600, u.durations.getValue("hour").seconds)
        assertTrue(!u.durations.getValue("day").inSteps)
        // Thresholds: < 60 ml → tablespoons; ≥ 16 oz → pounds; ≥ 1000 g → kg.
        assertEquals("tbsp", UnitConverter.convertValue(45.0, null, "ml", UnitSystem.IMPERIAL)?.unit)
        assertEquals("cup", UnitConverter.convertValue(60.0, null, "ml", UnitSystem.IMPERIAL)?.unit)
        assertEquals("lb", UnitConverter.convertValue(500.0, null, "g", UnitSystem.IMPERIAL)?.unit)
        assertEquals("oz", UnitConverter.convertValue(400.0, null, "g", UnitSystem.IMPERIAL)?.unit)
        val range = UnitConverter.convertValue(30.0, 50.0, "oz", UnitSystem.METRIC)
        assertEquals("g", range?.unit) // the maximum uses the candidate chosen for the minimum
        assertEquals(50 * 28.3495, range?.max ?: 0.0, 1e-9)
        assertNull(UnitConverter.convertValue(2.0, null, "tbsp", UnitSystem.METRIC))
        assertNull(UnitConverter.convertValue(2.0, null, "cup", UnitSystem.ORIGINAL))
    }

    @Test
    fun conversionAndScalingFollowTheDisplayLocale() {
        withDisplayLocale("en") {
            assertEquals("1.13 kg patatas", convert("2,5 lb patatas", UnitSystem.METRIC))
            assertEquals("½ cup milk", convert("120 ml milk", UnitSystem.IMPERIAL))
            assertEquals("0.75 kg potatoes", scaled("1,5 kg potatoes", 0.5))
            assertEquals("1½ cups leche", ShoppingText.line("leche", 1.5, "cup"))
        }
        assertEquals("1,13 kg patatas", convert("2,5 lb patatas", UnitSystem.METRIC))
        assertEquals("½ taza milk", convert("120 ml milk", UnitSystem.IMPERIAL))
        assertEquals("1½ tazas leche", ShoppingText.line("leche", 1.5, "cup"))
    }

    @Test
    fun regionalPluralRulesUseTheNormalizedTag() {
        // Every lexicon's regional rules apply to its regional tags (any spelling), the base rules to the bare language.
        for ((lang, lex) in Lexicon.lexicons) {
            for ((tag, rules) in lex.regionalPluralRules) {
                val spelled = tag.lowercase().replace('-', '_')
                for (n in 0..200) {
                    val expected = listOf("zero", "one", "two", "few", "many").firstOrNull { c ->
                        rules[c]?.let { Lexicon.pluralRuleMatches(it, Lexicon.pluralOperands(n.toDouble())) } == true
                    } ?: "other"
                    if (n > 0) assertEquals("$tag $n", expected, Lexicon.pluralCategory(n.toDouble(), spelled))
                }
            }
            assertEquals(Lexicon.pluralCategory(1.0, lang), Lexicon.pluralCategory(1.0, "$lang-ZZ"))
        }
        // Regional codes without own rules use the language's.
        assertEquals("one", Lexicon.pluralCategory(1.0, "pt-BR"))
        assertEquals("other", Lexicon.pluralCategory(2.0, "en-GB"))
    }

    @Test
    fun morphologyHelpersFollowTheLexicons() {
        // es/en glue nothing: no candidates and no containment.
        for (lang in listOf("es", "en")) {
            if (lang in Lexicon.morphologyLanguages) continue
            assertEquals(emptyList<String>(), Lexicon.keywordCandidates("tomates", lang))
            assertTrue(!Lexicon.containsKeyword("tomatesfritos", "tomate", lang))
        }
        assertTrue(Lexicon.morphologyLanguages.all { it in Lexicon.lexicons })
        // Each candidate is contained in the word; the word itself never is.
        for (lang in Lexicon.morphologyLanguages) {
            for (word in listOf("knoblauchzehen", "bratkartoffeln", "tipularekin", "aardappelen")) {
                val candidates = Lexicon.keywordCandidates(word, lang)
                assertTrue(word !in candidates)
                for (c in candidates) assertTrue("$lang $word ⊃ $c", Lexicon.containsKeyword(word, c, lang))
            }
        }
        assertEquals(emptyList<String>(), Lexicon.keywordCandidates("anything", "xx"))
    }

    @Test
    fun guessLanguageNeedsTwoHitsAndAClearWinner() {
        assertEquals("es", Lexicon.guessLanguage(listOf("cortar", "los", "ajos", "y", "la", "cebolla", "con", "el", "cuchillo", "para", "el", "sofrito")))
        assertEquals("en", Lexicon.guessLanguage(listOf("chop", "the", "onion", "with", "a", "knife", "and", "the", "garlic")))
        assertNull(Lexicon.guessLanguage(listOf("cebolla", "onion")))
        assertNull(Lexicon.guessLanguage(listOf("la", "cebolla")))
        assertNull(Lexicon.guessLanguage(emptyList()))
    }
}
