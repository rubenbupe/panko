package com.panko.ui.theme

import android.os.Build
import com.panko.app.R
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.data.ThemeMode
import com.panko.ui.components.rememberAppContainer
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.pow
import kotlin.math.sin

/**
 * Selectable accent palette (Settings → App color): nine pastels, apricot by default. It's the seed of the M3
 * scheme. Pastels are light: content over an accent fill is a deep shade of the
 * accent ([onAccent]) and the accent used as text is a
 * deeper tone of the same hue (the scheme's `primary` in light mode, see [pankoColorScheme]).
 */
enum class AccentPalette(val key: String, @androidx.annotation.StringRes val labelRes: Int, val light: Color, val dark: Color) {
    PEACH("peach", R.string.accent_color_peach, Color(0xFFFFB08A), Color(0xFFFFB08A)),
    APRICOT("apricot", R.string.accent_color_apricot, Color(0xFFFFC67A), Color(0xFFFFC67A)),
    BUTTER("butter", R.string.accent_color_butter, Color(0xFFF3D774), Color(0xFFF3D774)),
    PISTACHIO("pistachio", R.string.accent_color_pistachio, Color(0xFFB6D98C), Color(0xFFB6D98C)),
    MINT("mint", R.string.accent_color_mint, Color(0xFF93D6BE), Color(0xFF93D6BE)),
    SKY("sky", R.string.accent_color_sky, Color(0xFF94C6F0), Color(0xFF94C6F0)),
    LAVENDER("lavender", R.string.accent_color_lavender, Color(0xFFBFAEEF), Color(0xFFBFAEEF)),
    BLUSH("blush", R.string.accent_color_blush, Color(0xFFF3A5BF), Color(0xFFF3A5BF)),
    CORAL("coral", R.string.accent_color_coral, Color(0xFFF79A8C), Color(0xFFF79A8C));

    companion object {
        val DEFAULT = APRICOT

        /** Accents of earlier versions → their closest pastel. */
        val LEGACY: Map<String, AccentPalette> = mapOf(
            "amber" to APRICOT, "blue" to SKY, "green" to PISTACHIO, "red" to CORAL, "pink" to BLUSH,
            "purple" to LAVENDER, "indigo" to LAVENDER, "teal" to MINT, "brown" to PEACH, "graphite" to SKY,
        )

        fun of(key: String?): AccentPalette = entries.firstOrNull { it.key == key } ?: key?.let { LEGACY[it] } ?: DEFAULT
    }
}

/** OKLCH lightness of content over a light accent fill, and the share of the fill's chroma it keeps (as iOS and web). */
private const val ON_ACCENT_LIGHTNESS = 0.32
private const val ON_ACCENT_CHROMA = 0.85

