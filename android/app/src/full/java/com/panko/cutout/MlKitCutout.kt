package com.panko.cutout

import android.graphics.Bitmap
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * ML Kit subject segmentation (Play services; the model comes with the app's install, src/full/AndroidManifest.xml).
 * Until the model is there, or without Play services, [mask] throws [CutoutSegmenter.Unavailable].
 */
class MlKitCutout : CutoutSegmenter {
    private val client by lazy {
        SubjectSegmentation.getClient(SubjectSegmenterOptions.Builder().enableForegroundConfidenceMask().build())
    }

    override suspend fun mask(bitmap: Bitmap): IntArray? = withContext(Dispatchers.IO) {
        val result = try {
            // Bounded: Play services may still be fetching the model, and a stuck call would block the cutout queue.
            Tasks.await(client.process(InputImage.fromBitmap(bitmap, 0)), 45, java.util.concurrent.TimeUnit.SECONDS)
        } catch (e: Exception) {
            throw CutoutSegmenter.Unavailable(e)
        }
        val buffer = result.foregroundConfidenceMask ?: return@withContext null
        buffer.rewind()
        val n = bitmap.width * bitmap.height
        if (buffer.remaining() < n) return@withContext null
        IntArray(n) { (buffer.get() * 255f + 0.5f).toInt().coerceIn(0, 255) }
    }
}
