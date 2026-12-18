package com.panko.core

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset

class UnitConverterTest {
    @Test
    fun convertsAllFixtureLines() {
        val cases = Fixtures.json("conversion.json").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val line = o.getValue("line").jsonPrimitive.content
            val system = UnitSystem.valueOf(o.getValue("system").jsonPrimitive.content.uppercase())
            val expected = o.getValue("expected").jsonPrimitive.content
            val locale = o["locale"]?.jsonPrimitive?.content
            withDisplayLocale(locale) { assertEquals("convert('$line', $system, $locale)", expected, convert(line, system)) }
        }
    }

    @Test
    fun originalIsIdentity() {
        assertEquals("8 oz flour", convert("8 oz flour", UnitSystem.ORIGINAL))
    }

    @Test
    fun formatterScalesThenConverts() {
        val p = IngredientFormatter.format("1 cup milk", 2.0, UnitSystem.METRIC)
        assertEquals("480 ml", p.emphasis)
        assertEquals(" milk", p.rest)
        val o = IngredientFormatter.format("200 g de harina", 1.5, UnitSystem.ORIGINAL)
        assertEquals("300 g", o.emphasis)
        assertEquals(" de harina", o.rest)
        val none = IngredientFormatter.format("Sal", 2.0, UnitSystem.METRIC)
        assertEquals(null, none.emphasis)
        assertEquals("Sal", none.text)
    }

    @Test
    fun metricHintOnlyForConvertibleUnitsInOriginal() {
        val cups = IngredientFormatter.format("2 cups flour", 1.0, UnitSystem.ORIGINAL, metricHint = true)
        assertEquals("2 cups flour", cups.text)
        assertEquals("480 ml", cups.metric)
        assertEquals("227 g", IngredientFormatter.format("8 oz butter", 1.0, UnitSystem.ORIGINAL, metricHint = true).metric)
        // Scaling before converting.
        assertEquals("960 ml", IngredientFormatter.format("2 cups flour", 2.0, UnitSystem.ORIGINAL, metricHint = true).metric)
        // Metric, tablespoons and no unit: nothing.
        assertEquals(null, IngredientFormatter.format("200 g harina", 1.0, UnitSystem.ORIGINAL, metricHint = true).metric)
        assertEquals(null, IngredientFormatter.format("2 tbsp oil", 1.0, UnitSystem.ORIGINAL, metricHint = true).metric)
        assertEquals(null, IngredientFormatter.format("2 huevos", 1.0, UnitSystem.ORIGINAL, metricHint = true).metric)
        // Disabled or in the other system.
        assertEquals(null, IngredientFormatter.format("2 cups flour", 1.0, UnitSystem.ORIGINAL).metric)
        assertEquals(null, IngredientFormatter.format("2 cups flour", 1.0, UnitSystem.METRIC, metricHint = true).metric)
    }
}

class TemperatureDetectorTest {
    @Test
    fun detectsAllFixtureTemperatures() {
        val cases = Fixtures.cases("temperatures.json")
        for (case in cases) {
            val o = case.jsonObject
            val text = o.getValue("text").jsonPrimitive.content
            val expected = o.getValue("temps").jsonArray.map {
                val t = it.jsonObject
                Triple(t.getValue("value").jsonPrimitive.int, t.getValue("unit").jsonPrimitive.content, t.getValue("match").jsonPrimitive.content)
            }
            val actual = detectTemperatures(text).map { Triple(it.value, it.unit, it.match) }
            assertEquals(text, expected, actual)
            detectTemperatures(text).forEach { assertEquals(it.match, text.substring(it.start, it.end)) }
        }
    }

    @Test
    fun ignoresCupsAbbreviation() {
        assertEquals(emptyList<Temperature>(), detectTemperatures("Add 2 c flour"))
    }
}

class TextRecipeParserTest {
    @Test
    fun parsesAllFixtureTexts() {
        // text-import-social.json: TikTok/Instagram descriptions (titles with emojis, "¿…?", hashtags…).
        val cases = listOf("text-import.json", "text-import-social.json").flatMap { Fixtures.cases(it) }
        assertTrue(cases.size >= 5)
        for (case in cases) {
            val o = case.jsonObject
            val e = o.getValue("expected").jsonObject
            val r = TextRecipeParser.parse(o.getValue("text").jsonPrimitive.content)
            // Subset comparison (like expectSubset in core): only the keys the case lists.
            fun check(k: String, actual: Any?) {
                val v = e[k] ?: return
                val expected: Any? = if (k == "servings") v.jsonPrimitive.intOrNull else v.jsonPrimitive.contentOrNull
                assertEquals("${r.title}: $k", expected, actual)
            }
            check("title", r.title)
            check("summary", r.summary)
            check("servings", r.servings)
            check("ingredientsText", r.ingredientsText)
            check("stepsText", r.stepsText)
            check("notes", r.notes)
        }
    }
}