/** The fill's hue at a low OKLCH lightness: text on a pastel reads as a darker tone of it, not as black. */
fun accentDeepShade(color: Color): Color {
    fun lin(c: Float): Double = c.toDouble().coerceIn(0.0, 1.0).let { if (it <= 0.04045) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
    fun gamma(c: Double): Float = c.coerceIn(0.0, 1.0).let { if (it <= 0.0031308) 12.92 * it else 1.055 * it.pow(1 / 2.4) - 0.055 }.toFloat()
    val (r, g, b) = Triple(lin(color.red), lin(color.green), lin(color.blue))
    val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    val oa = (1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s) * ON_ACCENT_CHROMA
    val ob = (0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s) * ON_ACCENT_CHROMA
    val lightness = ON_ACCENT_LIGHTNESS
    val l2 = (lightness + 0.3963377774 * oa + 0.2158037573 * ob).pow(3)
    val m2 = (lightness - 0.1055613458 * oa - 0.0638541728 * ob).pow(3)
    val s2 = (lightness - 0.0894841775 * oa - 1.2914855480 * ob).pow(3)
    return Color(
        gamma(4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2),
        gamma(-1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2),
        gamma(-0.0041960863 * l2 - 0.7034186147 * m2 + 1.7076147010 * s2),
    )
}

/**
 * The accent as text/icon colour on a light background: a livelier, deeper tone of the same hue that reaches 3:1 on
 * white (icons, links, bold labels). Plain darkening (or M3's tone 40/45) turns warm pastels brown, so yellows and
 * oranges lean towards orange at full saturation and violets stay soft. Same rule as iOS (`AccentContrast.deepInk`)
 * and the web (`panko-accents.mjs`).
 */
fun accentInk(color: Color): Color {
    val hsv = FloatArray(3)
    android.graphics.Color.RGBToHSV((color.red * 255).toInt(), (color.green * 255).toInt(), (color.blue * 255).toInt(), hsv)
    val h = hsv[0] / 360f
    if (hsv[1] < 0.08f) return color
    var hue = h
    val saturation = when {
        h > 0.08f && h < 0.2f -> { hue = 0.08f + (h - 0.08f) * 0.55f; 1f }
        h > 0.6f && h < 0.85f -> 0.6f
        else -> maxOf(hsv[1], 0.75f)
    }
    var value = hsv[2]
    fun make() = Color(android.graphics.Color.HSVToColor(floatArrayOf(hue * 360f, saturation, value)))
    var ink = make()
    while ((1.05f / (ink.luminance() + 0.05f)) < 3f && value > 0.05f) {
        value -= 0.01f
        ink = make()
    }
    return ink
}

/** Content colour over a solid [fill]: a deep shade of its own hue on light colours (pastels), white on dark ones. */
fun onAccent(fill: Color): Color = if (fill.luminance() > 0.4f) accentDeepShade(fill) else Color.White

// ---------- M3 tonal palettes (no dependencies) ----------
//
// M3 defines each role as a "tone" (perceptual lightness L*, 0–100) of a palette with the seed's hue/chroma.
// We approximate HCT with CIELAB/LCh: L* is exactly HCT's tone; chroma is reduced until it fits in sRGB.

private fun srgbToLinear(c: Double) = if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
private fun linearToSrgb(c: Double) = if (c <= 0.0031308) 12.92 * c else 1.055 * c.pow(1 / 2.4) - 0.055
private const val XN = 0.95047
private const val ZN = 1.08883
private fun fLab(t: Double) = if (t > 216.0 / 24389.0) cbrt(t) else (24389.0 / 27.0 * t + 16) / 116
private fun fLabInv(t: Double) = if (t * t * t > 216.0 / 24389.0) t * t * t else (116 * t - 16) / (24389.0 / 27.0)

/** Color → (L*, C, h in radians). */
private fun lch(color: Color): Triple<Double, Double, Double> {
    val r = srgbToLinear(color.red.toDouble())
    val g = srgbToLinear(color.green.toDouble())
    val b = srgbToLinear(color.blue.toDouble())
    val x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / XN
    val y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    val z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / ZN
    val l = 116 * fLab(y) - 16
    val aa = 500 * (fLab(x) - fLab(y))
    val bb = 200 * (fLab(y) - fLab(z))
    return Triple(l, hypot(aa, bb), atan2(bb, aa))
}

/** (L*, C, h) → sRGB, or null if out of gamut. */
private fun fromLch(l: Double, c: Double, h: Double): Color? {
    val aa = c * cos(h)
    val bb = c * sin(h)
    val fy = (l + 16) / 116
    val x = XN * fLabInv(fy + aa / 500)
    val y = fLabInv(fy)
    val z = ZN * fLabInv(fy - bb / 200)
    val r = linearToSrgb(3.2406 * x - 1.5372 * y - 0.4986 * z)
    val g = linearToSrgb(-0.9689 * x + 1.8758 * y + 0.0415 * z)
    val b = linearToSrgb(0.0557 * x - 0.2040 * y + 1.0570 * z)
    val eps = 1e-4
    if (r < -eps || r > 1 + eps || g < -eps || g > 1 + eps || b < -eps || b > 1 + eps) return null
    return Color(r.coerceIn(0.0, 1.0).toFloat(), g.coerceIn(0.0, 1.0).toFloat(), b.coerceIn(0.0, 1.0).toFloat())
}

/** Tonal palette: same hue/chroma, variable lightness; chroma drops as needed to fit in sRGB. */
@Immutable
class TonalPalette(private val chroma: Double, private val hue: Double) {
    fun tone(t: Int): Color {
        var c = chroma
        while (c > 0.5) {
            fromLch(t.toDouble(), c, hue)?.let { return it }
            c *= 0.94
        }
        return fromLch(t.toDouble(), 0.0, hue) ?: Color.Gray
    }

    companion object {
        fun from(seed: Color, chroma: (Double) -> Double, hueShift: Double = 0.0): TonalPalette {
            val (_, c, h) = lch(seed)
            return TonalPalette(chroma(c), h + hueShift)
        }
    }
}

/**
 * M3 scheme generated from the chosen accent (equivalent to Material Theme Builder's "seed color", Tonal Spot
 * variant) for the neutrals: near-grey, with a faint hint of the accent. Secondary and tertiary take the accent
 * roles too: M3's muted tonal ones read brown/olive for warm pastels (navigation indicators, chips).
 */
fun pankoColorScheme(accent: AccentPalette, dark: Boolean): ColorScheme {
    val seed = accent.light
    val n = TonalPalette.from(seed, { minOf(it / 12, 3.0) })
    val nv = TonalPalette.from(seed, { minOf(it / 6, 4.0) })
    // Accent roles (as on iOS): `primary` is what M3 draws text, icons, links and indicators with, so in light mode
    // it's [accentInk] (a livelier, deeper tone of the accent's hue; pastels don't read on white) and in dark mode
    // the pastel itself. Solid accent fills (filled buttons, step numbers, selection marks, FAB) use
    // `primaryContainer`: always the pastel, with dark ink on it.
    val pastel = if (dark) accent.dark else accent.light
    val primary = if (dark) pastel else accentInk(pastel)
    val onPrimary = onAccent(primary)
    val primaryContainer = pastel
    val onPrimaryContainer = onAccent(pastel)
    return if (!dark) lightColorScheme(
        primary = primary, onPrimary = onPrimary, primaryContainer = primaryContainer, onPrimaryContainer = onPrimaryContainer,
        inversePrimary = pastel,
        secondary = primary, onSecondary = onPrimary, secondaryContainer = primaryContainer, onSecondaryContainer = onPrimaryContainer,
        tertiary = primary, onTertiary = onPrimary, tertiaryContainer = primaryContainer, onTertiaryContainer = onPrimaryContainer,
        background = n.tone(98), onBackground = n.tone(10),
        surface = n.tone(98), onSurface = n.tone(10),
        surfaceVariant = nv.tone(90), onSurfaceVariant = nv.tone(30),
        surfaceTint = primary,
        inverseSurface = n.tone(20), inverseOnSurface = n.tone(95),
        error = Color(0xFFBA1A1A), onError = Color.White, errorContainer = Color(0xFFFFDAD6), onErrorContainer = Color(0xFF93000A),
        outline = nv.tone(50), outlineVariant = nv.tone(80), scrim = Color.Black,
        surfaceBright = n.tone(98), surfaceDim = n.tone(87),
        surfaceContainerLowest = n.tone(100), surfaceContainerLow = n.tone(96), surfaceContainer = n.tone(94),
        surfaceContainerHigh = n.tone(92), surfaceContainerHighest = n.tone(90),
    ) else darkColorScheme(
        primary = primary, onPrimary = onPrimary, primaryContainer = primaryContainer, onPrimaryContainer = onPrimaryContainer,
        inversePrimary = accentInk(pastel),
        secondary = primary, onSecondary = onPrimary, secondaryContainer = primaryContainer, onSecondaryContainer = onPrimaryContainer,
        tertiary = primary, onTertiary = onPrimary, tertiaryContainer = primaryContainer, onTertiaryContainer = onPrimaryContainer,
        background = n.tone(6), onBackground = n.tone(90),
        surface = n.tone(6), onSurface = n.tone(90),
        surfaceVariant = nv.tone(30), onSurfaceVariant = nv.tone(80),
        surfaceTint = primary,
        inverseSurface = n.tone(90), inverseOnSurface = n.tone(20),
        error = Color(0xFFFFB4AB), onError = Color(0xFF690005), errorContainer = Color(0xFF93000A), onErrorContainer = Color(0xFFFFDAD6),
        outline = nv.tone(60), outlineVariant = nv.tone(30), scrim = Color.Black,
        surfaceBright = n.tone(24), surfaceDim = n.tone(6),
        surfaceContainerLowest = n.tone(4), surfaceContainerLow = n.tone(10), surfaceContainer = n.tone(12),
        surfaceContainerHigh = n.tone(17), surfaceContainerHighest = n.tone(22),
    )
}

/** Par contenedor + contenido (rol tonal M3). */
@Immutable
data class Tint(val container: Color, val content: Color)

/**
 * Container/content pairs for actions: filled primary for primary actions, neutral for the rest (never a pale
 * tint with content in the same hue). They used to be fixed iOS-style colors; now they're M3 scheme roles
 * (they follow the accent and the system dynamic color).
 */
object PankoTints {
    @Composable @ReadOnlyComposable fun start(): Tint = MaterialTheme.colorScheme.let { Tint(it.primaryContainer, it.onPrimaryContainer) }
    @Composable @ReadOnlyComposable fun groceries(): Tint = MaterialTheme.colorScheme.let { Tint(it.surfaceContainerHigh, it.onSurface) }
    @Composable @ReadOnlyComposable fun share(): Tint = MaterialTheme.colorScheme.let { Tint(it.surfaceContainerHigh, it.onSurface) }
    @Composable @ReadOnlyComposable fun web(): Tint = MaterialTheme.colorScheme.let { Tint(it.surfaceContainerHigh, it.onSurface) }
    @Composable @ReadOnlyComposable fun neutral(): Tint = MaterialTheme.colorScheme.let { Tint(it.surfaceContainerHigh, it.onSurface) }
    /** Solid accent fill (the pastel) with its content (dark ink). Text in the accent colour uses `primary`. */
    @Composable @ReadOnlyComposable fun accent(): Tint = MaterialTheme.colorScheme.let { Tint(it.primaryContainer, it.onPrimaryContainer) }

    /** Durations (tertiary) and temperatures (error) highlighted in steps. */
    @Composable @ReadOnlyComposable fun duration(): Color = MaterialTheme.colorScheme.tertiary
    @Composable @ReadOnlyComposable fun temperature(): Color = MaterialTheme.colorScheme.error

    @Composable @ReadOnlyComposable
    fun isDark(): Boolean = MaterialTheme.colorScheme.background.luminance() < 0.5f
}

/** Tag colors (SPEC palette key). */
object TagColors {
    val keys = listOf("red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray")

    fun base(key: String): Color = when (key) {
        "red" -> Color(0xFFFF3B30)
        "orange" -> Color(0xFFFF9500)
        "yellow" -> Color(0xFFFFCC00)
        "green" -> Color(0xFF34C759)
        "teal" -> Color(0xFF30B0C7)
        "indigo" -> Color(0xFF5856D6)
        "purple" -> Color(0xFFAF52DE)
        "pink" -> Color(0xFFFF2D55)
        "gray" -> Color(0xFF8E8E93)
        else -> Color(0xFF009BF4)
    }

    fun label(key: String): String = com.panko.i18n.AppLocale.str(
        when (key) {
            "red" -> R.string.accent_color_red
            "orange" -> R.string.accent_color_orange
            "yellow" -> R.string.accent_color_yellow
            "green" -> R.string.accent_color_green
            "teal" -> R.string.accent_color_teal
            "indigo" -> R.string.accent_color_indigo
            "purple" -> R.string.accent_color_purple
            "pink" -> R.string.accent_color_pink
            "gray" -> R.string.accent_color_gray
            else -> R.string.accent_color_blue
        },
    )

    private val palettes = HashMap<String, TonalPalette>()

    /** M3 tonal container/content of the tag color (tone 90/30 in light, 30/90 in dark). */
    fun tint(key: String, dark: Boolean): Tint {
        val p = palettes.getOrPut(key) { TonalPalette.from(base(key), { minOf(it, 48.0) }) }
        return if (dark) Tint(p.tone(30), p.tone(90)) else Tint(p.tone(90), p.tone(30))
    }
}

/** Default M3 type scale (Roboto / system font). */
private val PankoTypography = Typography()

/** Default M3 shape scale (includes Expressive's "Increased" shapes). */
val PankoShapes = Shapes()

/** Style of the "STEP 1" labels (accent, small). */
val StepLabelStyle: TextStyle
    @Composable get() = MaterialTheme.typography.labelLarge.copy(color = MaterialTheme.colorScheme.primary)

/** Accent chosen in Settings → App color (for artwork that uses the app icon's palette regardless of dynamic color). */
val LocalAccentPalette = androidx.compose.runtime.staticCompositionLocalOf { AccentPalette.DEFAULT }

/** What the theme needs from the appearance preferences. */
@Immutable
data class Appearance(val accent: AccentPalette, val mode: ThemeMode, val dynamicColor: Boolean)

@Composable
fun rememberAppearance(): Appearance {
    val prefs = rememberAppContainer().preferences
    val accent by prefs.accent.collectAsStateWithLifecycle()
    val mode by prefs.themeMode.flow.collectAsStateWithLifecycle()
    val dynamic by prefs.dynamicColor.flow.collectAsStateWithLifecycle()
    return Appearance(AccentPalette.of(accent), mode, dynamic)
}

/** Dark according to Settings → Appearance (System / Light / Dark)? */
@Composable
fun isAppInDarkTheme(appearance: Appearance = rememberAppearance()): Boolean = when (appearance.mode) {
    ThemeMode.SYSTEM -> isSystemInDarkTheme()
    ThemeMode.LIGHT -> false
    ThemeMode.DARK -> true
}

/** Dynamic color (Material You) available: Android 12+. */
val dynamicColorAvailable: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

/**
 * Panko theme (M3 Expressive). Follows Settings → Appearance: mode (System/Light/Dark) and "System colors"
 * (dynamic color, Android 12+); without dynamic color, the scheme is generated from the chosen accent.
 * [forceDark] forces dark (cook mode with "Dark background").
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun PankoTheme(
    forceDark: Boolean = false,
    content: @Composable () -> Unit,
) {
    val appearance = rememberAppearance()
    val dark = forceDark || isAppInDarkTheme(appearance)
    val context = LocalContext.current
    val useDynamic = appearance.dynamicColor && dynamicColorAvailable
    val scheme = remember(appearance.accent, dark, useDynamic) {
        when {
            useDynamic && dark -> dynamicDarkColorScheme(context)
            useDynamic -> dynamicLightColorScheme(context)
            else -> pankoColorScheme(appearance.accent, dark)
        }
    }
    MaterialExpressiveTheme(
        colorScheme = scheme,
        motionScheme = MotionScheme.expressive(),
        shapes = PankoShapes,
        typography = PankoTypography,
    ) {
        androidx.compose.runtime.CompositionLocalProvider(LocalAccentPalette provides appearance.accent, content = content)
    }
}
