package com.panko.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.net.URI

/** Video platforms whose page is read on the phone itself (home IP, user's session); the server never downloads videos. */
enum class VideoPlatform(val id: String, val displayName: String) {
    TIKTOK("tiktok", "TikTok"),
    INSTAGRAM("instagram", "Instagram"),
    YOUTUBE("youtube", "YouTube");

    companion object {
        fun from(url: String): VideoPlatform? {
            val host = runCatching { URI(url.trim()).host }.getOrNull()?.lowercase() ?: return null
            fun matches(domain: String) = host == domain || host.endsWith(".$domain")
            return when {
                matches("tiktok.com") -> TIKTOK
                matches("instagram.com") -> INSTAGRAM
                matches("youtube.com") || matches("youtu.be") -> YOUTUBE
                else -> null
            }
        }
    }
}

/** Data read from a video page (same fields as iOS `VideoPageInfo`). */
data class VideoPageInfo(
    val caption: String? = null,
    val title: String? = null,
    val author: String? = null,
    val videoUrl: String? = null,
    val thumbnailUrl: String? = null,
    val durationSec: Double? = null,
    val images: List<String> = emptyList(),
    val loginWall: Boolean = false,
) {
    /** Fills what's missing here with [other]'s values. */
    fun merge(other: VideoPageInfo) = VideoPageInfo(
        caption = caption.nonBlank() ?: other.caption.nonBlank(),
        title = title.nonBlank() ?: other.title.nonBlank(),
        author = author.nonBlank() ?: other.author.nonBlank(),
        videoUrl = videoUrl.nonBlank() ?: other.videoUrl.nonBlank(),
        thumbnailUrl = thumbnailUrl.nonBlank() ?: other.thumbnailUrl.nonBlank(),
        durationSec = durationSec ?: other.durationSec,
        images = images.ifEmpty { other.images },
        loginWall = loginWall || other.loginWall,
    )

    val isComplete: Boolean get() = caption.nonBlank() != null && (videoUrl.nonBlank() != null || images.isNotEmpty())
}

