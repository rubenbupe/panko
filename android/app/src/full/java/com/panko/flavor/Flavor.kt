package com.panko.flavor

import com.panko.cutout.CutoutSegmenter
import com.panko.cutout.MlKitCutout
import com.panko.data.MlKitTextOcr
import com.panko.data.TextOcr
import com.panko.ui.cook.CameraHandsFreeBackend
import com.panko.ui.cook.MediaPipeHandsFree

/**
 * What differs between distributions (android/README.md). Full flavor: ML Kit OCR and subject segmentation (cutout
 * cards), MediaPipe camera hands-free.
 */
object Flavor {
    /** On-device text recognition for photo / scanned-PDF import; null = none (the server reads them). */
    val textOcr: TextOcr? by lazy { MlKitTextOcr() }

    /** Camera hands-free in cook mode; null = not in this build (the option is hidden). */
    val cameraHandsFree: CameraHandsFreeBackend? = MediaPipeHandsFree

    /** On-device subject segmentation for cutout cards; null = none (AI images use the flood fill). */
    val cutoutSegmenter: CutoutSegmenter? by lazy { MlKitCutout() }
}