class FeedParserTest {
    @Test
    fun parsesFixtureFeedsExactly() {
        val expected = Fixtures.json("feeds.expected.json").jsonObject
        for ((file, exp) in expected) {
            val e = exp.jsonObject
            val feed = FeedParser.parse(Fixtures.text(file))
            assertEquals(file, e.getValue("title").jsonPrimitive.content, feed.title)
            assertEquals(file, e.getValue("siteUrl").jsonPrimitive.content, feed.siteUrl)
            val items = e.getValue("items").jsonArray
            assertEquals(file, items.size, feed.items.size)
            items.forEachIndexed { i, it ->
                val x = it.jsonObject
                val a = feed.items[i]
                fun str(k: String) = x[k]?.takeUnless { v -> v is JsonNull }?.jsonPrimitive?.content
                assertEquals("$file#$i id", str("id"), a.id)
                assertEquals("$file#$i title", str("title"), a.title)
                assertEquals("$file#$i link", str("link"), a.link)
                assertEquals("$file#$i imageUrl", str("imageUrl"), a.imageUrl)
                val pub = x["publishedAt"]?.takeUnless { v -> v is JsonNull }?.jsonPrimitive?.long
                assertEquals("$file#$i publishedAt", pub, a.publishedAt)
            }
        }
    }

    @Test
    fun parsesDateVariants() {
        assertEquals(1796121000000L, FeedParser.parseDate("Tue, 01 Dec 2026 10:30:00 +0000"))
        assertEquals(1796121000000L, FeedParser.parseDate("1 Dec 2026 10:30:00 GMT"))
        assertEquals(null, FeedParser.parseDate("ayer"))
    }
}

class ImporterExtrasTest {
    @Test
    fun mapsNutritionAndExtraImages() {
        val html = """<script type="application/ld+json">
            {"@type":"Recipe","name":"X",
             "image":["https://a/x-1x1.jpg","https://a/x-4x3.jpg","https://a/otra.jpg","https://a/mas.jpg"],
             "nutrition":{"@type":"NutritionInformation","calories":"320 kcal","proteinContent":"12 g","fatContent":"9 g","sodiumContent":"1 g"}}
            </script>"""
        val r = RecipeImporter.parse(html, "https://a/x")
        assertEquals("https://a/x-1x1.jpg", r.imageUrl)
        assertEquals(listOf("https://a/otra.jpg", "https://a/mas.jpg"), r.extraImageUrls)
        assertEquals("Calorías: 320 kcal\nGrasas: 9 g\nProteínas: 12 g\nSal: 1 g", r.nutrition)
    }

    @Test
    fun fixturePageHasNoNutrition() {
        val r = RecipeImporter.parse(Fixtures.text("recipe-page.html"), "https://www.cocinatest.com/recetas/tortilla")
        assertEquals("", r.nutrition)
    }
}

class StepHighlighterTest {
    private val ingredients = listOf("600 g de patatas", "1 cebolla", "6 huevos", "250 ml de aceite de oliva", "Sal", "Para la salsa:", "2 tomates")

    @Test
    fun highlightsIngredientsDurationsAndTemperatures() {
        val step = "Pocha las patatas y la cebolla en el aceite de oliva durante 20 minutos a 180 ºC con los tomates."
        val hs = StepHighlighter.highlight(step, ingredients)
        fun text(h: StepHighlighter.Highlight) = step.substring(h.start, h.end)
        val ing = hs.filter { it.kind is StepHighlighter.Kind.Ingredient }.map { text(it) to (it.kind as StepHighlighter.Kind.Ingredient).lineIndex }
        assertEquals(listOf("patatas" to 0, "cebolla" to 1, "aceite de oliva" to 3, "tomates" to 6), ing)
        val dur = hs.single { it.kind is StepHighlighter.Kind.Duration }
        assertEquals("20 minutos", text(dur))
        assertEquals(1200, (dur.kind as StepHighlighter.Kind.Duration).seconds)
        val temp = hs.single { it.kind is StepHighlighter.Kind.Temp }
        assertEquals("180 ºC", text(temp))
    }

    @Test
    fun mentionedIngredientsInOrder() {
        assertEquals(listOf(2, 4), StepHighlighter.mentionedIngredients("Bate los huevos con sal.", ingredients))
    }
}

class ShoppingTextTest {
    @Test
    fun groupsByAisleSkippingChecked() {
        val text = ShoppingText.copyText(
            listOf(
                ShoppingLine("harina", 200.0, "g", "pantry"),
                ShoppingLine("tomate", 2.0, null, "produce"),
                ShoppingLine("leche", 1.5, "cup", "dairy"),
                ShoppingLine("sal", null, null, "spices"),
                ShoppingLine("ajo", 1.0, "clove", "produce", isChecked = true),
                ShoppingLine("aceite", 2.0, "tbsp", "pantry"),
            ),
        )
        assertEquals(
            "Frutas y verduras\n2 tomate\n\nLácteos y huevos\n1½ tazas leche\n\nDespensa\n200 g harina\n2 cdas aceite\n\nEspecias\nsal",
            text,
        )
    }
}

class RelativeTimeTest {
    @Test
    fun spanishRelativeTimes() {
        val now = 1796121000000L
        val z = ZoneOffset.UTC
        assertEquals("hace un momento", RelativeTime.format(now - 20_000, now, z))
        assertEquals("hace 5 min", RelativeTime.format(now - 5 * 60_000, now, z))
        assertEquals("hace 2 horas", RelativeTime.format(now - 2 * 3_600_000, now, z))
        assertEquals("ayer", RelativeTime.format(now - 24 * 3_600_000, now, z))
        assertEquals("hace 3 días", RelativeTime.format(now - 3 * 86_400_000L, now, z))
    }
}
