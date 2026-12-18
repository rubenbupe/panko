package com.panko.data

import android.content.Context
import com.panko.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.security.MessageDigest

/**
 * MediaPipe models for camera hands-free (shared/models/README.md), downloaded the first time a camera mode is chosen
 * instead of being packaged in the APK. Tried first from the user's Panko server (it serves the web build, which
 * self-hosts them under `mediapipe/<version>/`), then from Google's storage. Accepted only if the SHA-256 matches, so
 * a server that answers with something else (the SPA's index.html, an older model) is simply skipped.
 */
object HandsFreeModels {
    enum class Model(val fileName: String, val sha256: String, val googleUrl: String) {
        HAND(
            "hand_landmarker.task",
            "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
            "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        ),
        FACE(
            "face_landmarker.task",
            "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
            "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        ),
    }

    fun forMode(mode: HandsFreeMode): Model? = when (mode) {
        HandsFreeMode.HAND -> Model.HAND
        HandsFreeMode.FACE -> Model.FACE
        else -> null
    }

    private fun dir(context: Context) = File(context.filesDir, "mediapipe")

    fun file(context: Context, model: Model) = File(dir(context), model.fileName)

    /** Downloaded and verified (the file only appears after its hash is checked). */
    fun isReady(context: Context, model: Model) = file(context, model).isFile

    /** The model mapped into memory for MediaPipe's `BaseOptions.setModelAssetBuffer`. */
    fun buffer(context: Context, model: Model): ByteBuffer =
        FileInputStream(file(context, model)).use { it.channel.map(FileChannel.MapMode.READ_ONLY, 0, it.channel.size()) }

    /** Candidate URLs, in order: the Panko server (if any), then Google. */
    internal fun sources(model: Model, serverUrl: String?): List<String> = listOfNotNull(
        serverUrl?.trim()?.trimEnd('/')?.takeIf { it.startsWith("http") }
            ?.let { "$it/mediapipe/${BuildConfig.WEB_MEDIAPIPE_VERSION}/${model.fileName}" },
        model.googleUrl,
    )

    /** Downloads [model] if it isn't there yet. Throws if no source gave a file with the right hash. */
    suspend fun ensure(context: Context, model: Model, serverUrl: String?) = withContext(Dispatchers.IO) {
        if (isReady(context, model)) return@withContext
        val target = file(context, model)
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${model.fileName}.part")
        var last: Exception? = null
        for (url in sources(model, serverUrl)) {
            try {
                if (download(url, tmp) == model.sha256) {
                    if (!tmp.renameTo(target)) error("rename")
                    return@withContext
                }
            } catch (e: Exception) {
                last = e
            } finally {
                tmp.delete()
            }
        }
        throw last ?: IllegalStateException("${model.fileName}: hash mismatch")
    }

    /** Streams [url] into [out] and returns its SHA-256 (hex). */
    private fun download(url: String, out: File): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 30_000
        }
        try {
            if (conn.responseCode != 200) error("HTTP ${conn.responseCode}")
            val digest = MessageDigest.getInstance("SHA-256")
            conn.inputStream.use { input ->
                out.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        digest.update(buf, 0, n)
                        output.write(buf, 0, n)
                    }
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        } finally {
            conn.disconnect()
        }
    }
}
