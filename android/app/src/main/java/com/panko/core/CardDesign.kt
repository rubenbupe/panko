package com.panko.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The recipe card customiser (docs/ARCHITECTURE.md §4.7, the same on every platform; web `state/cardDesign.ts`, Swift
 * `PankoKit/CardDesign.swift`): every card style is one configuration of one card, the presets are named
 * configurations, and changing any control turns the design into "custom". Synced with the account by default
 * (`User.cardDesign`, wired by `com.panko.data.CardDesignStore`), with a local copy in
 * `AppPreferences["panko-card-design"]`. It never changes Card photos: with Card photos on Photo the library shows
 * photo cards whatever the design; with Cut-out dish every card has the design (a recipe without a ready cutout shows
 * its photo, or the placeholder art, as a rounded square where the dish would sit).
 */
data class CardDesign(
    /** Which card: the photo filling it, the "aura" card (§4.6), or a designed cutout card. */
    val kind: Kind = Kind.DESIGNED,
    val framing: Framing = Framing.CENTRED,
    /** The plate's width (centred, side) or its square's side (close-up), % of the card's width. */
    val size: Double = 92.0,
    /** Extra offset of the plate, % of the card's width. */
    val offsetX: Double = 0.0,
    val offsetY: Double = 0.0,
    /** Degrees. */
    val rotation: Double = 0.0,
    /** The dish may leave the card through its top edge (the lists leave that room above each card). */
    val popOut: Boolean = true,
    /** How far the dish may rise above the card when it pops out, % of the card's width. */
    val overflow: Double = 10.0,
    val background: Background = Background.SOLID,
    val colorSource: ColorSource = ColorSource.AUTO,
    val palette: Palette = Palette.PASTEL,
    val fixedColor: String = "#f3e6d3",
    val pattern: Pattern = Pattern.NONE,
    /** Stripe period, % of the card's width. */
    val patternScale: Double = 14.0,
    /** 0…1. */
    val patternOpacity: Double = 0.2,
    /** Where the pattern has faded out, % of the card's height (100 = no fade). */
    val patternFade: Double = 76.0,
    val scheme: Scheme = Scheme.SYSTEM,
    val outline: Boolean = false,
    /** % of the card's width. */
    val outlineWidth: Double = 2.0,
    val outlineColor: String = "#ffffff",
    val shadow: Shadow = Shadow.SOFT,
    /** 0…1. */
    val shadowStrength: Double = 0.6,
    val align: Align = Align.START,
    /** 0.85…1.3. */
    val textScale: Double = 1.0,
    val textColor: TextColor = TextColor.AUTO,
    val showServings: Boolean = true,
    val showTime: Boolean = true,
    val showCooked: Boolean = true,
    /** Width / height. */
    val aspect: Double = 1.0,
    val corners: Corners = Corners.LARGE,
    val border: Boolean = false,
    /** A flat card, or a key: the app's raised button, card-sized, in the card's own colour. */
    val cardStyle: CardStyle = CardStyle.FLAT,
) {
    /** The enums' wire values are their lowercase names, as in the web (`stickerTablecloth`-style ids only for presets). */
    interface Wire { val wire: String }

    enum class Kind(override val wire: String) : Wire { PHOTO("photo"), AURA("aura"), DESIGNED("designed") }
    enum class Framing(override val wire: String) : Wire { CENTRED("centred"), CLOSEUP("closeup"), SIDE("side") }
    enum class Background(override val wire: String) : Wire { SOLID("solid"), GRADIENT("gradient"), AURA("aura") }
    enum class ColorSource(override val wire: String) : Wire { AUTO("auto"), FIXED("fixed") }
    enum class Palette(override val wire: String) : Wire { PASTEL("pastel"), NATURAL("natural"), VIVID("vivid"), NEUTRAL("neutral") }
    enum class Pattern(override val wire: String) : Wire { NONE("none"), TABLECLOTH("tablecloth"), STRIPES("stripes"), DOTS("dots"), GRID("grid") }
    enum class Scheme(override val wire: String) : Wire { SYSTEM("system"), LIGHT("light"), DARK("dark") }
    enum class Shadow(override val wire: String) : Wire { NONE("none"), SOFT("soft"), HARD("hard") }
    enum class Align(override val wire: String) : Wire { START("start"), CENTER("center") }
    enum class TextColor(override val wire: String) : Wire { AUTO("auto"), LIGHT("light"), DARK("dark") }
    enum class Corners(override val wire: String) : Wire { NONE("none"), SMALL("small"), MEDIUM("medium"), LARGE("large") }
    enum class CardStyle(override val wire: String) : Wire { FLAT("flat"), KEY("key") }

    /** The room a list leaves above each card for a dish that rises above it, a share of the card's width. */
    val overflowShare: Double
        get() = when (kind) {
            Kind.PHOTO -> 0.0
            Kind.AURA -> 0.14
            Kind.DESIGNED -> (if (popOut) overflow + max(0.0, offsetY) else max(0.0, offsetY - PLATE_INSET)) / 100
        }

    /** Where the dish may start: up to `overflow` above the card when it pops out, else the inset. */
    val plateTop: Double get() = if (popOut) -overflow else PLATE_INSET

    /** Sticker outline: its width as a share of the plate's width. */
    val outlineShare: Double get() = if (outline) outlineWidth / max(size, 1.0) else 0.0

    /** Drop shadow in % of the card's width: offset, blur (CSS blur radius) and black opacity; null without one. */
    data class PlateShadow(val x: Double, val y: Double, val blur: Double, val opacity: Double)

    val plateShadow: PlateShadow?
        get() = when (shadow) {
            Shadow.NONE -> null
            Shadow.SOFT -> PlateShadow(0.0, 2.6, 3.2, 0.1 + 0.35 * shadowStrength)
            Shadow.HARD -> PlateShadow(1.4, 1.8, 0.0, 0.15 + 0.35 * shadowStrength)
        }

    /**
     * The plate's frame in the card: centre and size of the (unrotated) plate, in % of the card's width, y from the
     * card's top (negative = above the card). Rotation is [rotation] degrees about the centre.
     */
    data class PlateFrame(val centerX: Double, val centerY: Double, val width: Double, val height: Double)

    /**
     * The plate for an image of [imageAspect] (width / height). [caption] is the caption's height (% of the card's
     * width): as laid out for the centred framing, as if the title took two lines for close-up and side (so every card
     * in a row gets the same plate).
     */
    fun plateFrame(imageAspect: Double, caption: Double): PlateFrame {
        val a = if (imageAspect > 0 && imageAspect.isFinite()) imageAspect else 1.0
        val inset = PLATE_INSET
        val h0 = 100 / aspect
        val top = plateTop
        if (framing == Framing.CENTRED) {
            // Every dish gets about the same visual weight whatever its shape: a square one fills the room's height, a
            // wider one is scaled down by √aspect and never wider than the size; all centred on the room's middle.
            val bottom = h0 - caption - 1.5
            val room = max(0.0, bottom - top)
            val fill = (if (a > 1) 1 / sqrt(a) else 1.0) * min(1.0, size / 97)
            val boxH = room * fill
            val maxW = min(size, 100 - inset)
            var w = boxH * a
            var h = boxH
            if (w > maxW) { w = maxW; h = maxW / a }
            return PlateFrame(50 + offsetX, (top + bottom) / 2 - offsetY, w, h)
        }
        // Close-up: a big dish against the card's right inset, resting on the caption; side: a smaller one, centred in
        // the room. Its rotated box always fits between the insets and between `top` and the caption.
        val room = h0 - caption - 1.5
        val maxW = if (framing == Framing.CLOSEUP) 100 - 2 * inset else 62.0
        val turn = abs(rotation) * PI / 180
        fun spreadW(w0: Double) = w0 * cos(turn) + (w0 / a) * sin(turn)
        fun spreadH(w0: Double) = w0 * sin(turn) + (w0 / a) * cos(turn)
        var w = min(size, maxW)
        w = minOf(w, w * maxW / spreadW(w), w * (room - top) / spreadH(w))
        w = max(0.0, w)
        val h = w / a
        val boxW = spreadW(w)
        val boxH = spreadH(w)
        val cx = 100 - inset - boxW / 2
        val cy = if (framing == Framing.CLOSEUP) room - boxH / 2
        else max(top + boxH / 2, min((top + room) / 2, room - boxH / 2))
        return PlateFrame(cx + offsetX, cy - offsetY, w, h)
    }

    fun json(): JsonObject = buildJsonObject {
        put("kind", kind.wire); put("framing", framing.wire); put("size", size)
        put("offsetX", offsetX); put("offsetY", offsetY); put("rotation", rotation); put("popOut", popOut)
        put("overflow", overflow); put("background", background.wire)
        put("colorSource", colorSource.wire); put("palette", palette.wire)
        put("fixedColor", fixedColor); put("pattern", pattern.wire); put("patternScale", patternScale)
        put("patternOpacity", patternOpacity); put("patternFade", patternFade); put("scheme", scheme.wire)
        put("outline", outline); put("outlineWidth", outlineWidth); put("outlineColor", outlineColor)
        put("shadow", shadow.wire); put("shadowStrength", shadowStrength); put("align", align.wire)
        put("textScale", textScale); put("textColor", textColor.wire); put("showServings", showServings)
        put("showTime", showTime); put("showCooked", showCooked); put("aspect", aspect)
        put("corners", corners.wire); put("border", border); put("cardStyle", cardStyle.wire)
    }

    enum class Preset(val id: String) {
        AURA("aura"), PASTEL("pastel"), PASTEL_KEYS("pastelKeys"), CLOSEUP("closeup"), STICKER("sticker"),
        TABLECLOTH("tablecloth"), STICKER_TABLECLOTH("stickerTablecloth"), CLOSEUP_TABLECLOTH("closeupTablecloth");

        val design: CardDesign
            get() = when (this) {
                AURA -> BASE.copy(kind = Kind.AURA, background = Background.AURA, overflow = 14.0, shadow = Shadow.SOFT)
                PASTEL -> BASE.copy(size = 88.0, overflow = 8.0)
                PASTEL_KEYS -> BASE.copy(size = 88.0, overflow = 8.0, cardStyle = CardStyle.KEY)
                CLOSEUP -> BASE.copy(framing = Framing.CLOSEUP, size = 121.0, rotation = -14.0, overflow = 14.0, scheme = Scheme.DARK)
                STICKER -> BASE.copy(
                    size = 86.0, rotation = -3.0, overflow = 8.0, palette = Palette.VIVID, outline = true, outlineWidth = 2.2,
                    shadow = Shadow.HARD, shadowStrength = 0.5, scheme = Scheme.LIGHT,
                )
                TABLECLOTH -> TABLECLOTH_BASE.copy(size = 97.0, overflow = 9.0, align = Align.CENTER)
                STICKER_TABLECLOTH -> TABLECLOTH_BASE.copy(size = 92.0, rotation = -2.0, overflow = 10.0, outline = true, outlineWidth = 2.0, align = Align.CENTER)
                CLOSEUP_TABLECLOTH -> TABLECLOTH_BASE.copy(framing = Framing.CLOSEUP, size = 121.0, rotation = -14.0, overflow = 14.0)
            }

        companion object { fun of(id: String?) = entries.firstOrNull { it.id == id } }
    }

    companion object {
        /** The base every preset starts from (and the value of any missing or broken field). */
        val BASE = CardDesign()

        /** The photo card: what the library shows with Card photos on Photo (not a preset: that choice is the account's). */
        val PHOTO = BASE.copy(kind = Kind.PHOTO)

        /** The gap kept between a dish that stays inside the card and the card's edges, % of its width. */
        const val PLATE_INSET = 4.0

        /** Caption metrics in % of the card's width. */
        const val CAPTION_SIDE = 7.0
        const val CAPTION_BOTTOM = 6.5
        const val CAPTION_GAP = 1.0

        private val TABLECLOTH_BASE = CardDesign(
            background = Background.GRADIENT, pattern = Pattern.TABLECLOTH, patternScale = 14.0, patternOpacity = 0.2,
            patternFade = 76.0, palette = Palette.PASTEL,
        )

        /** Numeric ranges ([normalize] clamps to them). */
        val RANGES: Map<String, ClosedFloatingPointRange<Double>> = mapOf(
            "size" to 70.0..150.0, "offsetX" to -40.0..40.0, "offsetY" to -40.0..40.0, "rotation" to -45.0..45.0,
            "overflow" to 0.0..30.0, "patternScale" to 6.0..30.0, "patternOpacity" to 0.0..1.0, "patternFade" to 30.0..100.0,
            "outlineWidth" to 0.5..5.0, "shadowStrength" to 0.0..1.0, "textScale" to 0.85..1.3, "aspect" to 0.6..1.4,
        )

        private val HEX = Regex("^#[0-9a-fA-F]{6}$")

        /**
         * A stored or hand-edited value → a valid design (unknown or broken fields take [base]'s value, numbers are
         * clamped to their range).
         */
        fun normalize(value: JsonElement?, base: CardDesign = BASE): CardDesign {
            val v = value as? JsonObject ?: JsonObject(emptyMap())
            fun num(key: String, b: Double): Double {
                val p = v[key] as? JsonPrimitive ?: return b
                if (p.isString) return b
                val x = p.doubleOrNull ?: return b
                if (!x.isFinite()) return b
                val r = RANGES[key] ?: return x
                return x.coerceIn(r.start, r.endInclusive)
            }
            fun flag(key: String, b: Boolean): Boolean {
                val p = v[key] as? JsonPrimitive ?: return b
                if (p.isString) return b
                return p.booleanOrNull ?: b
            }
            fun <E> choice(key: String, b: E, all: List<E>): E where E : Enum<E>, E : Wire {
                val p = v[key] as? JsonPrimitive ?: return b
                if (!p.isString) return b
                return all.firstOrNull { it.wire == p.content } ?: b
            }
            fun color(key: String, b: String): String {
                val p = v[key] as? JsonPrimitive ?: return b
                return if (p.isString && HEX.matches(p.content)) p.content else b
            }
            return CardDesign(
                kind = choice("kind", base.kind, Kind.entries),
                framing = choice("framing", base.framing, Framing.entries),
                size = num("size", base.size),
                offsetX = num("offsetX", base.offsetX),
                offsetY = num("offsetY", base.offsetY),
                rotation = num("rotation", base.rotation),
                popOut = flag("popOut", base.popOut),
                overflow = num("overflow", base.overflow),
                background = choice("background", base.background, Background.entries),
                colorSource = choice("colorSource", base.colorSource, ColorSource.entries),
                palette = choice("palette", base.palette, Palette.entries),
                fixedColor = color("fixedColor", base.fixedColor),
                pattern = choice("pattern", base.pattern, Pattern.entries),
                patternScale = num("patternScale", base.patternScale),
                patternOpacity = num("patternOpacity", base.patternOpacity),
                patternFade = num("patternFade", base.patternFade),
                scheme = choice("scheme", base.scheme, Scheme.entries),
                outline = flag("outline", base.outline),
                outlineWidth = num("outlineWidth", base.outlineWidth),
                outlineColor = color("outlineColor", base.outlineColor),
                shadow = choice("shadow", base.shadow, Shadow.entries),
                shadowStrength = num("shadowStrength", base.shadowStrength),
                align = choice("align", base.align, Align.entries),
                textScale = num("textScale", base.textScale),
                textColor = choice("textColor", base.textColor, TextColor.entries),
                showServings = flag("showServings", base.showServings),
                showTime = flag("showTime", base.showTime),
                showCooked = flag("showCooked", base.showCooked),
                aspect = num("aspect", base.aspect),
                corners = choice("corners", base.corners, Corners.entries),
                border = flag("border", base.border),
                cardStyle = choice("cardStyle", base.cardStyle, CardStyle.entries),
            )
        }
    }
}

