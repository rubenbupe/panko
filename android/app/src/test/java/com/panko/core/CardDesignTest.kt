package com.panko.core

import com.panko.core.CardDesign.Preset
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * The card customiser's model, palette and geometry (docs/ARCHITECTURE.md §4.7). The expected colours were computed
 * with the web reference (`web/apps/web/src/state/cardPalette.ts` and `designColors` in `parts/DesignCard.tsx`), the
 * same as the Swift tests.
 */
class CardDesignTest {
    @Test
    fun presetsRoundTrip() {
        for (preset in Preset.entries) {
            val stored = StoredCardDesign(preset)
            assertEquals("{\"preset\":\"${preset.id}\"}", stored.json())
            assertEquals(stored, StoredCardDesign.read(stored.json()))
        }
        val custom = Preset.STICKER.design.copy(rotation = 12.0, fixedColor = "#d5e3c4")
        val stored = StoredCardDesign(null, custom)
        assertTrue(stored.json().contains("\"preset\":\"custom\""))
        assertEquals(stored, StoredCardDesign.read(stored.json()))
    }

    @Test
    fun readsWebJson() {
        val raw = """{"preset":"custom","design":{"kind":"designed","framing":"side","size":110,"rotation":-8,"pattern":"dots","aspect":0.8,"outline":true}}"""
        val d = StoredCardDesign.read(raw)
        assertNull(d.preset)
        assertEquals(CardDesign.Framing.SIDE, d.design.framing)
        assertEquals(110.0, d.design.size, 0.0)
        assertEquals(-8.0, d.design.rotation, 0.0)
        assertEquals(CardDesign.Pattern.DOTS, d.design.pattern)
        assertEquals(0.8, d.design.aspect, 0.0)
        assertTrue(d.design.outline)
        assertEquals(10.0, d.design.overflow, 0.0)
    }

    @Test
    fun brokenOrMissingIsAura() {
        assertEquals(StoredCardDesign.DEFAULT, StoredCardDesign.read(null as String?))
        assertEquals(StoredCardDesign.DEFAULT, StoredCardDesign.read("not json"))
        assertEquals(StoredCardDesign.DEFAULT, StoredCardDesign.read("null"))
        assertEquals(Preset.AURA, StoredCardDesign.DEFAULT.preset)
    }

    @Test
    fun normalizeClamps() {
        val v = Json.parseToJsonElement(
            """{"size":500,"offsetX":-90,"overflow":-3,"patternOpacity":4,"textScale":0.1,"aspect":9,"kind":"weird","fixedColor":"red","outlineColor":"#ABCDEF","popOut":"yes","shadow":"hard"}""",
        )
        val d = CardDesign.normalize(v)
        assertEquals(150.0, d.size, 0.0)
        assertEquals(-40.0, d.offsetX, 0.0)
        assertEquals(0.0, d.overflow, 0.0)
        assertEquals(1.0, d.patternOpacity, 0.0)
        assertEquals(0.85, d.textScale, 0.0)
        assertEquals(1.4, d.aspect, 0.0)
        assertEquals(CardDesign.Kind.DESIGNED, d.kind)
        assertEquals("#f3e6d3", d.fixedColor)
        assertEquals("#ABCDEF", d.outlineColor)
        assertTrue(d.popOut)
        assertEquals(CardDesign.Shadow.HARD, d.shadow)
    }

    @Test
    fun edit() {
        // a control on a preset makes it custom…
        val a = StoredCardDesign.edit(Preset.PASTEL.design) { it.copy(size = 100.0) }
        assertNull(a.preset)
        assertEquals(100.0, a.design.size, 0.0)
        // …unless the result is exactly a preset
        assertEquals(Preset.PASTEL, StoredCardDesign.edit(a.design) { it.copy(size = 88.0) }.preset)
        // on the aura card: a designed card that keeps the aura background
        val c = StoredCardDesign.edit(Preset.AURA.design) { it.copy(outline = true) }
        assertEquals(CardDesign.Kind.DESIGNED, c.design.kind)
        assertEquals(CardDesign.Background.AURA, c.design.background)
        // clamped
        assertEquals(45.0, StoredCardDesign.edit(CardDesign.BASE) { it.copy(rotation = 90.0) }.design.rotation, 0.0)
    }

