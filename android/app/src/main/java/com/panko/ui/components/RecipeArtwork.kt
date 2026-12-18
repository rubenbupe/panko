package com.panko.ui.components

import android.graphics.Paint
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.panko.ui.theme.AccentPalette
import com.panko.ui.theme.LocalAccentPalette

/**
 * Default artwork for recipes without a photo, shared by every screen and the widgets (same design as iOS and
 * the web): in light mode the app icon's vertical gradient for the current accent with the letter in the icon's
 * cream; in dark mode the app's neutral dark surface with the letter in the accent. The first letter of the title
 * is drawn in a serif display face, with the icon's sparkles just off its top-right corner.
 */
object RecipeArt {
    /** Light theme: the app icon's background gradient, top → bottom, 6 evenly spaced stops (web `LOGO_STOPS`). */
    private val STOPS: Map<AccentPalette, LongArray> = mapOf(
        AccentPalette.PEACH to longArrayOf(0xFFFFBA8C, 0xFFFFAF84, 0xFFF9A47C, 0xFFF29975, 0xFFEC8D6F, 0xFFE5826A),
        AccentPalette.APRICOT to longArrayOf(0xFFFFD180, 0xFFFDC673, 0xFFF9BA68, 0xFFF4AF5D, 0xFFEFA352, 0xFFEA9748),
        AccentPalette.BUTTER to longArrayOf(0xFFF3E37E, 0xFFF0D76E, 0xFFECCC5E, 0xFFE9C04E, 0xFFE5B53C, 0xFFE1A928),
        AccentPalette.PISTACHIO to longArrayOf(0xFFB5E39A, 0xFFB0D98B, 0xFFACCF7B, 0xFFA8C56B, 0xFFA5BB5B, 0xFFA1B149),
        AccentPalette.MINT to longArrayOf(0xFF97DECC, 0xFF8ED6BF, 0xFF85CDB3, 0xFF7DC4A6, 0xFF75BC99, 0xFF6DB38C),
        AccentPalette.SKY to longArrayOf(0xFFA1CCFA, 0xFF93C4F2, 0xFF85BDE9, 0xFF77B5E0, 0xFF69ADD7, 0xFF59A6CD),
        AccentPalette.LAVENDER to longArrayOf(0xFFCDB4F4, 0xFFC1ACEF, 0xFFB5A3E9, 0xFFA89BE4, 0xFF9C94DE, 0xFF8F8CD8),
        AccentPalette.BLUSH to longArrayOf(0xFFFEADC0, 0xFFF5A3BB, 0xFFEC99B6, 0xFFE28FB2, 0xFFD986AE, 0xFFCF7CAA),
        AccentPalette.CORAL to longArrayOf(0xFFFFA38C, 0xFFF89886, 0xFFF18D80, 0xFFE9827C, 0xFFE27777, 0xFFDA6C73),
    )

    fun lightStops(accent: AccentPalette): List<Color> = STOPS.getValue(accent).map { Color(it) }

    /**
     * Dark theme: the app's own neutral surface, a subtle vertical gradient from the background mixed 12 % towards
     * [onSurface] at the top to 4 % at the bottom (like the dark card surfaces).
     */
    fun darkStops(background: Color, onSurface: Color): List<Color> =
        listOf(lerp(background, onSurface, 0.12f), lerp(background, onSurface, 0.04f))

    /** Letter colour in light mode: the icon's cream. In dark mode it's the accent itself (the accent button fill). */
    val LIGHT_INK = Color(0xFFFDF5EC)

    /** First letter or digit of [title], uppercased; null when there's none (the cutlery icon is drawn instead). */
    fun initial(title: String?): String? {
        val text = title ?: return null
        var i = 0
        while (i < text.length) {
            val cp = text.codePointAt(i)
            if (Character.isLetterOrDigit(cp)) return String(Character.toChars(cp)).uppercase()
            i += Character.charCount(cp)
        }
        return null
    }

    /** Glyph size relative to the tile height (78 sp on a 190 dp card). */
    const val GLYPH_FRACTION = 0.41f

    /** Upward shift of the glyph on cards with a bottom caption, relative to the height (23 dp on 190 dp, as on the web). */
    const val CAPTION_LIFT_FRACTION = 23f / 190f

    /** Sparkles box height relative to the glyph size. */
    const val SPARKLES_FRACTION = 0.28f

    /** Tiles this small (short side) hide the sparkles. */
    val SMALL_TILE = 64.dp

    /** The icon's sparkles (`sparkles.svg`): three strokes inside x 1500–1765, y 615–905 of these coordinates. */
    private const val SPARKLES_PATH =
        "M1604.4 660C1604.9 674.1 1582.5 719 1575.9 734.2C1572.4 742.2 1569.6 754 1563.5 760.2C1561.4 762.3 1558.5 763.4 1555.9 764.7C1543.4 770.9 1531.8 768.1 1523.9 756.4C1521.8 753.2 1519.9 750.2 1519.6 746.2C1517.9 726.5 1532.9 691.6 1538 671.3C1540 663.1 1542.3 648 1547.9 641.8C1567.1 620.7 1603.3 629.5 1604.4 660ZM1617.1 816.3C1600.7 816.5 1590.3 795.5 1596.3 781.5C1600.4 771.9 1608.8 765 1615.7 757.5C1619.6 753.2 1622.9 748.4 1626.7 744C1633.4 736.3 1640.6 729.4 1647.3 721.8C1649.7 719.2 1651.4 716 1653.8 713.5C1659.3 707.3 1670.5 701.6 1679 701.9C1702.7 702.9 1713.9 729.4 1703.8 749.2C1698.9 758.8 1689.3 764.8 1681.3 771.4C1675.9 776 1671.2 781.4 1665.7 785.9C1663.3 787.9 1660.2 788.9 1657.8 790.9C1656 792.5 1654.7 794.7 1652.8 796.3C1644 803.7 1629.1 816.1 1617.1 816.3ZM1724.5 821.4C1728.2 821.6 1731.7 823.5 1735 825C1749.9 832.1 1757.3 849.3 1750.8 864.9C1749.6 867.8 1748.4 871.1 1746.2 873.5C1734.5 886.1 1705.4 888.9 1689 892.5C1683.3 893.8 1667.6 898.2 1662.7 897.8C1645.2 896.4 1635.6 882.5 1639 865.7C1639.6 862.4 1640.6 858.9 1642.9 856.3C1654 844.1 1672.4 840.2 1687.5 834.8C1692.9 832.9 1697.8 830 1703.3 828.2C1709.7 826.1 1717.4 821.1 1724.5 821.4Z"
    private const val SPARKLES_X = 1500f
    private const val SPARKLES_Y = 615f
    private const val SPARKLES_W = 265f
    const val SPARKLES_H = 290f
    const val SPARKLES_ASPECT = SPARKLES_W / SPARKLES_H

