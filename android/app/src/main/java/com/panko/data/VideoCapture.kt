package com.panko.data

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.os.Build
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import com.panko.core.VideoDomHints
import com.panko.core.VideoPageInfo
import com.panko.core.VideoPageParser
import com.panko.core.VideoPlatform
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.util.UUID
import kotlin.coroutines.coroutineContext
import kotlin.coroutines.resume

/** What's obtained from a video on the phone. The video itself never leaves the device: only text, audio and frames. */
class VideoCaptureResult(
    val platform: VideoPlatform,
    val pageUrl: String,
    val title: String?,
    val caption: String?,
    val author: String?,
    val durationSec: Double?,
    /** Thumbnail (JPEG). */
    val thumbnail: ByteArray?,
    /** Audio track (m4a, not re-encoded) in a temporary file, for server-side transcription. Deleted by [close]. */
    val audioFile: File?,
    /** Frames spread across the video (JPEG). */
    val frames: List<ByteArray>,
    /** Photo posts (TikTok carousels): the images and their text (OCR). */
    val photos: List<ByteArray>,
    val photoText: String?,
) : AutoCloseable {
    override fun close() {
        audioFile?.delete()
    }
}

class VideoCaptureException(val platform: VideoPlatform, val loginRequired: Boolean) : IOException("video capture failed: ${platform.id}")

/**
 * TikTok and Instagram capture on the phone (mirrors iOS `VideoCapture`): an invisible WebView reads the page's embedded data
 * (TikTok `__UNIVERSAL_DATA_FOR_REHYDRATION__`, Instagram's `/reel/<code>/embed/captioned/`), the MP4 is downloaded with the
 * web view's cookies, user agent and the page as Referer, and only its audio track (copied, not re-encoded) and a few frames
 * are kept. Temporary files are deleted as soon as they're no longer needed; cancelling the coroutine stops everything.
 */
class VideoCapture(private val context: Context, private val images: ImageStore, private val ocr: TextOcr? = com.panko.flavor.Flavor.textOcr) {

    suspend fun capture(url: String): VideoCaptureResult {
        val platform = VideoPlatform.from(url) ?: throw IOException("not a video link")
        val start = if (platform == VideoPlatform.TIKTOK) resolveTikTok(url) else url
        var (info, finalUrl) = readPage(start, platform)
        // TikTok photo carousels: /photo/<id> carries no data; /video/<id> does.
        if (platform == VideoPlatform.TIKTOK && info.videoUrl == null && info.images.isEmpty()) {
            VideoPageParser.tiktokVideoRoute(finalUrl)?.let { route -> info = info.merge(readPage(route, platform).first) }
        }
        // Instagram without a session: the embed page usually carries the text (and sometimes the video) of public reels.
        if (platform == VideoPlatform.INSTAGRAM && info.videoUrl == null) {
            val code = VideoPageParser.instagramCode(finalUrl) ?: VideoPageParser.instagramCode(url)
            if (code != null) info = info.merge(readPage(VideoPageParser.instagramEmbedUrl(code), platform).first)
        }

        val thumbnail = info.thumbnailUrl?.let { runCatching { downloadBytes(it, finalUrl, MAX_IMAGE_BYTES) }.getOrNull() }
            ?.let(images::jpegFromBytes)

        val photos = info.images.take(MAX_PHOTOS).mapNotNull { photo ->
            coroutineContext.ensureActive()
            runCatching { downloadBytes(photo, finalUrl, MAX_IMAGE_BYTES) }.getOrNull()?.let(images::jpegFromBytes)
        }
        val photoText = if (photos.isEmpty()) null else runCatching { ocr?.recognizeAll(photos) }.getOrNull()?.trim()?.takeIf { it.isNotEmpty() }

        var audio: File? = null
        var frames: List<ByteArray> = emptyList()
        var duration = info.durationSec
        info.videoUrl?.let { videoUrl ->
            val video = tempFile("mp4")
            try {
                downloadToFile(videoUrl, finalUrl, video)
                audio = extractAudio(video)
                val (grabbed, length) = grabFrames(video)
                frames = grabbed
                duration = duration ?: length
            } catch (e: IOException) {
                Log.w(TAG, "video download failed", e)
            } finally {
                video.delete()
            }
        }

        val hasText = !info.caption.isNullOrBlank() || photoText != null
        if (!hasText && audio == null && photos.isEmpty()) {
            throw VideoCaptureException(platform, loginRequired = platform == VideoPlatform.INSTAGRAM && info.loginWall)
        }
        return VideoCaptureResult(
            platform = platform, pageUrl = finalUrl, title = info.title, caption = info.caption, author = info.author,
            durationSec = duration, thumbnail = thumbnail ?: photos.firstOrNull(), audioFile = audio, frames = frames,
            photos = photos, photoText = photoText,
        )
    }

    // ---------------------------------------------------------------- page