    @Test
    fun overflow() {
        val expected = mapOf(
            Preset.AURA to 0.14, Preset.PASTEL to 0.08, Preset.PASTEL_KEYS to 0.08, Preset.CLOSEUP to 0.14, Preset.STICKER to 0.08,
            Preset.TABLECLOTH to 0.09, Preset.STICKER_TABLECLOTH to 0.1, Preset.CLOSEUP_TABLECLOTH to 0.14,
        )
        for ((preset, share) in expected) assertEquals(preset.id, share, preset.design.overflowShare, 1e-9)
        var d = CardDesign.BASE.copy(offsetY = 6.0)
        assertEquals(0.16, d.overflowShare, 1e-9)
        d = d.copy(popOut = false)
        assertEquals(0.02, d.overflowShare, 1e-9)
        d = d.copy(offsetY = 2.0)
        assertEquals(0.0, d.overflowShare, 0.0)
    }

    @Test
    fun presetOrder() {
        assertEquals(
            listOf("aura", "pastel", "pastelKeys", "closeup", "sticker", "tablecloth", "stickerTablecloth", "closeupTablecloth"),
            Preset.entries.map { it.id },
        )
    }

    @Test
    fun originalReadsAsAura() {
        assertEquals(StoredCardDesign.DEFAULT, StoredCardDesign.read("""{"preset":"original"}"""))
        assertEquals(StoredCardDesign.DEFAULT, StoredCardDesign.read("""{"preset":"custom","design":{"kind":"photo","size":100}}"""))
        assertEquals(StoredCardDesign.DEFAULT, StoredCardDesign.read(Json.parseToJsonElement("""{"preset":"original"}""")))
        assertEquals(StoredCardDesign.DEFAULT, StoredCardDesign.read(kotlinx.serialization.json.JsonNull))
    }

    @Test
    fun pastelKeys() {
        assertEquals(CardDesign.CardStyle.FLAT, Preset.PASTEL.design.cardStyle)
        assertEquals(Preset.PASTEL.design.copy(cardStyle = CardDesign.CardStyle.KEY), Preset.PASTEL_KEYS.design)
        // the Card style control on Pastel lands exactly on Pastel keys, and back
        assertEquals(Preset.PASTEL_KEYS, StoredCardDesign.edit(Preset.PASTEL.design) { it.copy(cardStyle = CardDesign.CardStyle.KEY) }.preset)
        assertEquals(Preset.PASTEL, StoredCardDesign.edit(Preset.PASTEL_KEYS.design) { it.copy(cardStyle = CardDesign.CardStyle.FLAT) }.preset)
        assertEquals("""{"preset":"pastelKeys"}""", StoredCardDesign(Preset.PASTEL_KEYS).json())
    }

    @Test
    fun cardStyleNormalised() {
        assertEquals(CardDesign.CardStyle.KEY, CardDesign.normalize(Json.parseToJsonElement("""{"cardStyle":"key"}""")).cardStyle)
        assertEquals(CardDesign.CardStyle.FLAT, CardDesign.normalize(Json.parseToJsonElement("""{"cardStyle":"bevel"}""")).cardStyle)
        assertEquals(CardDesign.CardStyle.FLAT, CardDesign.normalize(Json.parseToJsonElement("""{"cardStyle":3}""")).cardStyle)
        assertEquals(CardDesign.CardStyle.FLAT, CardDesign.normalize(Json.parseToJsonElement("{}")).cardStyle)
        val d = CardDesign.BASE.copy(cardStyle = CardDesign.CardStyle.KEY)
        assertEquals(d, CardDesign.normalize(d.json()))
    }

    @Test
    fun titleTintMatchesWeb() {
        assertEquals("#6f7db0", CardPalette.titleTint("Lentil stew"))
        assertEquals("#997b46", CardPalette.titleTint("Miso ramen"))
        assertEquals("#578f6b", CardPalette.titleTint("Tarta de queso"))
        assertEquals("#8277ac", CardPalette.titleTint("Ñoquis"))
    }

    @Test
    fun deepMatchesWeb() {
        assertEquals("#4b2e00", CardPalette.of("#7b592a").deep)
        assertEquals("#463104", CardPalette.of("#a8926b").deep)
        assertEquals("#164002", CardPalette.of("#4a7a3a").deep)
    }

    @Test
    fun keyColors() {
        val light = CardColors.of(Preset.PASTEL_KEYS.design, "#a8926b", false)
        assertEquals(light.top, light.key)
        assertEquals(CardPalette.of("#a8926b").ink, light.keyInk)
        val dark = CardColors.of(Preset.PASTEL_KEYS.design, "#a8926b", true)
        assertEquals("#463104", dark.key)
        assertEquals(dark.keyBand, dark.keyFoot)
        // the relief is darker than the face; in light, gentler than the ink
        for (c in listOf(light, dark)) for (edge in listOf(c.keyRim, c.keyFoot, c.keyBand)) {
            assertTrue(CardPalette.oklch(edge).l < CardPalette.oklch(c.key).l)
        }
        for (edge in listOf(light.keyRim, light.keyFoot, light.keyBand)) {
            assertTrue(CardPalette.oklch(edge).l > CardPalette.oklch(light.keyInk).l)
        }
        assertEquals("#7b592a", CardPalette.mixOklab("#7b592a", "#ffffff", 1.0))
        assertEquals("#ffffff", CardPalette.mixOklab("#7b592a", "#ffffff", 0.0))
    }