/** The stored choice: a preset, or a custom design (`preset == null`). */
data class StoredCardDesign(val preset: CardDesign.Preset?, val design: CardDesign) {
    constructor(preset: CardDesign.Preset) : this(preset, preset.design)

    val isDefault: Boolean get() = preset == DEFAULT.preset

    /** The stored form (also `PATCH /v1/me { cardDesign }`): `{"preset":"<id>"}` or `{"preset":"custom","design":{…}}`. */
    fun value(): JsonObject =
        if (preset != null) buildJsonObject { put("preset", preset.id) }
        else buildJsonObject { put("preset", "custom"); put("design", design.json()) }

    /** The stored text. */
    fun json(): String = value().toString()

    companion object {
        val DEFAULT = StoredCardDesign(CardDesign.Preset.AURA)
        const val STORAGE_KEY = "panko-card-design"

        /** Missing or broken → aura; an unknown preset id reads as a custom design. */
        fun read(raw: String?): StoredCardDesign {
            if (raw == null) return DEFAULT
            return read(runCatching { Json.parseToJsonElement(raw) }.getOrNull())
        }

        /**
         * A stored or synced value. The former `original` preset (photo cards, now Card photos → Photo) and a custom
         * design of kind photo read as the default.
         */
        fun read(value: JsonElement?): StoredCardDesign {
            val v = value as? JsonObject ?: return DEFAULT
            val id = (v["preset"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            CardDesign.Preset.of(id)?.let { return StoredCardDesign(it) }
            if (id == "original") return DEFAULT
            val design = CardDesign.normalize(v["design"])
            return if (design.kind == CardDesign.Kind.PHOTO) DEFAULT else StoredCardDesign(null, design)
        }

        /**
         * The design after a control changed: a preset becomes custom unless the result is still exactly a preset. A
         * control on the aura card turns it into a designed card.
         */
        fun edit(current: CardDesign, change: (CardDesign) -> CardDesign): StoredCardDesign {
            var design = CardDesign.normalize(change(current).json(), current)
            if (design.kind != CardDesign.Kind.DESIGNED) {
                design = design.copy(
                    kind = CardDesign.Kind.DESIGNED,
                    background = if (current.kind == CardDesign.Kind.PHOTO && design.background == current.background) CardDesign.Background.SOLID
                    else design.background,
                )
            }
            val same = CardDesign.Preset.entries.firstOrNull { it.design == design }
            return StoredCardDesign(same, design)
        }
    }
}
