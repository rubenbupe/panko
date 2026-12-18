package com.panko.core

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ShoppingCategorizerTest {
    private val fixture = Fixtures.json("categories.json").jsonObject

    @Test
    fun categorizesAllFixtureCases() {
        val cases = Fixtures.docs("categories.json").flatMap { it.jsonObject.getValue("cases").jsonArray }
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val name = o.getValue("name").jsonPrimitive.content
            assertEquals("categorize('$name')", o.getValue("category").jsonPrimitive.content, categorize(name))
        }
    }

    @Test
    fun packagedDictionaryIsSharedData() {
        assertEquals(Fixtures.json("../data/aisles.json"), ShoppingCategorizer.aisleJson)
    }

    @Test
    fun dictionaryMergesEveryLanguage() {
        // Shape: {languages, aisles: {lang: {aisle: [terms]}}, forced: {lang: {aisle: [terms]}}}.
        val json = ShoppingCategorizer.aisleJson
        val languages = json.getValue("languages").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(listOf("es", "en", "ca", "de", "eu", "fr", "gl", "it", "nl", "pt"), languages)
        for (key in listOf("aisles", "forced")) {
            val byLang = json.getValue(key).jsonObject
            val merged = ShoppingCategorizer.mergedTerms(key)
            for (lang in languages) {
                for ((aisle, terms) in byLang.getValue(lang).jsonObject) {
                    val all = merged.getValue(aisle)
                    for (t in terms.jsonArray) assertTrue("$key/$lang/$aisle: ${t.jsonPrimitive.content}", t.jsonPrimitive.content in all)
                }
            }
        }
        // A term of each language and the merged plural suffixes.
        assertEquals("produce", categorize("tomates"))
        assertEquals("produce", categorize("tomatoes"))
    }

    @Test
    fun unknownGoesToOther() {
        assertEquals("other", categorize("papel de horno"))
        assertEquals("other", categorize(""))
    }
}
