package com.panko.widget

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.util.LruCache
import androidx.compose.ui.graphics.toArgb
import com.panko.app.R
import com.panko.appContainer
import com.panko.data.db.RecipeEntity
import com.panko.ui.components.RecipeArt
import com.panko.ui.theme.AccentPalette
import com.panko.ui.theme.pankoColorScheme
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Recipe thumbnails for widgets (recipes without a photo get [RecipeArt]'s default artwork): the saved image (filesDir/images/<id>.jpg) is decoded subsampled
 * to the thumbnail size and cropped square with rounded corners (RemoteViews doesn't clip images on
 * Android < 12). Small in-memory cache: bitmaps travel over binder to the launcher, so they're kept tiny.
 */
object WidgetThumbnails {
    private val cache = object : LruCache<String, Bitmap>(3 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    fun load(context: Context, recipe: RecipeEntity?, sizeDp: Int, radiusDp: Float = 8f): Bitmap? {
        recipe ?: return null
        val density = context.resources.displayMetrics.density
        val px = (sizeDp * density).roundToInt().coerceAtLeast(1)
        val file = context.appContainer.recipes.imageFile(recipe) ?: return artwork(context, recipe.title, px, radiusDp * density)
        val key = "${recipe.id}:${recipe.imageHash}:${file.lastModified()}:$px"
        cache.get(key)?.let { return it }
        val bitmap = runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            val opts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight, px)
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            val decoded = BitmapFactory.decodeFile(file.path, opts) ?: return null
            roundedSquare(decoded, px, radiusDp * density).also { if (it !== decoded) decoded.recycle() }
        }.getOrNull() ?: return null
        cache.put(key, bitmap)
        return bitmap
    }

    /**
     * Default artwork for a recipe without a photo ([RecipeArt], same as in the app): the icon's gradient for the
     * chosen accent (neutral dark surface in dark mode) and the title's initial, centered (thumbnails are small, so no sparkles). Follows the system's
     * dark mode, like the rest of the widget.
     */
    private fun artwork(context: Context, title: String, size: Int, radius: Float): Bitmap {
        val accent = AccentPalette.of(context.appContainer.preferences.accent.value)
        val dark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val initial = RecipeArt.initial(title)
        val key = "art:${accent.key}:$dark:$initial:$size:$radius"
        cache.get(key)?.let { return it }
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val rect = RectF(0f, 0f, size.toFloat(), size.toFloat())
        val scheme = pankoColorScheme(accent, dark)
        val colors = if (dark) RecipeArt.darkStops(scheme.background, scheme.onSurface) else RecipeArt.lightStops(accent)
        val stops = colors.map { it.toArgb() }.toIntArray()
        val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = if (stops.size > 1) LinearGradient(0f, 0f, 0f, size.toFloat(), stops, null, Shader.TileMode.CLAMP) else null
            color = stops.first()
        }
        canvas.drawRoundRect(rect, max(radius, 0f), max(radius, 0f), bg)
        val ink = (if (dark) scheme.primaryContainer else RecipeArt.LIGHT_INK).toArgb()
        val glyph = size * RecipeArt.GLYPH_FRACTION
        if (initial != null) {
            val typeface = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) Typeface.create(Typeface.SERIF, 600, false)
            else Typeface.create(Typeface.SERIF, Typeface.BOLD)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = ink
                this.typeface = typeface
                textSize = glyph
                textAlign = Paint.Align.CENTER
                setShadowLayer(glyph * 0.08f, 0f, glyph * 0.025f, (if (dark) 0x59000000 else 0x2E000000).toInt())
            }
            // Center the cap height (≈ 0.7 em), not the line box.
            canvas.drawText(initial, size / 2f, size / 2f + glyph * 0.35f, paint)
        } else {
            val icon = context.getDrawable(R.drawable.ic_widget_dish)?.mutate()
            if (icon != null) {
                val s = (glyph * 0.8f).roundToInt()
                val l = (size - s) / 2
                icon.setBounds(l, l, l + s, l + s)
                icon.setTint(ink)
                icon.draw(canvas)
            }
        }
        cache.put(key, out)
        return out
    }

    /** Largest power of 2 that keeps the short side >= [target]. */
    internal fun sampleSize(width: Int, height: Int, target: Int): Int {
        var sample = 1
        while (minOf(width, height) / (sample * 2) >= target) sample *= 2
        return sample
    }

    /** Centered crop ("centerCrop") to [size]×[size] with corners of radius [radius]. */
    private fun roundedSquare(src: Bitmap, size: Int, radius: Float): Bitmap {
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val scale = size.toFloat() / minOf(src.width, src.height)
        val matrix = Matrix().apply {
            setScale(scale, scale)
            postTranslate((size - src.width * scale) / 2f, (size - src.height * scale) / 2f)
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
            shader = BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply { setLocalMatrix(matrix) }
        }
        Canvas(out).drawRoundRect(RectF(0f, 0f, size.toFloat(), size.toFloat()), max(radius, 0f), max(radius, 0f), paint)
        return out
    }
}
