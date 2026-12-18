package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoPageParserTest {
    private val tiktokVideo = """
        <html><head>
        <meta property="og:title" content="Quick pasta | TikTok">
        <meta property="og:image" content="https://example.com/og.jpg">
        </head><body>
        <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">
        {"__DEFAULT_SCOPE__":{"webapp.video-detail":{"itemInfo":{"itemStruct":{
          "desc":"Quick pasta 200 g spaghetti 2 cloves garlic",
          "contents":[{"desc":"Quick pasta"},{"desc":"200 g spaghetti"},{"desc":"2 cloves garlic"}],
          "author":{"uniqueId":"chef_sam","nickname":"Chef Sam"},
          "video":{"playAddr":"https://v16.tiktokcdn.com/video.mp4","cover":"https://p16.tiktokcdn.com/cover.jpg","duration":42}
        }}}}}
        </script></body></html>
    """.trimIndent()

    private val tiktokPhotos = """
        <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">
        {"__DEFAULT_SCOPE__":{"webapp.video-detail":{"itemInfo":{"itemStruct":{
          "desc":"Lemon cake",
          "author":{"uniqueId":"baker"},
          "imagePost":{
            "images":[{"imageURL":{"urlList":["https://p16.tiktokcdn.com/1.jpg","https://mirror/1.jpg"]}},{"imageURL":{"urlList":["https://p16.tiktokcdn.com/2.jpg"]}}],
            "cover":{"imageURL":{"urlList":["https://p16.tiktokcdn.com/cover.jpg"]}}
          }
        }}}}}
        </script>
    """.trimIndent()

    private val instagramEmbed = """
        <html><head><meta property="og:image" content="https://scontent.cdninstagram.com/thumb.jpg"></head><body>
        <script>window.__data = {"shortcode_media":{"owner":{"username":"green_kitchen"},
          "video_url":"https:\/\/scontent.cdninstagram.com\/v\/reel.mp4?efg=abc&oh=1",
          "edge_media_to_caption":{"edges":[]},
          "caption":{"pk":"1","text":"Green curry\n400 ml coconut milk\n1 tbsp curry paste"}}};</script>
        </body></html>
    """.trimIndent()

    @Test fun tiktokVideoKeepsLineBreaksAndVideo() {
        val info = VideoPageParser.parse(VideoPlatform.TIKTOK, tiktokVideo)
        assertEquals("Quick pasta\n200 g spaghetti\n2 cloves garlic", info.caption)
        assertEquals("Chef Sam", info.author)
        assertEquals("https://v16.tiktokcdn.com/video.mp4", info.videoUrl)
        assertEquals("https://p16.tiktokcdn.com/cover.jpg", info.thumbnailUrl)
        assertEquals(42.0, info.durationSec!!, 0.0)
        assertEquals("Quick pasta | TikTok", info.title)
        assertTrue(info.isComplete)
    }

    @Test fun tiktokPhotoCarousel() {
        val info = VideoPageParser.tiktok(tiktokPhotos)
        assertEquals(listOf("https://p16.tiktokcdn.com/1.jpg", "https://p16.tiktokcdn.com/2.jpg"), info.images)
        assertEquals("https://p16.tiktokcdn.com/cover.jpg", info.thumbnailUrl)
        assertEquals("baker", info.author)
        assertNull(info.videoUrl)
        assertTrue(info.isComplete)
    }

    @Test fun tiktokWithoutDataFallsBackToMeta() {
        val html = """<meta name="description" content="Tomato soup &amp; bread"><meta property="og:title" content='Soup'>"""
        val info = VideoPageParser.parse(VideoPlatform.TIKTOK, html)
        assertEquals("Tomato soup & bread", info.caption)
        assertEquals("Soup", info.title)
        assertFalse(info.isComplete)
    }

    @Test fun instagramEmbedData() {
        val info = VideoPageParser.parse(VideoPlatform.INSTAGRAM, instagramEmbed)
        assertEquals("https://scontent.cdninstagram.com/v/reel.mp4?efg=abc&oh=1", info.videoUrl)
        assertEquals("Green curry\n400 ml coconut milk\n1 tbsp curry paste", info.caption)
        assertEquals("green_kitchen", info.author)
        assertEquals("https://scontent.cdninstagram.com/thumb.jpg", info.thumbnailUrl)
        assertFalse(info.loginWall)
    }

    @Test fun instagramDoubleEscapedVideoUrl() {
        val html = """<script>require("x", "{\"video_url\":\"https:\\/\\/cdn.example.com\\/clip.mp4\"}")</script>"""
        assertEquals("https://cdn.example.com/clip.mp4", VideoPageParser.instagram(html).videoUrl)
    }

    @Test fun instagramDomCaptionAndLoginWall() {
        val dom = VideoDomHints(captionText = "Banana bread", authorText = "home_baker", path = "/accounts/login/")
        val info = VideoPageParser.parse(VideoPlatform.INSTAGRAM, "<html></html>", dom)
        assertEquals("Banana bread", info.caption)
        assertEquals("home_baker", info.author)
        assertTrue(info.loginWall)
    }

    @Test fun domVideoSourceIgnoresBlobs() {
        assertNull(VideoPageParser.parse(VideoPlatform.TIKTOK, "", VideoDomHints(videoSrc = "blob:https://www.tiktok.com/x")).videoUrl)
        assertEquals("https://cdn.example.com/a.mp4", VideoPageParser.parse(VideoPlatform.TIKTOK, "", VideoDomHints(videoSrc = "https://cdn.example.com/a.mp4")).videoUrl)
    }

    @Test fun mergeKeepsFirstValues() {
        val a = VideoPageInfo(caption = " ", author = "first")
        val b = VideoPageInfo(caption = "from embed", author = "second", videoUrl = "https://v", loginWall = true)
        val m = a.merge(b)
        assertEquals("from embed", m.caption)
        assertEquals("first", m.author)
        assertEquals("https://v", m.videoUrl)
        assertTrue(m.loginWall)
    }

    @Test fun platformsAndLinks() {
        assertEquals(VideoPlatform.TIKTOK, VideoPlatform.from("https://vm.tiktok.com/ZMabc/"))
        assertEquals(VideoPlatform.INSTAGRAM, VideoPlatform.from("https://www.instagram.com/reel/C1x2y3/"))
        assertEquals(VideoPlatform.YOUTUBE, VideoPlatform.from("https://youtu.be/abc"))
        assertNull(VideoPlatform.from("https://notinstagram.com/reel/x"))
        assertEquals("C1x2y3", VideoPageParser.instagramCode("https://www.instagram.com/reel/C1x2y3/?igsh=1"))
        assertEquals("Ab9", VideoPageParser.instagramCode("https://www.instagram.com/chef/p/Ab9/"))
        assertNull(VideoPageParser.instagramCode("https://www.instagram.com/chef/"))
        assertEquals(
            "https://www.tiktok.com/@chef/video/123",
            VideoPageParser.tiktokVideoRoute("https://www.tiktok.com/@chef/photo/123?lang=en"),
        )
        assertNull(VideoPageParser.tiktokVideoRoute("https://www.tiktok.com/@chef/video/123"))
        assertTrue(VideoPageParser.isTikTokShortLink("https://vt.tiktok.com/ZSabc/"))
        assertTrue(VideoPageParser.isTikTokShortLink("https://www.tiktok.com/t/ZTabc/"))
        assertFalse(VideoPageParser.isTikTokShortLink("https://www.tiktok.com/@chef/video/123"))
    }
}
