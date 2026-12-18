package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FeedDiscoveryTest {
    @Test
    fun findsRssAndAtomLinksResolvingRelativeUrls() {
        val html = """
            <html><head>
            <link rel="stylesheet" href="/s.css">
            <link rel="alternate" type="application/rss+xml" title="Comentarios" href="/comments/feed/">
            <link type='application/atom+xml' rel='alternate' href='/feed/atom'>
            <link rel="alternate" type="application/rss+xml" title="Recetas" href="https://blog.example.com/feed/?a=1&amp;b=2">
            <link rel="alternate" hreflang="en" href="/en/">
            </head></html>
        """.trimIndent()
        assertEquals(
            listOf("https://blog.example.com/feed/atom", "https://blog.example.com/feed/?a=1&b=2", "https://blog.example.com/comments/feed/"),
            FeedDiscovery.findFeedLinks(html, "https://blog.example.com/receta/1"),
        )
    }

    @Test
    fun detectsFeedXml() {
        assertTrue(FeedDiscovery.looksLikeFeed("<?xml version=\"1.0\"?><rss version=\"2.0\"><channel/></rss>"))
        assertTrue(FeedDiscovery.looksLikeFeed("\uFEFF<feed xmlns=\"http://www.w3.org/2005/Atom\"></feed>"))
        assertFalse(FeedDiscovery.looksLikeFeed("<!DOCTYPE html><html><head><link rel=\"alternate\" href=\"/feed\"></head></html>"))
    }

    @Test
    fun normalizesInput() {
        assertEquals("https://directoalpaladar.com", FeedDiscovery.normalizeInput(" directoalpaladar.com "))
        assertEquals("http://a.b/feed", FeedDiscovery.normalizeInput("http://a.b/feed"))
    }

    @Test
    fun fallbackCandidatesUseSiteRootAndSkipAnnounced() {
        val c = FeedDiscovery.fallbackCandidates(
            "https://www.recetasderechupete.com/receta/tortilla/",
            exclude = listOf("https://www.recetasderechupete.com/feed"),
        )
        org.junit.Assert.assertEquals("https://www.recetasderechupete.com/rss/", c.first())
        org.junit.Assert.assertTrue(c.all { it.startsWith("https://www.recetasderechupete.com/") })
        org.junit.Assert.assertTrue(c.none { it.endsWith("/feed/") })
    }

    @Test
    fun malformedWordPressFeedIsRepaired() {
        // Real XML from recetasderechupete.com: undeclared media: prefix, duplicated quotes and a stray "&".
        val xml = """<?xml version="1.0" encoding="UTF-8"?><rss version="2.0">
            <channel><title>De Rechupete</title><link>https://www.recetasderechupete.com</link>
            <item><title>Pollo & patatas</title><link>https://x.com/a</link><guid>a</guid>
            <media:content url="https://x.com/a.webp" width=""1199" height=""827" medium="image/webp" /></item>
            </channel></rss>"""
        val feed = FeedParser.parse(xml)
        org.junit.Assert.assertEquals("De Rechupete", feed.title)
        org.junit.Assert.assertEquals(1, feed.items.size)
        org.junit.Assert.assertEquals("Pollo & patatas", feed.items[0].title)
        org.junit.Assert.assertEquals("https://x.com/a.webp", feed.items[0].imageUrl)
    }
}