    /** Loads [url] in an invisible WebView and polls the extractor until the data is complete or time runs out. */
    @SuppressLint("SetJavaScriptEnabled")
    private suspend fun readPage(url: String, platform: VideoPlatform): Pair<VideoPageInfo, String> = withContext(Dispatchers.Main) {
        val web = WebView(context)
        val loaded = CompletableDeferred<Unit>()
        try {
            web.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                userAgentString = USER_AGENT
                mediaPlaybackRequiresUserGesture = true
                blockNetworkImage = true
            }
            CookieManager.getInstance().setAcceptCookie(true)
            web.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) { loaded.complete(Unit) }

                // Don't open the TikTok/Instagram apps (intent:// and app schemes) from the web view.
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val scheme = request.url.scheme?.lowercase()
                    return scheme != "http" && scheme != "https"
                }
            }
            web.layout(0, 0, 1280, 900)
            web.loadUrl(url)
            // Pages that never finish loading (ads, video): after 12 s whatever is there is read.
            withTimeoutOrNull(LOAD_TIMEOUT_MS) { loaded.await() }

            var best = VideoPageInfo()
            val deadline = System.currentTimeMillis() + EXTRACT_TIMEOUT_MS
            while (System.currentTimeMillis() < deadline) {
                extract(web, platform)?.let { best = best.merge(it) }
                if (best.isComplete) break
                delay(1_000)
            }
            best to (web.url ?: url)
        } finally {
            web.stopLoading()
            web.destroy()
        }
    }

    private suspend fun extract(web: WebView, platform: VideoPlatform): VideoPageInfo? {
        val raw = suspendCancellableCoroutine<String?> { c -> web.evaluateJavascript(EXTRACT_JS) { c.resume(it) } } ?: return null
        return withContext(Dispatchers.Default) {
            runCatching {
                // evaluateJavascript returns the JSON encoding of the script's value (a string here).
                val payload = Json.parseToJsonElement(Json.decodeFromString<String>(raw)) as JsonObject
                fun s(key: String) = (payload[key] as? JsonPrimitive)?.contentOrNull
                val dom = VideoDomHints(
                    videoSrc = s("videoSrc"), captionText = s("captionText"), authorText = s("authorText"), path = s("path"),
                    hasLoginForm = (payload["loginForm"] as? JsonPrimitive)?.booleanOrNull == true,
                )
                VideoPageParser.parse(platform, s("html").orEmpty(), dom)
            }.getOrNull()
        }
    }

    /** Short links (vm./vt.tiktok.com, /t/…) → final URL (first redirect); photo posts are read via /video/<id>. */
    private suspend fun resolveTikTok(url: String): String = withContext(Dispatchers.IO) {
        var target = url
        if (VideoPageParser.isTikTokShortLink(url)) {
            runCatching {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    setRequestProperty("User-Agent", USER_AGENT)
                }
                try {
                    conn.headerField("Location")?.let { target = URL(URL(url), it).toString() }
                } finally {
                    conn.disconnect()
                }
            }
        }
        VideoPageParser.tiktokVideoRoute(target) ?: target
    }

    private fun HttpURLConnection.headerField(name: String): String? = run { responseCode; getHeaderField(name) }

    // ---------------------------------------------------------------- download

    /** Request with the web view's cookies (TikTok's CDN requires them), its user agent and the page as Referer. */
    private fun open(url: String, referer: String): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 15_000
        conn.readTimeout = 60_000
        conn.setRequestProperty("User-Agent", USER_AGENT)
        conn.setRequestProperty("Referer", referer)
        CookieManager.getInstance().getCookie(url)?.takeIf { it.isNotBlank() }?.let { conn.setRequestProperty("Cookie", it) }
        if (conn.responseCode !in 200..299) {
            conn.disconnect()
            throw IOException("HTTP ${conn.responseCode}")
        }
        if (conn.contentLengthLong > MAX_VIDEO_BYTES) {
            conn.disconnect()
            throw IOException("video too large")
        }
        return conn
    }

    private suspend fun downloadBytes(url: String, referer: String, max: Long): ByteArray = withContext(Dispatchers.IO) {
        val conn = open(url, referer)
        try {
            val out = ByteArrayOutputStream()
            copy(conn, max) { b, n -> out.write(b, 0, n) }
            out.toByteArray()
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun downloadToFile(url: String, referer: String, target: File) = withContext(Dispatchers.IO) {
        val conn = open(url, referer)
        try {
            target.outputStream().use { out -> copy(conn, MAX_VIDEO_BYTES) { b, n -> out.write(b, 0, n) } }
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun copy(conn: HttpURLConnection, max: Long, write: (ByteArray, Int) -> Unit) {
        val started = System.currentTimeMillis()
        conn.inputStream.use { input ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                coroutineContext.ensureActive()
                val n = input.read(buffer)
                if (n < 0) break
                total += n
                if (total > max) throw IOException("download too large")
                if (System.currentTimeMillis() - started > DOWNLOAD_TIMEOUT_MS) throw IOException("download too slow")
                write(buffer, n)
            }
        }
    }

    // ---------------------------------------------------------------- media

    /** Copies the AAC audio track into an .m4a as is (no re-encoding). null if there's no AAC audio. */
    private suspend fun extractAudio(video: File): File? = withContext(Dispatchers.IO) {
        val extractor = MediaExtractor()
        val target = tempFile("m4a")
        var muxer: MediaMuxer? = null
        try {
            extractor.setDataSource(video.path)
            val index = (0 until extractor.trackCount).firstOrNull {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_AUDIO_AAC
            } ?: return@withContext null
            val format = extractor.getTrackFormat(index)
            extractor.selectTrack(index)
            val mux = MediaMuxer(target.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).also { muxer = it }
            val track = mux.addTrack(format)
            mux.start()
            val size = if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE) else 1 shl 20
            val buffer = ByteBuffer.allocate(maxOf(size, 64 * 1024))
            val info = MediaCodec.BufferInfo()
            while (true) {
                coroutineContext.ensureActive()
                val n = extractor.readSampleData(buffer, 0)
                if (n < 0) break
                info.set(0, n, extractor.sampleTime, if (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                mux.writeSampleData(track, buffer, info)
                extractor.advance()
            }
            mux.stop()
            target.takeIf { it.length() in 1..MAX_AUDIO_BYTES } ?: run { target.delete(); null }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) { target.delete(); throw e }
            Log.w(TAG, "audio extraction failed", e)
            target.delete()
            null
        } finally {
            runCatching { muxer?.release() }
            extractor.release()
        }
    }

    /** [FRAME_COUNT] frames spread across the video (JPEG, ≤ 1280 px) and its duration in seconds. */
    private suspend fun grabFrames(video: File): Pair<List<ByteArray>, Double?> = withContext(Dispatchers.IO) {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(video.path)
            val ms = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
            if (ms == null || ms <= 0) return@withContext emptyList<ByteArray>() to null
            val frames = (0 until FRAME_COUNT).mapNotNull { i ->
                coroutineContext.ensureActive()
                val us = (ms * 1000.0 * (i + 0.5) / FRAME_COUNT).toLong()
                val bitmap = if (Build.VERSION.SDK_INT >= 27) {
                    retriever.getScaledFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, MAX_FRAME_SIDE, MAX_FRAME_SIDE)
                } else {
                    retriever.getFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                }
                bitmap?.let { jpegUnder(it, MAX_FRAME_BYTES).also { _ -> it.recycle() } }
            }
            frames to ms / 1000.0
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            Log.w(TAG, "frame extraction failed", e)
            emptyList<ByteArray>() to null
        } finally {
            runCatching { retriever.release() }
        }
    }

    private fun jpegUnder(bitmap: Bitmap, max: Int): ByteArray? {
        for (q in intArrayOf(80, 60)) {
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, q, out)
            if (out.size() <= max) return out.toByteArray()
        }
        return null
    }

    private fun tempFile(ext: String): File {
        val dir = File(context.cacheDir, "video-capture").apply { mkdirs() }
        return File(dir, "${UUID.randomUUID()}.$ext")
    }

    /** Leftovers from an interrupted capture (process killed mid-download). */
    fun clearTemp() {
        File(context.cacheDir, "video-capture").listFiles()?.forEach { it.delete() }
    }

    companion object {
        private const val TAG = "PankoVideoCapture"
        /** Same user agent as iOS: the extractors are written against the desktop pages it gets. */
        const val USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
        private const val LOAD_TIMEOUT_MS = 12_000L
        private const val EXTRACT_TIMEOUT_MS = 15_000L
        private const val DOWNLOAD_TIMEOUT_MS = 120_000L
        private const val MAX_VIDEO_BYTES = 200L * 1024 * 1024
        private const val MAX_IMAGE_BYTES = 15L * 1024 * 1024
        /** The server's limit for `audio` uploads. */
        const val MAX_AUDIO_BYTES = 25L * 1000 * 1000
        /** The server's limit for `frames` uploads is 2 MiB. */
        const val MAX_FRAME_BYTES = 1_900_000
        private const val MAX_FRAME_SIDE = 1280
        private const val FRAME_COUNT = 6
        private const val MAX_PHOTOS = 20

        /** Hands the page's HTML and what only the live DOM knows to [VideoPageParser]. */
        private val EXTRACT_JS = """
            (function() {
              var v = document.querySelector('video');
              var c = document.querySelector('.Caption');
              var caption = null;
              if (c) { var k = c.cloneNode(true); k.querySelectorAll('.CaptionUsername,.CaptionComments').forEach(function(n) { n.remove(); }); caption = k.innerText; }
              var u = document.querySelector('.UsernameText,.CaptionUsername');
              return JSON.stringify({
                html: document.documentElement.outerHTML,
                videoSrc: v && v.currentSrc && v.currentSrc.indexOf('blob:') !== 0 ? v.currentSrc : null,
                captionText: caption,
                authorText: u ? u.innerText : null,
                path: location.pathname,
                loginForm: !!document.querySelector('input[name="username"][type="text"]')
              });
            })();
        """.trimIndent()
    }
}

/** Instagram session kept by the WebView's persistent cookies (one-time in-app sign-in). */
object InstagramSession {
    const val LOGIN_URL = "https://www.instagram.com/accounts/login/"

    fun isSignedIn(): Boolean =
        CookieManager.getInstance().getCookie("https://www.instagram.com")?.split(';')?.any { it.trim().startsWith("sessionid=") } == true
}
