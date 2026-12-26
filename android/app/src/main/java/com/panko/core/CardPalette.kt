package com.panko.core

import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Recipe card colours derived from a cutout's tint (docs/ARCHITECTURE.md §4.7; web `state/cardPalette.ts`, Swift
 * `CardPalette`, the same maths). Works in OKLCH so lightness is perceptual: every colour keeps the dish's hue and gets a
 * fixed lightness and a clamped chroma, then the ink colours are darkened until they read on their background (WCAG
 * contrast ≥ 4.5).
 */
data class CardPalette(
    /** Light background (tablecloth's top, plain pastel cards). */
    val light: String,
    /** Dark text on the light background; dark mode's gradient start. */
    val ink: String,
    /** The tablecloth's checks and stripes. */
    val checks: String,
    /** A saturated colour (sticker cards). */
    val vivid: String,
    /** A deep background (close-up cards, dark mode). */
    val deep: String,
) {
    data class Oklch(val l: Double, val c: Double, val h: Double)

    companion object {
        /** The light end of a light gradient and the dark end of a dark one. */
        const val CREAM = "#fffcf4"
        const val NIGHT = "#211f20"
        /** When a cutout has no stored tint. */
        const val FALLBACK_TINT = "#b08060"

        /** The customiser's fixed background colours (id, hex). */
        val FIXED_COLORS = listOf(
            "cream" to "#f6ecda", "sand" to "#e9d3b0", "sage" to "#d5e3c4", "blush" to "#f6d6d2", "sky" to "#d3e4f2", "charcoal" to "#3a3637",
        )
        /** The sticker outline's colours. */
        val OUTLINE_COLORS = listOf("white" to "#ffffff", "cream" to "#fff6e6", "charcoal" to "#3a3637")

        private val HEX6 = Regex("^#?[0-9a-fA-F]{6}$")

        private fun rgb(hex: String): DoubleArray {
            val s = hex.trim()
            val n = if (HEX6.matches(s)) s.removePrefix("#").toInt(16) else 0x808080
            return doubleArrayOf(((n shr 16) and 255).toDouble(), ((n shr 8) and 255).toDouble(), (n and 255).toDouble())
        }

        private fun toLinear(v: Double): Double {
            val s = v / 255
            return if (s <= 0.04045) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4)
        }

        private fun fromLinear(v: Double): Int {
            val s = if (v <= 0.0031308) v * 12.92 else 1.055 * v.pow(1 / 2.4) - 0.055
            return (s.coerceIn(0.0, 1.0) * 255).roundHalfUp()
        }

        /** JavaScript's Math.round (halves up), as the web. */
        private fun Double.roundHalfUp(): Int = kotlin.math.floor(this + 0.5).toInt()

        fun oklch(hex: String): Oklch {
            val (r8, g8, b8) = rgb(hex)
            val r = toLinear(r8)
            val g = toLinear(g8)
            val b = toLinear(b8)
            val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
            val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
            val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
            val L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
            val A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
            val B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
            val h = (atan2(B, A) * 180 / PI + 360) % 360
            return Oklch(L, sqrt(A * A + B * B), h)
        }

        private fun inGamut(o: Oklch): DoubleArray? {
            val a = o.c * cos(o.h * PI / 180)
            val b = o.c * sin(o.h * PI / 180)
            val l = (o.l + 0.3963377774 * a + 0.2158037573 * b).pow(3)
            val m = (o.l - 0.1055613458 * a - 0.0638541728 * b).pow(3)
            val s = (o.l - 0.0894841775 * a - 1.291485548 * b).pow(3)
            val rgb = doubleArrayOf(
                4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
            )
            return if (rgb.all { it >= -0.0005 && it <= 1.0005 }) rgb else null
        }

        private fun hexString(v: IntArray): String = "#" + v.joinToString("") { it.toString(16).padStart(2, '0') }

        /** OKLCH → hex, lowering the chroma until the colour fits in sRGB. */
        fun hex(color: Oklch): String {
            var c = color.c
            var rgb = inGamut(color)
            while (rgb == null && c > 0) {
                c = max(0.0, c - 0.005)
                rgb = inGamut(Oklch(color.l, c, color.h))
            }
            val out = rgb ?: doubleArrayOf(0.0, 0.0, 0.0)
            return hexString(IntArray(3) { fromLinear(out[it]) })
        }

        private fun luminance(hex: String): Double {
            val (r, g, b) = rgb(hex)
            return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
        }

        /** WCAG contrast ratio of two colours (1…21). */
        fun contrast(a: String, b: String): Double {
            val x = luminance(a)
            val y = luminance(b)
            return (max(x, y) + 0.05) / (min(x, y) + 0.05)
        }

        /** [share] of a and the rest of b, in sRGB. */
        fun mix(a: String, b: String, share: Double): String {
            val p = rgb(a)
            val q = rgb(b)
            return hexString(IntArray(3) { (p[it] * share + q[it] * (1 - share)).roundHalfUp() })
        }

        /** The colour, darkened (lower OKLCH lightness) until it reads on every background with at least [ratio]. */
        fun readable(color: String, on: List<String>, ratio: Double = 4.5): String {
            val o = oklch(color)
            var out = color
            var l = o.l
            while (l > 0.05 && on.any { contrast(out, it) < ratio }) {
                out = hex(Oklch(l, o.c, o.h))
                l -= 0.02
            }
            return out
        }

        /** White or the ink, whichever reads better on the background. */
        fun text(on: String, ink: String): String = if (contrast("#ffffff", on) >= contrast(ink, on)) "#ffffff" else ink

        /** The card colours for a tint; [palette] sets the light background's character. */
        fun of(tint: String?, palette: CardDesign.Palette = CardDesign.Palette.PASTEL): CardPalette {
            val valid = tint != null && HEX6.matches(tint)
            val o = oklch(if (valid) tint!! else FALLBACK_TINT)
            // a near-grey dish keeps a faint warm hue instead of a random one
            val h = if (o.c < 0.02) 70.0 else o.h
            val c = if (o.c < 0.02) 0.02 else o.c
            fun clamp(v: Double, lo: Double, hi: Double) = min(hi, max(lo, v))
            val light = when (palette) {
                CardDesign.Palette.VIVID -> hex(Oklch(0.86, clamp(c * 1.2, 0.08, 0.14), h))
                CardDesign.Palette.NATURAL -> hex(Oklch(0.88, clamp(c * 0.8, 0.03, 0.09), h))
                CardDesign.Palette.NEUTRAL -> hex(Oklch(0.95, 0.008, h))
                CardDesign.Palette.PASTEL -> hex(Oklch(0.93, clamp(c * 0.9, 0.045, 0.085), h))
            }
            return CardPalette(
                light = light,
                ink = readable(hex(Oklch(0.38, clamp(c * 1.4, 0.07, 0.14), h)), listOf(light, CREAM)),
                checks = hex(Oklch(0.66, clamp(c * 1.8, 0.1, 0.16), h)),
                vivid = hex(Oklch(0.64, clamp(c * 1.6, 0.12, 0.2), h)),
                // dark cards: a deep tone that still reads as the dish's colour (like the dark tinted buttons), not a brown
                deep = hex(Oklch(0.33, clamp(c * 1.5, 0.07, 0.13), h)),
            )
        }

        /**
         * A card without a cutout has no dish colour: a stable hue from its title instead (the same on every platform:
         * Σ UTF-16 code unit × position, mod 360).
         */
        fun titleTint(title: String): String {
            var sum = 0L
            for (i in title.indices) sum += title[i].code.toLong() * (i + 1)
            return hex(Oklch(0.6, 0.08, (sum % 360).toDouble()))
        }

        /** [share] of a and the rest of b, mixed in OKLab (CSS `color-mix(in oklab, …)`). */
        fun mixOklab(a: String, b: String, share: Double): String {
            fun lab(hex: String): DoubleArray {
                val o = oklch(hex)
                return doubleArrayOf(o.l, o.c * cos(o.h * PI / 180), o.c * sin(o.h * PI / 180))
            }
            val p = lab(a)
            val q = lab(b)
            val l = p[0] * share + q[0] * (1 - share)
            val x = p[1] * share + q[1] * (1 - share)
            val y = p[2] * share + q[2] * (1 - share)
            val h = (atan2(y, x) * 180 / PI + 360) % 360
            return hex(Oklch(l, sqrt(x * x + y * y), h))
        }
    }
}