private fun String?.nonBlank(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

/**
 * What the hidden web view reports besides the page's HTML: things only the live DOM knows
 * (the `<video>` element's source, the rendered caption of Instagram's embed, the current path).
 */
data class VideoDomHints(
    val videoSrc: String? = null,
    val captionText: String? = null,
    val authorText: String? = null,
    val path: String? = null,
    val hasLoginForm: Boolean = false,
)

/** Pure extraction of caption, author, video URL… from a video page's HTML (mirrors iOS `VideoExtractors`). */
object VideoPageParser {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun parse(platform: VideoPlatform, html: String, dom: VideoDomHints = VideoDomHints()): VideoPageInfo {
        var info = when (platform) {
            VideoPlatform.TIKTOK -> tiktok(html)
            VideoPlatform.INSTAGRAM -> instagram(html, dom)
            VideoPlatform.YOUTUBE -> VideoPageInfo()
        }
        val src = dom.videoSrc?.takeIf { it.startsWith("http") }
        info = info.merge(
            VideoPageInfo(
                videoUrl = src,
                caption = meta(html, "og:description") ?: meta(html, "description"),
                title = meta(html, "og:title"),
                thumbnailUrl = meta(html, "og:image"),
            ),
        )
        return info
    }

    // ---------------------------------------------------------------- TikTok

    private val rehydration = Regex(
        """<script[^>]*\bid\s*=\s*["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>(.*?)</script>""",
        setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE),
    )

    /** TikTok embeds the post in `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">` (webapp.video-detail → itemStruct). */
    fun tiktok(html: String): VideoPageInfo {
        val raw = rehydration.find(html)?.groupValues?.get(1)?.trim() ?: return VideoPageInfo()
        val root = runCatching { json.parseToJsonElement(raw) }.getOrNull() as? JsonObject ?: return VideoPageInfo()
        val item = root.obj("__DEFAULT_SCOPE__")?.obj("webapp.video-detail")?.obj("itemInfo")?.obj("itemStruct")
            ?: return VideoPageInfo()
        // `contents` keeps the description's line breaks (in `desc` they come flattened).
        val lines = (item["contents"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.str("desc") }
        val caption = if (lines.size > 1) lines.joinToString("\n") else item.str("desc")
        val author = item.obj("author")?.let { it.str("nickname").nonBlank() ?: it.str("uniqueId") }
        val imagePost = item.obj("imagePost")
        val imageList = (imagePost?.get("images") as? JsonArray)
        if (imageList != null) {
            val images = imageList.mapNotNull { (it as? JsonObject)?.obj("imageURL")?.firstUrl() }
            return VideoPageInfo(
                caption = caption, author = author, images = images,
                thumbnailUrl = imagePost.obj("cover")?.obj("imageURL")?.firstUrl(),
            )
        }
        val video = item.obj("video")
        return VideoPageInfo(
            caption = caption,
            author = author,
            videoUrl = video?.let { it.str("playAddr").nonBlank() ?: it.str("downloadAddr").nonBlank() },
            thumbnailUrl = video?.let { it.str("originCover").nonBlank() ?: it.str("cover").nonBlank() },
            durationSec = (video?.get("duration") as? JsonPrimitive)?.doubleOrNull?.takeIf { it > 0 },
        )
    }

    /** TikTok photo posts (`/photo/<id>`) carry no data; the same post at `/video/<id>` does. */
    fun tiktokVideoRoute(url: String): String? {
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        val path = uri.rawPath ?: return null
        if (!path.contains("/photo/")) return null
        return URI(uri.scheme, uri.rawAuthority, path.replace("/photo/", "/video/"), null, null).toString()
    }

    fun isTikTokShortLink(url: String): Boolean {
        val uri = runCatching { URI(url) }.getOrNull() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return host.startsWith("vm.") || host.startsWith("vt.") || (uri.path ?: "").startsWith("/t/")
    }

    // ---------------------------------------------------------------- Instagram

    private val videoVersions = Regex(""""video_versions":\s*\[\s*\{[^\]]*?"url":\s*"([^"]+)"""")
    private val videoUrl = Regex(""""video_url":\s*"([^"]+)"""")
    private val escapedVideoUrl = Regex("""\\"video_url\\":\s*\\"(.*?)\\"""")
    private val captionText = Regex(""""caption":\s*\{[^{}]*?"text":\s*"((?:[^"\\]|\\.)*)"""")
    private val username = Regex(""""username":\s*"([^"]+)"""")

    fun instagram(html: String, dom: VideoDomHints = VideoDomHints()): VideoPageInfo {
        val video = videoVersions.find(html)?.let { unescape(it.groupValues[1]) }
            ?: videoUrl.find(html)?.let { unescape(it.groupValues[1]) }
            ?: escapedVideoUrl.find(html)?.let { unescape(unescape(it.groupValues[1])) }
        val caption = captionText.find(html)?.let { unescape(it.groupValues[1]) }.nonBlank() ?: dom.captionText.nonBlank()
        val author = username.find(html)?.let { unescape(it.groupValues[1]) } ?: dom.authorText.nonBlank()
        val loginWall = (dom.path ?: "").startsWith("/accounts/login") || dom.hasLoginForm
        return VideoPageInfo(caption = caption, author = author, videoUrl = video, loginWall = loginWall)
    }

    /** Shortcode of a reel/post link (`/reel/<code>/`, `/p/<code>/`, `/tv/<code>/`). */
    fun instagramCode(url: String): String? {
        val path = runCatching { URI(url).path }.getOrNull() ?: return null
        val parts = path.split('/').filter { it.isNotEmpty() }
        val i = parts.indexOfFirst { it in setOf("reel", "reels", "p", "tv") }
        return if (i >= 0 && i + 1 < parts.size) parts[i + 1] else null
    }

    fun instagramEmbedUrl(code: String) = "https://www.instagram.com/reel/$code/embed/captioned/"

    // ---------------------------------------------------------------- helpers

    private val metaTag = Regex("""<meta\b[^>]*>""", RegexOption.IGNORE_CASE)
    private val attribute = Regex("""([a-zA-Z:-]+)\s*=\s*("([^"]*)"|'([^']*)')""")

    /** `<meta property|name="key" content="…">`, entities decoded. */
    fun meta(html: String, key: String): String? {
        for (tag in metaTag.findAll(html)) {
            val attrs = attribute.findAll(tag.value).associate { m ->
                m.groupValues[1].lowercase() to (m.groups[3]?.value ?: m.groups[4]?.value ?: "")
            }
            if (attrs["property"] == key || attrs["name"] == key) {
                return attrs["content"]?.let(Html::decodeEntities).nonBlank()
            }
        }
        return null
    }

    /** JSON string escapes (`\n`, `é`, `\/`) → text. */
    fun unescape(s: String): String = runCatching { json.decodeFromString<String>("\"$s\"") }.getOrDefault(s)

    private fun JsonObject.obj(key: String) = this[key] as? JsonObject
    private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
    private fun JsonObject.firstUrl(): String? =
        ((this["urlList"] as? JsonArray)?.firstOrNull() as? JsonPrimitive)?.contentOrNull
}
