package com.panko.data

import com.panko.core.OcrTextCleaner
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** OCR lines → cleaned text → TextRecipeParser draft (the glue MediaImportService uses), with a fake recognizer. */
class MediaImportOcrTest {
    private val pages = mapOf(
        1.toByte() to listOf("Lentil soup", "Ingredients", "200 g lentils", "1 onion"),
        2.toByte() to listOf("Method", "Cook the lentils with the onion over a low", "heat for forty minutes."),
    )
    private val fakeOcr = TextOcr { jpeg -> pages[jpeg.first()] ?: error("unreadable page") }

    @Test
    fun recognizesPagesInOrderAndParsesARecipe() = runBlocking {
        val text = fakeOcr.recognizeAll(listOf(byteArrayOf(1), byteArrayOf(9), byteArrayOf(2)))
        // A failing page is skipped; the wrapped step line is joined back.
        assertTrue(text.contains("Cook the lentils with the onion over a low heat for forty minutes."))
        val draft = MediaImportService.localDraft(text, "fallback")!!
        assertEquals("Lentil soup", draft.title)
        assertEquals("200 g lentils\n1 onion", draft.ingredientsText)
        assertTrue(draft.stepsText.startsWith("Cook the lentils"))
        assertTrue(MediaImportService.isRecipe(draft))
    }

    @Test
    fun noTextMeansNoDraftAndLooseTextIsNotARecipe() {
        assertNull(MediaImportService.localDraft("  ", "x"))
        assertNull(MediaImportService.localDraft(null, "x"))
        val loose = MediaImportService.localDraft("Grandma's card", "scan")!!
        assertFalse(MediaImportService.isRecipe(loose))
    }

    @Test
    fun cleanerKeepsShortIngredientLinesAndCollapsesBlanks() {
        val text = OcrTextCleaner.clean(listOf("2 tomatoes", "salt", "", "", "Mix everything in a big", "bowl and serve-", "ready."))
        assertEquals("2 tomatoes\nsalt\n\nMix everything in a big bowl and serveready.", text)
    }
}