    /** Sparkles path with its box's top-left at 0,0, in source units (box [SPARKLES_H] tall). */
    private val sparklesPath: android.graphics.Path by lazy {
        PathParser().parsePathString(SPARKLES_PATH).toPath().asAndroidPath().apply { offset(-SPARKLES_X, -SPARKLES_Y) }
    }

    /**
     * Draws the sparkles in a box [height] tall with its top-left at [x],[y], filled with [color] and a soft shadow
     * (the shadow is only rendered with hardware acceleration on API 28+).
     */
    fun drawSparkles(canvas: android.graphics.Canvas, x: Float, y: Float, height: Float, color: Int, shadow: Int) {
        val s = height / SPARKLES_H
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            setShadowLayer(height * 0.14f / s, 0f, height * 0.04f / s, shadow)
        }
        canvas.save()
        canvas.translate(x, y)
        canvas.scale(s, s)
        canvas.drawPath(sparklesPath, paint)
        canvas.restore()
    }

    /**
     * Where the sparkles go relative to a glyph of size [fontSize] whose ink box spans [glyphRight] horizontally and
     * starts at [capTop]: just off its top-right corner, slightly overlapping. Returns the box's top-left.
     */
    fun sparklesOrigin(glyphRight: Float, capTop: Float, fontSize: Float): Offset {
        val h = fontSize * SPARKLES_FRACTION
        return Offset(glyphRight + fontSize * 0.02f, capTop - h * 0.72f)
    }
}

/**
 * Artwork for a recipe without a photo ([RecipeArt]). [captionLift] raises the glyph so a bottom caption (photo
 * cards) doesn't cover it; tiles of [RecipeArt.SMALL_TILE] or less show just the centered letter.
 */
@Composable
fun RecipeArtwork(title: String?, modifier: Modifier = Modifier, captionLift: Boolean = false) {
    val accent = LocalAccentPalette.current
    val cs = MaterialTheme.colorScheme
    val dark = cs.surface.luminance() < 0.5f
    val stops = remember(accent, dark, cs.background, cs.onSurface) {
        if (dark) RecipeArt.darkStops(cs.background, cs.onSurface) else RecipeArt.lightStops(accent)
    }
    val ink = if (dark) cs.primaryContainer else RecipeArt.LIGHT_INK
    val initial = remember(title) { RecipeArt.initial(title) }
    val measurer = rememberTextMeasurer(cacheSize = 4)
    BoxWithConstraints(
        modifier
            .clearAndSetSemantics {}
            .drawBehind { drawRect(Brush.verticalGradient(stops)) },
        contentAlignment = Alignment.Center,
    ) {
        val h = if (constraints.hasBoundedHeight) maxHeight else maxWidth
        val short = minOf(maxWidth, h)
        val small = short <= RecipeArt.SMALL_TILE
        val glyph: Dp = (if (small) short else h) * RecipeArt.GLYPH_FRACTION
        val lift: Dp = if (captionLift && !small) h * RecipeArt.CAPTION_LIFT_FRACTION else 0.dp
        if (initial == null) {
            Icon(
                Icons.Outlined.Restaurant,
                contentDescription = null,
                tint = ink,
                modifier = Modifier.offset(y = -lift).size(glyph * 0.8f),
            )
            return@BoxWithConstraints
        }
        Canvas(Modifier.matchParentSize()) {
            val fontPx = glyph.toPx()
            val style = TextStyle(
                color = ink,
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.SemiBold,
                fontSize = (fontPx / density / fontScale).sp,
                shadow = Shadow(Color.Black.copy(alpha = if (dark) 0.35f else 0.18f), Offset(0f, fontPx * 0.025f), fontPx * 0.08f),
            )
            val layout = measurer.measure(initial, style)
            val baseline = layout.firstBaseline
            // Cap height of the serif face ≈ 0.7 em: center the ink box (cap top → baseline), not the line box.
            val capHeight = fontPx * 0.7f
            val cx = size.width / 2f
            val cy = size.height / 2f - lift.toPx()
            val left = cx - layout.size.width / 2f
            val top = cy + capHeight / 2f - baseline
            drawText(layout, topLeft = Offset(left, top))
            if (!small) {
                val origin = RecipeArt.sparklesOrigin(left + layout.size.width, top + baseline - capHeight, fontPx)
                val shadow = Color.Black.copy(alpha = if (dark) 0.3f else 0.15f).toArgb()
                drawIntoCanvas {
                    RecipeArt.drawSparkles(it.nativeCanvas, origin.x, origin.y, fontPx * RecipeArt.SPARKLES_FRACTION, ink.toArgb(), shadow)
                }
            }
        }
    }
}
