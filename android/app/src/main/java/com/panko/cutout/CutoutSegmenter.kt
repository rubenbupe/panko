package com.panko.cutout

import android.graphics.Bitmap

/**
 * On-device subject segmentation for cutout cards (docs/ARCHITECTURE.md §4.6). The full flavor has ML Kit's subject
 * segmentation; the foss flavor has none (no device cutouts; AI images are finished with the shared flood fill).
 */
interface CutoutSegmenter {
    /**
     * Foreground mask of [bitmap] at its size, one value 0–255 per pixel (row major), or null when there's no subject.
     * Throws [Unavailable] when segmentation can't run on this device (model missing, no Play services).
     */
    suspend fun mask(bitmap: Bitmap): IntArray?

    class Unavailable(cause: Throwable? = null) : Exception(cause)
}
