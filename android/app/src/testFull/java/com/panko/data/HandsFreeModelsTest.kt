package com.panko.data

import com.panko.app.BuildConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HandsFreeModelsTest {
    @Test
    fun serverFirstThenGoogle() {
        val urls = HandsFreeModels.sources(HandsFreeModels.Model.HAND, "https://panko.example.com/")
        assertEquals(
            listOf(
                "https://panko.example.com/mediapipe/${BuildConfig.WEB_MEDIAPIPE_VERSION}/hand_landmarker.task",
                HandsFreeModels.Model.HAND.googleUrl,
            ),
            urls,
        )
        assertTrue(BuildConfig.WEB_MEDIAPIPE_VERSION.isNotEmpty())
    }

    @Test
    fun withoutServerOnlyGoogle() {
        assertEquals(listOf(HandsFreeModels.Model.FACE.googleUrl), HandsFreeModels.sources(HandsFreeModels.Model.FACE, ""))
    }
}
