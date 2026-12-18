package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneOffset

class DiscoverClassifierTest {
    private fun page(ld: String) = "<html><head><script type=\"application/ld+json\">$ld</script></head><body></body></html>"

    @Test
    fun recipePostKeepsTitleImageServingsAndTotalTime() {
        val html = page(
            """{"@context":"https://schema.org","@graph":[{"@type":"Article","headline":"Post"},
            {"@type":"Recipe","name":"Christmas Sprinkle Cookies","image":["/wp/cookies.jpg"],"recipeYield":["20","20 cookies"],
             "prepTime":"PT20M","cookTime":"PT9M","totalTime":"PT29M","recipeIngredient":["1 cup sugar"]}]}""",
        )
        val info = DiscoverClassifier.classify(html, "https://www.inbloombakery.com/christmas-sprinkle-cookies/", now = 5)
        assertTrue(info.isRecipe)
        assertEquals("Christmas Sprinkle Cookies", info.title)
        assertEquals("https://www.inbloombakery.com/wp/cookies.jpg", info.imageUrl)
        assertEquals(20, info.servings)
        assertEquals(29, info.totalMinutes)
        assertEquals(5L, info.checkedAt)
    }

    @Test
    fun totalFallsBackToPrepPlusCook() {
        val html = page("""{"@type":"Recipe","name":"X","prepTime":"PT1H","cookTime":"PT2H33M"}""")
        assertEquals(213, DiscoverClassifier.classify(html, "https://a.com/x").totalMinutes)
    }

    @Test
    fun newsPostIsNotRecipe() {
        val html = page("""{"@type":"NewsArticle","headline":"Cuñado, no tapes la pata de jamón"}""")
        val info = DiscoverClassifier.classify(html, "https://www.directoalpaladar.com/consumidores/x")
        assertFalse(info.isRecipe)
        assertEquals(0, info.failures)
    }

    @Test
    fun urlKeyIgnoresSchemeWwwQueryAndSlash() {
        assertEquals(
            DiscoverClassifier.urlKey("https://www.Blog.com/receta/?utm=1#x"),
            DiscoverClassifier.urlKey("http://blog.com/receta"),
        )
        assertNull(DiscoverClassifier.urlKey("  "))
    }

    @Test
    fun faviconUsesHost() {
        assertEquals("https://www.inbloombakery.com/favicon.ico", DiscoverClassifier.faviconUrl("https://www.inbloombakery.com/a/b?c"))
        assertNull(DiscoverClassifier.faviconUrl(null))
    }

    @Test
    fun relativeAgoForOlderPosts() {
        fun ms(d: LocalDate) = d.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        val now = ms(LocalDate.of(2026, 12, 5))
        assertEquals("hace 3 semanas", RelativeTime.formatAgo(ms(LocalDate.of(2026, 11, 10)), now, ZoneOffset.UTC))
        assertEquals("el mes pasado", RelativeTime.formatAgo(ms(LocalDate.of(2026, 10, 20)), now, ZoneOffset.UTC))
        assertEquals("hace 4 meses", RelativeTime.formatAgo(ms(LocalDate.of(2026, 8, 1)), now, ZoneOffset.UTC))
        assertEquals("hace 2 años", RelativeTime.formatAgo(ms(LocalDate.of(2024, 11, 1)), now, ZoneOffset.UTC))
    }

    @Test
    fun iconPrefersAppleTouchIconAndSkipsSvg() {
        val html = """<html><head>
            <link rel="icon" href="/fav.svg" type="image/svg+xml">
            <link rel="icon" href="/fav-32.png" sizes="32x32">
            <link rel="icon" href="/fav-192.png" sizes="192x192">
            <link rel="apple-touch-icon" href="https://cdn.blog.com/apple.png">
            </head><body><link rel="icon" href="/ignored.png"></body></html>"""
        assertEquals("https://cdn.blog.com/apple.png", DiscoverClassifier.iconUrl(html, "https://blog.com/a/"))
        val noApple = html.replace("apple-touch-icon", "preload")
        assertEquals("https://blog.com/fav-192.png", DiscoverClassifier.iconUrl(noApple, "https://blog.com/a/"))
    }
}