/** A designed card's colours for a design, a tint and a scheme (web `designColors`). */
data class CardColors(
    /** Background: one colour, or a vertical gradient from [top] to [bottom] ending at [gradientEnd] (share of the height). */
    val top: String,
    val bottom: String,
    val gradientEnd: Double?,
    val checks: String,
    val title: String,
    val meta: String,
    /** Text gets a soft shadow. */
    val shadowText: Boolean,
    /** Under everything while the aura loads. */
    val base: String,
    val patternOpacity: Double,
    /** A key card's own colour (its face: the light base, or the dark top) and its deep tone. */
    val key: String,
    val keyInk: String,
    /**
     * A key card's relief (§4.7 "Key style"): the 1 px rim outside, the 2 px foot band inside the bottom edge, and the
     * band that flips to the top when pressed. Light: gentler shares of the ink than the accent button's (on a pastel
     * the button's own read muddy); dark mixes the key with black instead.
     */
    val keyRim: String,
    val keyFoot: String,
    val keyBand: String,
) {
    companion object {
        fun of(design: CardDesign, tint: String?, dark: Boolean): CardColors {
            val p = CardPalette.of(tint, design.palette)
            val fixed = if (design.colorSource == CardDesign.ColorSource.FIXED) design.fixedColor else null
            val gradient = design.background == CardDesign.Background.GRADIENT
            val checks = fixed?.let { CardPalette.hex(CardPalette.oklch(it).copy(l = 0.62)) } ?: p.checks
            val lightBase = fixed ?: (if (design.palette == CardDesign.Palette.VIVID) p.vivid else p.light)
            val top: String
            val bottom: String
            val end: Double?
            val key: String
            if (dark) {
                top = fixed?.let { CardPalette.mix(it, CardPalette.NIGHT, 0.4) } ?: (if (gradient) p.ink else p.deep)
                bottom = if (gradient) CardPalette.NIGHT else top
                end = if (gradient) 0.79 else null
                key = top
            } else {
                top = lightBase
                bottom = if (gradient) CardPalette.CREAM else lightBase
                end = if (gradient) 0.78 else null
                key = lightBase
            }
            val keyInk = fixed?.let { CardPalette.hex(CardPalette.oklch(it).copy(l = 0.36)) } ?: p.ink
            val ink = if (fixed != null) CardPalette.readable(CardPalette.hex(CardPalette.oklch(fixed).copy(l = 0.36)), listOf(bottom))
            else CardPalette.readable(p.ink, listOf(bottom))
            val title: String
            val meta: String
            when {
                design.background == CardDesign.Background.AURA || design.textColor == CardDesign.TextColor.LIGHT -> {
                    title = "#ffffff"; meta = "#ffffff"
                }
                design.textColor == CardDesign.TextColor.DARK -> {
                    title = CardPalette.readable(p.ink, listOf(bottom)); meta = title
                }
                dark -> {
                    title = fixed?.let { CardPalette.mix(it, "#ffffff", 0.35) } ?: p.light
                    meta = "#ffffff"
                }
                else -> {
                    title = CardPalette.text(bottom, ink); meta = title
                }
            }
            val shadowText = design.background == CardDesign.Background.AURA ||
                (dark && design.textColor != CardDesign.TextColor.DARK) || title == "#ffffff"
            return CardColors(
                top = top, bottom = bottom, gradientEnd = end, checks = checks, title = title, meta = meta,
                shadowText = shadowText,
                base = if (dark) CardPalette.NIGHT else CardPalette.mix(p.ink, "#000000", 0.4),
                patternOpacity = min(1.0, design.patternOpacity * (if (dark) 1.6 else 1.0)),
                key = key,
                keyInk = keyInk,
                keyRim = if (dark) CardPalette.mixOklab(key, "#000000", 0.72) else CardPalette.mixOklab(keyInk, key, 0.28),
                keyFoot = if (dark) CardPalette.mixOklab(key, "#000000", 0.7) else CardPalette.mixOklab(keyInk, key, 0.2),
                keyBand = if (dark) CardPalette.mixOklab(key, "#000000", 0.7) else CardPalette.mixOklab(keyInk, key, 0.18),
            )
        }
    }
}
