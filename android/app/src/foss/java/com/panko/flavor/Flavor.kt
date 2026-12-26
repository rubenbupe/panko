package com.panko.flavor

import com.panko.cutout.CutoutSegmenter
import com.panko.data.TextOcr
import com.panko.ui.cook.CameraHandsFreeBackend

/**
 * What differs between distributions (android/README.md). Foss flavor: only free software built from source, so no
 * ML Kit and no MediaPipe. Photo and scanned-PDF import sends the images to the user's Panko server
 * (MediaImportService.recognizer); camera hands-free is left out; no on-device cutouts (cutout cards show AI ones,
 * finished with the shared flood fill, and those made on the user's other devices).
 */
object Flavor {
    /** No on-device text recognition. */
    val textOcr: TextOcr? = null

    /** No camera hands-free: Settings and cook mode hide the option. */
    val cameraHandsFree: CameraHandsFreeBackend? = null

    /** No on-device subject segmentation. */
    val cutoutSegmenter: CutoutSegmenter? = null
}
