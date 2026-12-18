package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DeepLinkTest {
    @Test fun parsesAllRoutes() {
        assertEquals(DeepLink.PlanToday, DeepLink.parse("panko://plan/today"))
        assertEquals(DeepLink.PlanToday, DeepLink.parse("panko://plan"))
        assertEquals(DeepLink.PlanToday, DeepLink.parse("panko://plan_today"))
        assertEquals(DeepLink.Shopping, DeepLink.parse("panko://shopping"))
        assertEquals(DeepLink.ShoppingAdd(null), DeepLink.parse("panko://shopping/add"))
        assertEquals(DeepLink.ShoppingAdd("2 l de leche"), DeepLink.parse("panko://shopping/add?item=2%20l%20de%20leche"))
        assertEquals(DeepLink.ShoppingAdd("huevos camperos"), DeepLink.parse("panko://shopping/add?item=huevos+camperos"))
        assertEquals(DeepLink.Search("tortilla"), DeepLink.parse("panko://recipes/search?q=tortilla"))
        assertEquals(DeepLink.Search(null), DeepLink.parse("panko://recipes/search"))
        assertEquals(DeepLink.Search(null), DeepLink.parse("panko://search"))
        assertEquals(DeepLink.Recipes, DeepLink.parse("panko://recipes"))
        assertEquals(DeepLink.Recipe("abc-123"), DeepLink.parse("panko://recipe/abc-123"))
        assertEquals(DeepLink.Cook("abc-123"), DeepLink.parse("panko://cook/abc-123"))
        assertEquals(DeepLink.Cook(null), DeepLink.parse("panko://cook"))
        assertEquals(DeepLink.Import("https://example.com/r?id=1&x=2"), DeepLink.parse("panko://import?url=https%3A%2F%2Fexample.com%2Fr%3Fid%3D1%26x%3D2"))
        assertEquals(DeepLink.Import(null), DeepLink.parse("panko://import"))
        assertEquals(DeepLink.Discover, DeepLink.parse("panko://discover"))
        assertEquals(DeepLink.Settings, DeepLink.parse("PANKO://settings"))
    }

    @Test fun rejectsForeignOrBroken() {
        assertNull(DeepLink.parse(null))
        assertNull(DeepLink.parse(""))
        assertNull(DeepLink.parse("https://panko.app/plan"))
        assertNull(DeepLink.parse("panko://unknown"))
        assertNull(DeepLink.parse("panko://recipe"))
        assertNull(DeepLink.parse("panko://plan/%%%"))
    }

    @Test fun roundTrips() {
        listOf(
            DeepLink.PlanToday, DeepLink.Shopping, DeepLink.ShoppingAdd("pan de molde & más"), DeepLink.ShoppingAdd(null),
            DeepLink.Recipes, DeepLink.Search("crema catalana"), DeepLink.Search(null), DeepLink.Recipe("id 1/2"),
            DeepLink.Cook("x"), DeepLink.Cook(null), DeepLink.Import("https://a.b/c?d=e&f=g"), DeepLink.Discover, DeepLink.Settings,
        ).forEach { assertEquals(it.toUri(), it, DeepLink.parse(it.toUri())) }
    }
}
