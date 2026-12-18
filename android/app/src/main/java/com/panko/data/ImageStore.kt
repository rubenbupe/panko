package com.panko.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.security.MessageDigest

/**
 * Recipe images as JPEG: the main one in filesDir/images/<recipeId>.jpg and additional photos
 * content-addressed in filesDir/images/<sha256>.jpg (they can be shared between duplicated recipes).
 */
class ImageStore(private val context: Context) {
    // It used to be a getter with mkdirs() on every access (I/O for every thumbnail drawn).
    private val dir: File by lazy { File(context.filesDir, "images").apply { mkdirs() } }

    /** Temporary cache (editor drafts); the system may clear it. */
    fun cacheDir(): File = context.cacheDir

    fun file(recipeId: String): File = File(dir, "$recipeId.jpg")
    fun exists(recipeId: String): Boolean = file(recipeId).exists()
    fun read(recipeId: String): ByteArray? = file(recipeId).takeIf { it.exists() }?.readBytes()

    fun write(recipeId: String, bytes: ByteArray) {
        dir.mkdirs()
        val target = file(recipeId)
        val tmp = File(dir, "$recipeId.jpg.tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(target)) {
            target.writeBytes(bytes)
            tmp.delete()
        }
    }

    fun delete(recipeId: String) {
        file(recipeId).delete()
    }

    /** Copies a recipe's main image to another one (duplicate). */
    fun copy(fromRecipeId: String, toRecipeId: String): Boolean {
        val bytes = read(fromRecipeId) ?: return false
        write(toRecipeId, bytes)
        return true
    }

    // ---------- Additional photos (by hash) ----------

    fun blobFile(hash: String): File = File(dir, "${hash.lowercase()}.jpg")
    fun blobExists(hash: String): Boolean = blobFile(hash).exists()
    fun readBlob(hash: String): ByteArray? = blobFile(hash).takeIf { it.exists() }?.readBytes()

    /** Saves a JPEG by content and returns its sha256. */
    fun writeBlob(bytes: ByteArray): String {
        val hash = sha256(bytes)
        if (!blobExists(hash)) write(hash, bytes)
        return hash
    }

    fun deleteBlob(hash: String) {
        blobFile(hash).delete()
    }

    /** Reads an image from the photo picker and normalizes it to JPEG (max 1600 px, honors EXIF on API 28+). */
    fun jpegFromUri(uri: Uri): ByteArray? = runCatching {
        val bitmap = if (Build.VERSION.SDK_INT >= 28) {
            decodeScaled(ImageDecoder.createSource(context.contentResolver, uri))
        } else {
            val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
            decodeLegacy(bytes)
        }
        bitmap?.let(::compress)
    }.getOrNull()

    /** Normaliza bytes descargados (cualquier formato soportado) a JPEG. */
    fun jpegFromBytes(bytes: ByteArray): ByteArray? = runCatching {
        val bitmap = if (Build.VERSION.SDK_INT >= 28) {
            decodeScaled(ImageDecoder.createSource(ByteBuffer.wrap(bytes)))
        } else {
            decodeLegacy(bytes)
        }
        bitmap?.let(::compress)
    }.getOrNull()

    /**
     * Imported photo ready to save (docs/IMPORTERS.md §1, same rule on iOS and web; the server checks it):
     * a JPEG of ≤ 1600 px and ≤ 500 KB is stored as is; otherwise it's downscaled to 1600 px on the long side and recompressed.
     * null if it's not an image.
     */
    fun jpegFullSize(bytes: ByteArray): ByteArray? {
        val isJpeg = bytes.size >= 3 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() && bytes[2] == 0xFF.toByte()
        if (isJpeg && bytes.size <= KEEP_BYTES) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth in 1..MAX_DIMENSION && bounds.outHeight in 1..MAX_DIMENSION) return bytes
        }
        return jpegFromBytes(bytes)
    }

    @RequiresApi(28)
    private fun decodeScaled(source: ImageDecoder.Source): Bitmap? =
        ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            val w = info.size.width
            val h = info.size.height
            val scale = MAX_DIMENSION.toFloat() / maxOf(w, h)
            if (scale < 1f) decoder.setTargetSize((w * scale).toInt().coerceAtLeast(1), (h * scale).toInt().coerceAtLeast(1))
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }

    private fun decodeLegacy(bytes: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_DIMENSION) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return null
        // inSampleSize only reduces in powers of 2: adjust to the exact long side
        val scale = MAX_DIMENSION.toFloat() / maxOf(decoded.width, decoded.height)
        if (scale >= 1f) return decoded
        val scaled = Bitmap.createScaledBitmap(decoded, (decoded.width * scale).toInt().coerceAtLeast(1), (decoded.height * scale).toInt().coerceAtLeast(1), true)
        if (scaled !== decoded) decoded.recycle()
        return scaled
    }

    private fun compress(bitmap: Bitmap): ByteArray {
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)
        return out.toByteArray()
    }

    companion object {
        private const val MAX_DIMENSION = 1600
        private const val QUALITY = 82
        private const val KEEP_BYTES = 500 * 1024

        fun sha256(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }
}
