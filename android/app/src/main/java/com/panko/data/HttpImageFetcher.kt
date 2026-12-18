package com.panko.data

import coil3.ImageLoader
import coil3.Uri
import coil3.decode.DataSource
import coil3.decode.ImageSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.SourceFetchResult
import coil3.request.Options
import com.panko.app.R
import com.panko.i18n.AppLocale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okio.Path.Companion.toOkioPath
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * http(s) Fetcher for Coil without extra dependencies (we don't have coil-network): HttpURLConnection +
 * a simple disk cache in cacheDir/remote_images (Discover images work offline).
 */
class HttpImageFetcher(private val url: String, private val options: Options, private val cacheDir: File) : Fetcher {
    override suspend fun fetch(): FetchResult = withContext(Dispatchers.IO) {
        val file = File(cacheDir, sha1(url))
        val cached = file.exists() && file.length() > 0
        if (!cached) {
            // Downloaded straight to disk (without loading the whole image in memory) and decoded from the
            // file: Coil can subsample to the target size.
            cacheDir.mkdirs()
            val tmp = File(cacheDir, "${file.name}.${System.nanoTime()}.tmp")
            try {
                download(url) { input -> tmp.outputStream().use { input.copyTo(it) } }
                if (!tmp.renameTo(file)) throw IOException(AppLocale.str(R.string.data_image_save_failed))
            } finally {
                tmp.delete()
            }
            maybeTrim(cacheDir)
        }
        SourceFetchResult(
            source = ImageSource(file.toOkioPath(), options.fileSystem),
            mimeType = null,
            dataSource = if (cached) DataSource.DISK else DataSource.NETWORK,
        )
    }

    private fun download(start: String, sink: (java.io.InputStream) -> Unit) {
        var current = start
        repeat(5) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000
                readTimeout = 20_000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 15) Panko/1.0")
                setRequestProperty("Accept", "image/webp,image/avif,image/*,*/*;q=0.8")
            }
            try {
                when (val code = conn.responseCode) {
                    in 200..299 -> return conn.inputStream.use(sink)
                    in 300..399 -> current = URL(URL(current), conn.getHeaderField("Location") ?: throw IOException(AppLocale.str(R.string.data_redirect_no_target))).toString()
                    else -> throw IOException("HTTP $code")
                }
            } finally {
                conn.disconnect()
            }
        }
        throw IOException(AppLocale.str(R.string.data_too_many_redirects))
    }

    class Factory(private val cacheDir: File) : Fetcher.Factory<Uri> {
        override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher? {
            val scheme = data.scheme?.lowercase()
            if (scheme != "http" && scheme != "https") return null
            return HttpImageFetcher(data.toString(), options, cacheDir)
        }
    }

    private companion object {
        const val MAX_BYTES = 60L * 1024 * 1024
        private val downloadsSinceTrim = java.util.concurrent.atomic.AtomicInteger(0)

        /** Keeps the cache under ~60 MB (deletes the oldest); only every 20 downloads, not on each one. */
        fun maybeTrim(cacheDir: File) {
            if (downloadsSinceTrim.incrementAndGet() % 20 != 1) return
            runCatching {
                val files = cacheDir.listFiles()?.filter { it.isFile } ?: return
                var total = files.sumOf { it.length() }
                if (total <= MAX_BYTES) return
                for (f in files.sortedBy { it.lastModified() }) {
                    total -= f.length()
                    f.delete()
                    if (total <= MAX_BYTES * 3 / 4) break
                }
            }
        }

        fun sha1(s: String): String = MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}
