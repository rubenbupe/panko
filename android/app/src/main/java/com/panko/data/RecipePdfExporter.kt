package com.panko.data

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.os.Build
import android.text.Layout
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.text.style.ForegroundColorSpan
import android.text.style.MetricAffectingSpan
import androidx.compose.ui.graphics.toArgb
import androidx.core.content.FileProvider
import com.panko.app.R
import com.panko.core.IngredientFormatter
import com.panko.core.RecipeText
import com.panko.core.TextUtils
import com.panko.core.UnitSystem
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.ceil
import kotlin.math.roundToInt

/**
 * Exports a recipe to an A4 PDF with the layout shared by every platform (docs/RECIPE-PDF.md): header with photo,
 * title, source, summary and times; scaled/converted ingredients; numbered steps; notes and nutrition.
 * Framework only: [PdfDocument] + [StaticLayout] with pagination.
 */
object RecipePdfExporter {
    private const val PAGE_W = 595 // A4 in points (1/72")
    private const val PAGE_H = 842
    private const val MARGIN = 48f
    private const val CONTENT_W = PAGE_W - 2 * MARGIN

    /** Writes cacheDir/pdf/<title>.pdf and returns the file. */
    suspend fun export(
        context: Context,
        recipe: RecipeEntity,
        image: File?,
        factor: Double,
        unitSystem: UnitSystem,
        accent: Int,
        format: com.panko.core.IngredientFormat = com.panko.core.IngredientFormat.Default,
    ): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "pdf").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() } // only the latest export is kept
        val file = File(dir, fileName(recipe.title))
        val doc = PdfDocument()
        try {
            Writer(doc, accent).render(recipe, image?.takeIf { it.exists() }, factor, unitSystem, format)
            file.outputStream().use { doc.writeTo(it) }
        } finally {
            doc.close()
        }
        file
    }

    /**
     * Several recipes in one file (docs/RECIPE-PDF.md: each one starts on a new page), unscaled; written as
     * cacheDir/pdf/[fileTitle].pdf.
     */
    suspend fun exportMany(
        context: Context,
        recipes: List<Pair<RecipeEntity, File?>>,
        unitSystem: UnitSystem,
        accent: Int,
        fileTitle: String,
        format: com.panko.core.IngredientFormat = com.panko.core.IngredientFormat.Default,
    ): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "pdf").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val file = File(dir, fileName(fileTitle))
        val doc = PdfDocument()
        try {
            val writer = Writer(doc, accent)
            for ((recipe, image) in recipes) writer.render(recipe, image?.takeIf { it.exists() }, 1.0, unitSystem, format)
            file.outputStream().use { doc.writeTo(it) }
        } finally {
            doc.close()
        }
        file
    }

    fun share(context: Context, file: File, title: String) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "application/pdf"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(send, AppLocale.str(R.string.pdf_export_chooser)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    }

    fun fileName(title: String): String {
        val clean = title.replace(Regex("[\\\\/:*?\"<>|\\n\\r\\t]"), " ").replace(Regex("\\s+"), " ").trim().take(80)
        return clean.ifBlank { AppLocale.str(R.string.pdf_recipe_fallback) } + ".pdf"
    }

    /** Sans-serif at a weight (400 regular, 600 semibold, 700 bold); before API 28 anything above 500 is bold. */
    private fun sans(weight: Int): Typeface =
        if (Build.VERSION.SDK_INT >= 28) Typeface.create(Typeface.SANS_SERIF, weight, false)
        else Typeface.create(Typeface.SANS_SERIF, if (weight >= 600) Typeface.BOLD else Typeface.NORMAL)

    /** A span that only swaps the typeface (a weight, on every API level). */
    private class WeightSpan(private val typeface: Typeface) : MetricAffectingSpan() {
        override fun updateDrawState(tp: TextPaint) { tp.typeface = typeface }
        override fun updateMeasureState(tp: TextPaint) { tp.typeface = typeface }
    }

    private class Writer(private val doc: PdfDocument, private val accent: Int) {
        private var pageNo = 0
        private lateinit var page: PdfDocument.Page
        private lateinit var canvas: Canvas
        private var y = MARGIN
        private val top = MARGIN
        private val bottom = PAGE_H - MARGIN

        // Spec colours (docs/RECIPE-PDF.md § Colours).
        private val ink = Color.rgb(0x1C, 0x1C, 0x1E)
        private val body = Color.rgb(0x3A, 0x3A, 0x3C)
        private val secondary = Color.rgb(0x6E, 0x6E, 0x73)
        private val hairline = Color.rgb(0xE5, 0xE5, 0xEA)

        /** The accent as text/marks on paper: the app's accent ink (a deeper tone of its hue; pastels don't read on white). */
        private val accentInk: Int = com.panko.ui.theme.accentInk(androidx.compose.ui.graphics.Color(accent)).toArgb()

        /** Content over an accent fill: a deep shade of the accent on light accents (pastels), white on dark ones. */
        private val onAccent: Int = com.panko.ui.theme.onAccent(androidx.compose.ui.graphics.Color(accent)).toArgb()

        private val semibold = sans(600)

        // Linear + subpixel text: without them the PDF gets advances rounded to whole points (cramped at 10.5 pt).
        private fun paint(size: Float, color: Int = ink, weight: Int = 400, tracking: Float = 0f) =
            TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.LINEAR_TEXT_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
                textSize = size
                this.color = color
                typeface = sans(weight)
                if (tracking != 0f) letterSpacing = tracking / size
            }

        private val titlePaint = paint(22f, weight = 700)
        private val sourcePaint = paint(10f, accentInk, weight = 600)
        private val summaryPaint = paint(10.5f, body)
        private val metaLabelPaint = paint(7.5f, secondary, weight = 600, tracking = 0.6f)
        private val metaValuePaint = paint(12f, weight = 700)
        private val headingPaint = paint(10f, accentInk, weight = 700, tracking = 0.8f)
        private val groupPaint = paint(11f, weight = 600)
        private val bodyPaint = paint(11f)
        private val notesPaint = paint(11f, body)
        private val nutritionLabelPaint = paint(10.5f, secondary)
        private val nutritionValuePaint = paint(10.5f, weight = 600)
        private val footerPaint = paint(8f, secondary, weight = 500).apply { textAlign = Paint.Align.RIGHT }

        /** A page is started and not finished yet (several recipes: each [render] finishes its last page). */
        private var pageOpen = false

        private fun newPage() {
            if (pageOpen) finishPage()
            pageNo++
            pageOpen = true
            page = doc.startPage(PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNo).create())
            canvas = page.canvas
            y = top
        }

        /** Footer: right-aligned, centred in the bottom margin. */
        private fun finishPage() {
            val fm = footerPaint.fontMetrics
            val baseline = PAGE_H - MARGIN / 2 - (fm.ascent + fm.descent) / 2
            canvas.drawText(AppLocale.str(R.string.pdf_footer_page, pageNo), MARGIN + CONTENT_W, baseline, footerPaint)
            doc.finishPage(page)
            pageOpen = false
        }

        /** A text block with a fixed line height ([lineHeight], in points), as in the spec's typography table. */
        private fun layout(
            text: CharSequence, paint: TextPaint, lineHeight: Float, width: Float = CONTENT_W,
            align: Layout.Alignment = Layout.Alignment.ALIGN_NORMAL,
        ): StaticLayout {
            val natural = paint.fontMetrics.let { it.descent - it.ascent }
            return StaticLayout.Builder.obtain(text, 0, text.length, paint, width.toInt())
                .setAlignment(align)
                .setLineSpacing(lineHeight - natural, 1f)
                .setIncludePad(false)
                .setBreakStrategy(android.graphics.text.LineBreaker.BREAK_STRATEGY_HIGH_QUALITY)
                .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NORMAL)
                .build()
        }

        /** Height of a layout, without the spacing StaticLayout may add under its last line. */
        private fun StaticLayout.blockHeight(lineHeight: Float): Float = lineHeight * lineCount

        /** Breaks the page if [height] doesn't fit (never at the top of a page: that would loop). */
        private fun ensure(height: Float) {
            if (y + height > bottom && y > top) newPage()
        }

        /**
         * Draws a block whole at x (moving it to the next page if it doesn't fit); only a block taller than a page
         * is split, line by line. Each line is drawn so its glyphs sit centred in [lineHeight].
         */
        private fun draw(l: StaticLayout, lineHeight: Float, x: Float = MARGIN, keepWith: Float = 0f, mark: ((firstLineCenter: Float) -> Unit)? = null) {
            val h = l.blockHeight(lineHeight)
            if (h <= bottom - top) ensure(h + keepWith)
            mark?.invoke(y + lineHeight / 2)
            for (line in 0 until l.lineCount) {
                if (y + lineHeight > bottom && y > top) newPage()
                val fm = l.paint.fontMetrics
                val baseline = y + lineHeight / 2 - (fm.ascent + fm.descent) / 2
                canvas.save()
                canvas.translate(x, baseline - l.getLineBaseline(line))
                canvas.clipRect(-4f, l.getLineTop(line).toFloat() - 2f, l.width.toFloat() + 4f, l.getLineBottom(line).toFloat())
                l.draw(canvas)
                canvas.restore()
                y += lineHeight
            }
        }

        /** Section heading: 16 pt, uppercase text, 4 pt, a 0.75 pt accent rule, 10 pt. */
        private fun heading(text: String, keepWith: Float) {
            val l = layout(text.uppercase(AppLocale.locale()), headingPaint, 13f)
            ensure(16f + l.blockHeight(13f) + 4.75f + 10f + keepWith)
            y += 16f
            draw(l, 13f)
            y += 4f
            val rule = Paint().apply { color = accent; alpha = (255 * 0.35f).roundToInt() }
            canvas.drawRect(MARGIN, y, MARGIN + CONTENT_W, y + 0.75f, rule)
            y += 0.75f + 10f
        }

        /** Ingredient or step group header: 11 pt semibold. */
        private fun groupHeader(text: String, first: Boolean, keepWith: Float) {
            val l = layout(text, groupPaint, 15f)
            val gap = if (first) 0f else 6f
            ensure(gap + l.blockHeight(15f) + 4f + keepWith)
            y += gap
            draw(l, 15f)
            y += 4f
        }

        fun render(recipe: RecipeEntity, image: File?, factor: Double, unitSystem: UnitSystem, format: com.panko.core.IngredientFormat) {
            newPage()
            header(recipe, image, factor)

            val ingredients = RecipeText.lines(recipe.ingredientsText)
            if (ingredients.isNotEmpty()) {
                val itemWidth = CONTENT_W - 14f
                val layouts = ingredients.map { line ->
                    if (RecipeText.isSection(line)) true to layout(RecipeText.sectionName(line), groupPaint, 15f)
                    else {
                        val parts = IngredientFormatter.format(line, factor, unitSystem, format = format)
                        val sb = SpannableStringBuilder(parts.lead)
                        parts.emphasis?.let {
                            val start = sb.length
                            sb.append(it)
                            if (format.boldQuantity) sb.setSpan(WeightSpan(semibold), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                            sb.setSpan(ForegroundColorSpan(accentInk), start, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        }
                        sb.append(parts.rest)
                        false to layout(sb, bodyPaint, 15.5f, itemWidth)
                    }
                }
                val firstItem = layouts.firstOrNull { !it.first }?.second?.blockHeight(15.5f) ?: 0f
                heading(AppLocale.str(R.string.term_ingredients), if (layouts.first().first) 15f + 4f + firstItem else firstItem)
                layouts.forEachIndexed { i, (isSection, l) ->
                    if (isSection) {
                        val next = layouts.getOrNull(i + 1)?.let { it.second.blockHeight(if (it.first) 15f else 15.5f) } ?: 0f
                        groupHeader(l.text.toString(), i == 0, next)
                    } else {
                        draw(l, 15.5f, MARGIN + 14f) { cy ->
                            canvas.drawCircle(MARGIN + 3f, cy, 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = accentInk })
                        }
                        y += 5f
                    }
                }
            }

            val steps = RecipeText.stepLines(recipe.stepsText)
            if (steps.isNotEmpty()) {
                val layouts = steps.map { s ->
                    when (s) {
                        is RecipeText.StepLine.Section -> layout(s.name, groupPaint, 15f)
                        is RecipeText.StepLine.Numbered -> layout(s.step.text, bodyPaint, 15.5f, CONTENT_W - 28f)
                    }
                }
                val firstStep = steps.indexOfFirst { it is RecipeText.StepLine.Numbered }.takeIf { it >= 0 }?.let { layouts[it].blockHeight(15.5f) } ?: 0f
                heading(AppLocale.str(R.string.term_steps), if (steps.first() is RecipeText.StepLine.Section) 15f + 4f + firstStep else firstStep)
                steps.forEachIndexed { i, s ->
                    when (s) {
                        is RecipeText.StepLine.Section -> groupHeader(s.name, i == 0, layouts.getOrNull(i + 1)?.blockHeight(15.5f) ?: 0f)
                        is RecipeText.StepLine.Numbered -> {
                            draw(layouts[i], 15.5f, MARGIN + 28f) { cy -> stepNumber(s.step.number, cy) }
                            y += 9f
                        }
                    }
                }
            }

            if (recipe.notes.isNotBlank()) {
                val l = layout(recipe.notes.trim(), notesPaint, 15.5f)
                heading(AppLocale.str(R.string.term_notes), minOf(l.blockHeight(15.5f), 31f))
                draw(l, 15.5f)
            }

            val nutrition = RecipeText.lines(recipe.nutrition)
            if (nutrition.isNotEmpty()) {
                heading(AppLocale.str(R.string.term_nutrition), 22f)
                val column = 260f
                nutrition.forEachIndexed { i, line ->
                    val colon = line.indexOf(':')
                    val label = if (colon > 0) line.substring(0, colon).trim() else line.trim()
                    val value = if (colon > 0) line.substring(colon + 1).trim() else ""
                    val valueWidth = minOf(ceil(nutritionValuePaint.measureText(value)) + 1f, column / 2)
                    val labelLayout = layout(label, nutritionLabelPaint, 14f, column - valueWidth - 12f)
                    val valueLayout = layout(value, nutritionValuePaint, 14f, valueWidth.coerceAtLeast(1f), Layout.Alignment.ALIGN_OPPOSITE)
                    val h = maxOf(labelLayout.blockHeight(14f), valueLayout.blockHeight(14f))
                    ensure(h + 8f)
                    val rowTop = y
                    y = rowTop + 4f
                    draw(labelLayout, 14f)
                    y = rowTop + 4f
                    draw(valueLayout, 14f, MARGIN + column - valueWidth)
                    y = rowTop + h + 8f
                    if (i < nutrition.lastIndex) canvas.drawRect(MARGIN, y - 0.25f, MARGIN + column, y + 0.25f, Paint().apply { color = hairline })
                }
            }
            finishPage()
        }

        /** Photo (190 × 142.5, left) and the text column: title, source, summary, meta row. */
        private fun header(recipe: RecipeEntity, image: File?, factor: Double) {
            val photoW = 190f
            val photoH = 142.5f
            val hasPhoto = image != null && drawPhoto(image, RectF(MARGIN, y, MARGIN + photoW, y + photoH))
            val textX = if (hasPhoto) MARGIN + photoW + 20f else MARGIN
            val textW = MARGIN + CONTENT_W - textX
            val startY = y

            draw(layout(recipe.title.ifBlank { AppLocale.str(R.string.pdf_recipe_fallback) }, titlePaint, 25.3f, textW), 25.3f, textX)
            val source = recipe.sourceName?.takeIf { it.isNotBlank() } ?: recipe.sourceUrl?.let { com.panko.core.RecipeImporter.sourceName(it) }
            if (source != null) {
                y += 4f
                draw(layout(source, sourcePaint, 13f, textW), 13f, textX)
            }
            if (recipe.summary.isNotBlank()) {
                y += 8f
                draw(layout(recipe.summary.trim(), summaryPaint, 14.7f, textW), 14.7f, textX)
            }
            val servings = if (recipe.servings > 0) (recipe.servings * factor).roundToInt().coerceAtLeast(1) else 0
            val meta = listOfNotNull(
                servings.takeIf { it > 0 }?.let { AppLocale.str(R.string.term_servings) to "$it" },
                recipe.prepMinutes.takeIf { it > 0 }?.let { AppLocale.str(R.string.pdf_prep_label) to TextUtils.formatMinutes(it) },
                recipe.cookMinutes.takeIf { it > 0 }?.let { AppLocale.str(R.string.pdf_cook_label) to TextUtils.formatMinutes(it) },
                (recipe.prepMinutes + recipe.cookMinutes).takeIf { recipe.prepMinutes > 0 && recipe.cookMinutes > 0 }
                    ?.let { AppLocale.str(R.string.pdf_total_label) to TextUtils.formatMinutes(it) },
            )
            if (meta.isNotEmpty()) {
                y += 12f
                metaRow(meta, textX, textW)
            }
            y = maxOf(y, if (hasPhoto) startY + photoH else y) + 22f
        }

        /** Label over value cells, 20 pt apart, wrapping when they don't fit. */
        private fun metaRow(items: List<Pair<String, String>>, x: Float, width: Float) {
            val cellH = 10f + 2f + 15f
            var cx = x
            val lfm = metaLabelPaint.fontMetrics
            val vfm = metaValuePaint.fontMetrics
            items.forEach { (label, value) ->
                val upper = label.uppercase(AppLocale.locale())
                val w = ceil(maxOf(metaLabelPaint.measureText(upper), metaValuePaint.measureText(value)))
                if (cx > x && cx + w > x + width) {
                    cx = x
                    y += cellH + 8f
                }
                canvas.drawText(upper, cx, y + 5f - (lfm.ascent + lfm.descent) / 2, metaLabelPaint)
                canvas.drawText(value, cx, y + 12f + 7.5f - (vfm.ascent + vfm.descent) / 2, metaValuePaint)
                cx += w + 20f
            }
            y += cellH
        }

        private fun stepNumber(n: Int, cy: Float) {
            val r = 9f
            canvas.drawCircle(MARGIN + r, cy, r, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = accent })
            val p = paint(9f, onAccent, weight = 700).apply { textAlign = Paint.Align.CENTER }
            val fm = p.fontMetrics
            canvas.drawText("$n", MARGIN + r, cy - (fm.ascent + fm.descent) / 2, p)
        }

        /** The photo centre-cropped into [dst] with 10 pt corners; false if it can't be decoded. */
        private fun drawPhoto(file: File, dst: RectF): Boolean {
            val src = decode(file, (dst.width() * 2).roundToInt()) ?: return false
            // PdfDocument stores the bitmap uncompressed: it's center-cropped and downscaled to
            // ~2 px per point before drawing so the PDF doesn't weigh megabytes.
            val aspect = dst.width() / dst.height()
            val cropW: Int
            val cropH: Int
            if (src.width.toFloat() / src.height > aspect) {
                cropH = src.height
                cropW = (src.height * aspect).roundToInt()
            } else {
                cropW = src.width
                cropH = (src.width / aspect).roundToInt()
            }
            val outW = minOf(cropW, (dst.width() * 2f).roundToInt()).coerceAtLeast(1)
            val outH = (outW / aspect).roundToInt().coerceAtLeast(1)
            val bmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            Canvas(bmp).drawBitmap(
                src,
                android.graphics.Rect((src.width - cropW) / 2, (src.height - cropH) / 2, (src.width + cropW) / 2, (src.height + cropH) / 2),
                android.graphics.Rect(0, 0, outW, outH),
                Paint(Paint.FILTER_BITMAP_FLAG),
            )
            src.recycle()
            val m = Matrix().apply {
                setScale(dst.width() / outW, dst.height() / outH)
                postTranslate(dst.left, dst.top)
            }
            val shader = BitmapShader(bmp, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply { setLocalMatrix(m) }
            canvas.drawRoundRect(dst, 10f, 10f, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply { this.shader = shader })
            return true
        }

        private fun decode(file: File, maxW: Int): Bitmap? = runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= maxW) sample *= 2
            BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
        }.getOrNull()
    }
}