    @Test
    fun paletteMatchesWeb() {
        val p = CardDesign.Palette.PASTEL
        val n = CardDesign.Palette.NATURAL
        val v = CardDesign.Palette.VIVID
        val u = CardDesign.Palette.NEUTRAL
        val cases = listOf(
            Triple("#7b592a", p, listOf("#ffe3c0", "#5b3b04", "#c58204", "#b97f23", "#4b2e00")),
            Triple("#7b592a", n, listOf("#f1d2ab", "#5b3b04", "#c58204", "#b97f23", "#4b2e00")),
            Triple("#7b592a", v, listOf("#f7c88c", "#5b3b04", "#c58204", "#b97f23", "#4b2e00")),
            Triple("#7b592a", u, listOf("#f2eee9", "#5b3b04", "#c58204", "#b97f23", "#4b2e00")),
            Triple("#6d4324", p, listOf("#fee1ce", "#663201", "#cf7a38", "#c3773d", "#532801")),
            Triple("#6d4324", n, listOf("#f7ceb3", "#663201", "#cf7a38", "#c3773d", "#532801")),
            Triple("#6d4324", v, listOf("#ffc299", "#663201", "#cf7a38", "#c3773d", "#532801")),
            Triple("#6d4324", u, listOf("#f3ede9", "#663201", "#cf7a38", "#c3773d", "#532801")),
            Triple("#a8926b", p, listOf("#fae5c0", "#573d00", "#b38b3c", "#b18424", "#463104")),
            Triple("#a8926b", n, listOf("#e8d5b4", "#573d00", "#b38b3c", "#b18424", "#463104")),
            Triple("#a8926b", v, listOf("#eccc95", "#573d00", "#b38b3c", "#b18424", "#463104")),
            Triple("#a8926b", u, listOf("#f1eee9", "#573d00", "#b38b3c", "#b18424", "#463104")),
            Triple("#808080", p, listOf("#fce3c8", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02")),
            Triple("#808080", n, listOf("#e5d5c3", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02")),
            Triple("#808080", v, listOf("#f3c898", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02")),
            Triple("#808080", u, listOf("#f2eee9", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02")),
            Triple(null, p, listOf("#fde2d1", "#673200", "#d07937", "#c3763e", "#542700")),
            Triple(null, n, listOf("#f8ceb3", "#673200", "#d07937", "#c3763e", "#542700")),
            Triple(null, v, listOf("#fdc39c", "#673200", "#d07937", "#c3763e", "#542700")),
            Triple(null, u, listOf("#f3ede9", "#673200", "#d07937", "#c3763e", "#542700")),
            Triple("#3a7d2c", p, listOf("#caf7c1", "#145104", "#55a944", "#35a714", "#0e4102")),
            Triple("#3a7d2c", n, listOf("#b8e7af", "#145104", "#55a944", "#35a714", "#0e4102")),
            Triple("#3a7d2c", v, listOf("#9ee88f", "#145104", "#55a944", "#35a714", "#0e4102")),
            Triple("#3a7d2c", u, listOf("#ecf0eb", "#145104", "#55a944", "#35a714", "#0e4102")),
        )
        for ((tint, palette, hexes) in cases) {
            val c = CardPalette.of(tint, palette)
            assertEquals("$tint $palette", hexes, listOf(c.light, c.ink, c.checks, c.vivid, c.deep))
        }
        assertEquals(6.354825078272753, CardPalette.contrast("#7b592a", "#ffffff"), 1e-9)
        assertEquals("#453624", CardPalette.mix("#7b592a", "#211f20", 0.4))
        assertEquals("#8e7051", CardPalette.readable("#c0a080", listOf("#ffffff")))
    }

    @Test
    fun designColorsMatchWeb() {
        data class Case(val id: String, val dark: Boolean, val hexes: List<String>, val shadow: Boolean)
        val cases = listOf(
            Case("aura", false, listOf("#fae5c0", "#fae5c0", "#b38b3c", "#ffffff", "#ffffff", "#231800"), true),
            Case("aura", true, listOf("#463104", "#463104", "#b38b3c", "#ffffff", "#ffffff", "#211f20"), true),
            Case("pastel", false, listOf("#fae5c0", "#fae5c0", "#b38b3c", "#573d00", "#573d00", "#231800"), false),
            Case("pastel", true, listOf("#463104", "#463104", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"), true),
            Case("pastelKeys", false, listOf("#fae5c0", "#fae5c0", "#b38b3c", "#573d00", "#573d00", "#231800"), false),
            Case("pastelKeys", true, listOf("#463104", "#463104", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"), true),
            Case("closeup", false, listOf("#fae5c0", "#fae5c0", "#b38b3c", "#573d00", "#573d00", "#231800"), false),
            Case("closeup", true, listOf("#463104", "#463104", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"), true),
            Case("sticker", false, listOf("#b18424", "#b18424", "#b38b3c", "#312100", "#312100", "#231800"), false),
            Case("sticker", true, listOf("#463104", "#463104", "#b38b3c", "#eccc95", "#ffffff", "#211f20"), true),
            Case("tablecloth", false, listOf("#fae5c0", "#fffcf4", "#b38b3c", "#573d00", "#573d00", "#231800"), false),
            Case("tablecloth", true, listOf("#573d00", "#211f20", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"), true),
            Case("stickerTablecloth", false, listOf("#fae5c0", "#fffcf4", "#b38b3c", "#573d00", "#573d00", "#231800"), false),
            Case("stickerTablecloth", true, listOf("#573d00", "#211f20", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"), true),
            Case("closeupTablecloth", false, listOf("#fae5c0", "#fffcf4", "#b38b3c", "#573d00", "#573d00", "#231800"), false),
            Case("closeupTablecloth", true, listOf("#573d00", "#211f20", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"), true),
            Case("fixed", false, listOf("#d5e3c4", "#fffcf4", "#7f8b6f", "#374228", "#374228", "#231800"), false),
            Case("fixed", true, listOf("#696d62", "#211f20", "#7f8b6f", "#f0f5ea", "#ffffff", "#211f20"), true),
        )
        for (c in cases) {
            val design = Preset.of(c.id)?.design
                ?: Preset.TABLECLOTH.design.copy(colorSource = CardDesign.ColorSource.FIXED, fixedColor = "#d5e3c4")
            val k = CardColors.of(design, "#a8926b", c.dark)
            assertEquals("${c.id} ${c.dark}", c.hexes, listOf(k.top, k.bottom, k.checks, k.title, k.meta, k.base))
            assertEquals("${c.id} ${c.dark}", c.shadow, k.shadowText)
        }
    }

    @Test
    fun centredGeometry() {
        // square card, square dish, caption 30 % of the width: room from −10 (pop out) to 100 − 30 − 1.5
        val d = CardDesign.BASE
        val f = d.plateFrame(1.0, 30.0)
        val room = 68.5 + 10.0
        assertEquals(room * 92 / 97, f.height, 1e-9)
        assertEquals(f.height, f.width, 1e-9)
        assertEquals(50.0, f.centerX, 0.0)
        assertEquals((68.5 - 10) / 2, f.centerY, 1e-9)
        // a wide tray: scaled down by √aspect and never wider than the size
        val wide = d.plateFrame(2.0, 30.0)
        assertTrue(wide.width <= 92 + 1e-9)
        assertEquals(2.0, wide.width / wide.height, 1e-9)
    }

    @Test
    fun closeupNeverCoversTheCaptionOrLeavesTheCard() {
        for (preset in listOf(Preset.CLOSEUP, Preset.CLOSEUP_TABLECLOTH)) {
            for (aspect in listOf(1.0, 0.8, 0.75)) {
                val d = preset.design.copy(aspect = aspect)
                for (imageAspect in listOf(0.7, 1.0, 1.6)) {
                    val caption = 32.0
                    val f = d.plateFrame(imageAspect, caption)
                    val turn = abs(d.rotation) * PI / 180
                    val boxW = f.width * cos(turn) + f.height * sin(turn)
                    val boxH = f.width * sin(turn) + f.height * cos(turn)
                    assertTrue(f.centerX + boxW / 2 <= 100 - CardDesign.PLATE_INSET + 1e-6)
                    assertTrue(f.centerX - boxW / 2 >= CardDesign.PLATE_INSET - 1e-6)
                    assertTrue(f.centerY + boxH / 2 <= 100 / aspect - caption - 1.5 + 1e-6)
                    assertTrue(f.centerY - boxH / 2 >= -d.overflow - 1e-6)
                }
            }
        }
    }
}
