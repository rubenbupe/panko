package com.panko.core

import com.panko.ui.recipes.RecipeFilter
import com.panko.ui.search.RecentSearch
import com.panko.ui.search.RecentSearches
import org.junit.Assert.assertEquals
import org.junit.Test

class RecentSearchesTest {
    @Test
    fun encodeDecodeRoundTrip() {
        val list = listOf(
            RecentSearch("tortilla", listOf(RecipeFilter.Folder("f1"), RecipeFilter.Tag("t1"))),
            RecentSearch("", listOf(RecipeFilter.Unsorted)),
            RecentSearch("sopa", emptyList()),
        )
        assertEquals(list, RecentSearches.decode(RecentSearches.encode(list)))
    }

    @Test
    fun badJsonIsEmpty() {
        assertEquals(emptyList<RecentSearch>(), RecentSearches.decode("not json"))
        assertEquals(emptyList<RecentSearch>(), RecentSearches.decode("{}"))
    }
}
