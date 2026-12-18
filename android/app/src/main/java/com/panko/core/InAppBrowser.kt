package com.panko.core

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Opens a web page in the in-app browser (Custom Tab) without the androidx.browser library: the Custom Tabs
 * session extra is enough for Chrome (or another compatible browser) to open it on top of the app.
 * If there's no compatible browser, it falls back to opening it normally.
 */
object InAppBrowser {
    private const val EXTRA_SESSION = "android.support.customtabs.extra.SESSION"
    private const val EXTRA_TOOLBAR_COLOR = "android.support.customtabs.extra.TOOLBAR_COLOR"
    private const val EXTRA_TITLE_VISIBILITY = "android.support.customtabs.extra.TITLE_VISIBILITY"
    private const val EXTRA_SHARE_STATE = "androidx.browser.customtabs.extra.SHARE_STATE"

    fun open(context: Context, url: String, toolbarColor: Int? = null) {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            putExtras(Bundle().apply { putBinder(EXTRA_SESSION, null) })
            putExtra(EXTRA_TITLE_VISIBILITY, 1)
            putExtra(EXTRA_SHARE_STATE, 1)
            toolbarColor?.let { putExtra(EXTRA_TOOLBAR_COLOR, it) }
            if (context !is android.app.Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
            context.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
        }
    }
}

/** Text with detected URLs as tappable links (opened with the `LocalUriHandler`: in-app browser). */
object LinkText {
    private val urlPattern = android.util.Patterns.WEB_URL

    fun detect(text: String, linkColor: androidx.compose.ui.graphics.Color): androidx.compose.ui.text.AnnotatedString =
        androidx.compose.ui.text.buildAnnotatedString {
            append(text)
            if (!text.contains("http") && !text.contains("www.")) return@buildAnnotatedString
            val m = urlPattern.matcher(text)
            while (m.find()) {
                val raw = m.group()
                if (!raw.contains('.') || (!raw.startsWith("http") && !raw.startsWith("www."))) continue
                val url = if (raw.startsWith("http")) raw else "https://$raw"
                addLink(
                    androidx.compose.ui.text.LinkAnnotation.Url(
                        url,
                        androidx.compose.ui.text.TextLinkStyles(
                            androidx.compose.ui.text.SpanStyle(color = linkColor),
                        ),
                    ),
                    m.start(), m.end(),
                )
            }
        }
}
