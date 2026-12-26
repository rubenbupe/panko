import XCTest
@testable import PankoKit

/// The card customiser's model, palette and geometry (docs/ARCHITECTURE.md §4.7). The expected colours were computed with
/// the web reference (`web/apps/web/src/state/cardPalette.ts` and `designColors` in `parts/DesignCard.tsx`).
final class CardDesignTests: XCTestCase {
    func testPresetsRoundTrip() {
        for preset in CardDesign.Preset.allCases {
            let stored = StoredCardDesign(preset)
            XCTAssertEqual(stored.json, "{\"preset\":\"\(preset.rawValue)\"}")
            XCTAssertEqual(StoredCardDesign.read(stored.json), stored)
        }
        var custom = CardDesign.Preset.sticker.design
        custom.rotation = 12
        custom.fixedColor = "#d5e3c4"
        let stored = StoredCardDesign(preset: nil, design: custom)
        XCTAssertTrue(stored.json.contains("\"preset\":\"custom\""))
        XCTAssertEqual(StoredCardDesign.read(stored.json), stored)
    }

    func testReadsWebJSON() {
        let raw = #"{"preset":"custom","design":{"kind":"designed","framing":"side","size":110,"rotation":-8,"pattern":"dots","aspect":0.8,"outline":true}}"#
        let d = StoredCardDesign.read(raw)
        XCTAssertNil(d.preset)
        XCTAssertEqual(d.design.framing, .side)
        XCTAssertEqual(d.design.size, 110)
        XCTAssertEqual(d.design.rotation, -8)
        XCTAssertEqual(d.design.pattern, .dots)
        XCTAssertEqual(d.design.aspect, 0.8)
        XCTAssertTrue(d.design.outline)
        XCTAssertEqual(d.design.overflow, 10)
    }

    func testBrokenOrMissingIsAura() {
        XCTAssertEqual(StoredCardDesign.read(nil), .default)
        XCTAssertEqual(StoredCardDesign.read("not json"), .default)
        XCTAssertEqual(StoredCardDesign.read("null"), .default)
        XCTAssertEqual(StoredCardDesign.default.preset, .aura)
    }

    func testPresetOrder() {
        XCTAssertEqual(CardDesign.Preset.allCases.map(\.rawValue),
                       ["aura", "pastel", "pastelKeys", "closeup", "sticker", "tablecloth", "stickerTablecloth", "closeupTablecloth"])
    }

    func testOriginalReadsAsAura() {
        XCTAssertEqual(StoredCardDesign.read(#"{"preset":"original"}"#), .default)
        XCTAssertEqual(StoredCardDesign.read(#"{"preset":"custom","design":{"kind":"photo","size":100}}"#), .default)
        XCTAssertEqual(StoredCardDesign.read(value: JSONValue.parse(#"{"preset":"original"}"#)), .default)
        XCTAssertEqual(StoredCardDesign.read(value: JSONValue.null), .default)
    }

    func testPastelKeys() {
        var expected = CardDesign.Preset.pastel.design
        XCTAssertEqual(expected.cardStyle, .flat)
        expected.cardStyle = .key
        XCTAssertEqual(CardDesign.Preset.pastelKeys.design, expected)
        // the Card style control on Pastel lands exactly on Pastel keys, and back
        XCTAssertEqual(StoredCardDesign.edit(CardDesign.Preset.pastel.design) { $0.cardStyle = .key }.preset, .pastelKeys)
        XCTAssertEqual(StoredCardDesign.edit(CardDesign.Preset.pastelKeys.design) { $0.cardStyle = .flat }.preset, .pastel)
        XCTAssertEqual(StoredCardDesign(.pastelKeys).value, JSONValue.object(["preset": .string("pastelKeys")]))
    }

    func testCardStyleNormalised() {
        XCTAssertEqual(CardDesign.normalize(JSONValue.parse(#"{"cardStyle":"key"}"#)).cardStyle, .key)
        XCTAssertEqual(CardDesign.normalize(JSONValue.parse(#"{"cardStyle":"bevel"}"#)).cardStyle, .flat)
        XCTAssertEqual(CardDesign.normalize(JSONValue.parse(#"{"cardStyle":3}"#)).cardStyle, .flat)
        XCTAssertEqual(CardDesign.normalize(JSONValue.parse("{}")).cardStyle, .flat)
        var d = CardDesign.base
        d.cardStyle = .key
        XCTAssertEqual(CardDesign.normalize(d.json), d)
    }

    func testTitleTintMatchesWeb() {
        XCTAssertEqual(CardPalette.titleTint("Lentil stew"), "#6f7db0")
        XCTAssertEqual(CardPalette.titleTint("Miso ramen"), "#997b46")
        XCTAssertEqual(CardPalette.titleTint("Tarta de queso"), "#578f6b")
        XCTAssertEqual(CardPalette.titleTint("Ñoquis"), "#8277ac")
    }

    func testDeepMatchesWeb() {
        XCTAssertEqual(CardPalette(tint: "#7b592a").deep, "#4b2e00")
        XCTAssertEqual(CardPalette(tint: "#a8926b").deep, "#463104")
        XCTAssertEqual(CardPalette(tint: "#4a7a3a").deep, "#164002")
    }

    func testKeyColors() {
        let light = CardColors(design: CardDesign.Preset.pastelKeys.design, tint: "#a8926b", dark: false)
        XCTAssertEqual(light.key, light.top)
        XCTAssertEqual(light.keyInk, CardPalette(tint: "#a8926b").ink)
        let dark = CardColors(design: CardDesign.Preset.pastelKeys.design, tint: "#a8926b", dark: true)
        XCTAssertEqual(dark.key, "#463104")
        XCTAssertEqual(dark.keyFoot, dark.keyBand)
        // the relief is darker than the face; in light, gentler than the ink
        for c in [light, dark] {
            for edge in [c.keyRim, c.keyFoot, c.keyBand] {
                XCTAssertLessThan(CardPalette.oklch(edge).l, CardPalette.oklch(c.key).l)
            }
        }
        for edge in [light.keyRim, light.keyFoot, light.keyBand] {
            XCTAssertGreaterThan(CardPalette.oklch(edge).l, CardPalette.oklch(light.keyInk).l)
        }
        XCTAssertEqual(CardPalette.mixOklab("#7b592a", "#ffffff", 1), "#7b592a")
        XCTAssertEqual(CardPalette.mixOklab("#7b592a", "#ffffff", 0), "#ffffff")
    }

    func testNormalizeClamps() {
        let v = JSONValue.parse(##"{"size":500,"offsetX":-90,"overflow":-3,"patternOpacity":4,"textScale":0.1,"aspect":9,"kind":"weird","fixedColor":"red","outlineColor":"#ABCDEF","popOut":"yes","shadow":"hard"}"##)
        let d = CardDesign.normalize(v)
        XCTAssertEqual(d.size, 150)
        XCTAssertEqual(d.offsetX, -40)
        XCTAssertEqual(d.overflow, 0)
        XCTAssertEqual(d.patternOpacity, 1)
        XCTAssertEqual(d.textScale, 0.85)
        XCTAssertEqual(d.aspect, 1.4)
        XCTAssertEqual(d.kind, .designed)
        XCTAssertEqual(d.fixedColor, "#f3e6d3")
        XCTAssertEqual(d.outlineColor, "#ABCDEF")
        XCTAssertTrue(d.popOut)
        XCTAssertEqual(d.shadow, .hard)
    }

    func testEdit() {
        // a control on a preset makes it custom…
        let a = StoredCardDesign.edit(CardDesign.Preset.pastel.design) { $0.size = 100 }
        XCTAssertNil(a.preset)
        XCTAssertEqual(a.design.size, 100)
        // …unless the result is exactly a preset
        let b = StoredCardDesign.edit(a.design) { $0.size = 88 }
        XCTAssertEqual(b.preset, .pastel)
        // on the aura card: a designed card that keeps the aura background
        let c = StoredCardDesign.edit(CardDesign.Preset.aura.design) { $0.outline = true }
        XCTAssertEqual(c.design.kind, .designed)
        XCTAssertEqual(c.design.background, .aura)
        // on the photo card: a designed card with a solid background, unless the control was the background
        var photo = CardDesign.base
        photo.kind = .photo
        let d = StoredCardDesign.edit(photo) { $0.framing = .side }
        XCTAssertEqual(d.design.kind, .designed)
        XCTAssertEqual(d.design.background, .solid)
        let e = StoredCardDesign.edit(photo) { $0.background = .gradient }
        XCTAssertEqual(e.design.background, .gradient)
        // clamped
        XCTAssertEqual(StoredCardDesign.edit(.base) { $0.rotation = 90 }.design.rotation, 45)
    }

    func testOverflow() {
        let expected: [CardDesign.Preset: Double] = [
            .aura: 0.14, .pastel: 0.08, .pastelKeys: 0.08, .closeup: 0.14, .sticker: 0.08, .tablecloth: 0.09,
            .stickerTablecloth: 0.1, .closeupTablecloth: 0.14,
        ]
        for (preset, share) in expected { XCTAssertEqual(preset.design.overflowShare, share, accuracy: 1e-9, "\(preset)") }
        var d = CardDesign.base
        d.offsetY = 6
        XCTAssertEqual(d.overflowShare, 0.16, accuracy: 1e-9)
        d.popOut = false
        XCTAssertEqual(d.overflowShare, 0.02, accuracy: 1e-9)
        d.offsetY = 2
        XCTAssertEqual(d.overflowShare, 0)
    }

    func testPaletteMatchesWeb() {
        let cases: [(String?, CardDesign.Palette, [String])] = [
        ("#7b592a", .pastel, ["#ffe3c0", "#5b3b04", "#c58204", "#b97f23", "#4b2e00"]),
        ("#7b592a", .natural, ["#f1d2ab", "#5b3b04", "#c58204", "#b97f23", "#4b2e00"]),
        ("#7b592a", .vivid, ["#f7c88c", "#5b3b04", "#c58204", "#b97f23", "#4b2e00"]),
        ("#7b592a", .neutral, ["#f2eee9", "#5b3b04", "#c58204", "#b97f23", "#4b2e00"]),
        ("#6d4324", .pastel, ["#fee1ce", "#663201", "#cf7a38", "#c3773d", "#532801"]),
        ("#6d4324", .natural, ["#f7ceb3", "#663201", "#cf7a38", "#c3773d", "#532801"]),
        ("#6d4324", .vivid, ["#ffc299", "#663201", "#cf7a38", "#c3773d", "#532801"]),
        ("#6d4324", .neutral, ["#f3ede9", "#663201", "#cf7a38", "#c3773d", "#532801"]),
        ("#a8926b", .pastel, ["#fae5c0", "#573d00", "#b38b3c", "#b18424", "#463104"]),
        ("#a8926b", .natural, ["#e8d5b4", "#573d00", "#b38b3c", "#b18424", "#463104"]),
        ("#a8926b", .vivid, ["#eccc95", "#573d00", "#b38b3c", "#b18424", "#463104"]),
        ("#a8926b", .neutral, ["#f1eee9", "#573d00", "#b38b3c", "#b18424", "#463104"]),
        ("#808080", .pastel, ["#fce3c8", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02"]),
        ("#808080", .natural, ["#e5d5c3", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02"]),
        ("#808080", .vivid, ["#f3c898", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02"]),
        ("#808080", .neutral, ["#f2eee9", "#5a3b12", "#b98749", "#ba7e2d", "#4c2e02"]),
        (nil, .pastel, ["#fde2d1", "#673200", "#d07937", "#c3763e", "#542700"]),
        (nil, .natural, ["#f8ceb3", "#673200", "#d07937", "#c3763e", "#542700"]),
        (nil, .vivid, ["#fdc39c", "#673200", "#d07937", "#c3763e", "#542700"]),
        (nil, .neutral, ["#f3ede9", "#673200", "#d07937", "#c3763e", "#542700"]),
        ("#3a7d2c", .pastel, ["#caf7c1", "#145104", "#55a944", "#35a714", "#0e4102"]),
        ("#3a7d2c", .natural, ["#b8e7af", "#145104", "#55a944", "#35a714", "#0e4102"]),
        ("#3a7d2c", .vivid, ["#9ee88f", "#145104", "#55a944", "#35a714", "#0e4102"]),
        ("#3a7d2c", .neutral, ["#ecf0eb", "#145104", "#55a944", "#35a714", "#0e4102"]),
        ]
        for (tint, palette, hexes) in cases {
            let p = CardPalette(tint: tint, palette: palette)
            XCTAssertEqual([p.light, p.ink, p.checks, p.vivid, p.deep], hexes, "\(tint ?? "nil") \(palette)")
        }
        XCTAssertEqual(CardPalette.contrast("#7b592a", "#ffffff"), 6.354825078272753, accuracy: 1e-9)
        XCTAssertEqual(CardPalette.mix("#7b592a", "#211f20", 0.4), "#453624")
        XCTAssertEqual(CardPalette.readable("#c0a080", on: ["#ffffff"]), "#8e7051")
    }

    func testDesignColorsMatchWeb() {
        let cases: [(String, Bool, [String], Bool)] = [
        ("aura", false, ["#fae5c0", "#fae5c0", "#b38b3c", "#ffffff", "#ffffff", "#231800"], true),
        ("aura", true, ["#463104", "#463104", "#b38b3c", "#ffffff", "#ffffff", "#211f20"], true),
        ("pastel", false, ["#fae5c0", "#fae5c0", "#b38b3c", "#573d00", "#573d00", "#231800"], false),
        ("pastel", true, ["#463104", "#463104", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"], true),
        ("pastelKeys", false, ["#fae5c0", "#fae5c0", "#b38b3c", "#573d00", "#573d00", "#231800"], false),
        ("pastelKeys", true, ["#463104", "#463104", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"], true),
        ("closeup", false, ["#fae5c0", "#fae5c0", "#b38b3c", "#573d00", "#573d00", "#231800"], false),
        ("closeup", true, ["#463104", "#463104", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"], true),
        ("sticker", false, ["#b18424", "#b18424", "#b38b3c", "#312100", "#312100", "#231800"], false),
        ("sticker", true, ["#463104", "#463104", "#b38b3c", "#eccc95", "#ffffff", "#211f20"], true),
        ("tablecloth", false, ["#fae5c0", "#fffcf4", "#b38b3c", "#573d00", "#573d00", "#231800"], false),
        ("tablecloth", true, ["#573d00", "#211f20", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"], true),
        ("stickerTablecloth", false, ["#fae5c0", "#fffcf4", "#b38b3c", "#573d00", "#573d00", "#231800"], false),
        ("stickerTablecloth", true, ["#573d00", "#211f20", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"], true),
        ("closeupTablecloth", false, ["#fae5c0", "#fffcf4", "#b38b3c", "#573d00", "#573d00", "#231800"], false),
        ("closeupTablecloth", true, ["#573d00", "#211f20", "#b38b3c", "#fae5c0", "#ffffff", "#211f20"], true),
        ("fixed", false, ["#d5e3c4", "#fffcf4", "#7f8b6f", "#374228", "#374228", "#231800"], false),
        ("fixed", true, ["#696d62", "#211f20", "#7f8b6f", "#f0f5ea", "#ffffff", "#211f20"], true),
        ]
        for (id, dark, hexes, shadow) in cases {
            var design: CardDesign
            if let preset = CardDesign.Preset(rawValue: id) {
                design = preset.design
            } else {
                design = CardDesign.Preset.tablecloth.design
                design.colorSource = .fixed
                design.fixedColor = "#d5e3c4"
            }
            let c = CardColors(design: design, tint: "#a8926b", dark: dark)
            XCTAssertEqual([c.top, c.bottom, c.checks, c.title, c.meta, c.base], hexes, "\(id) \(dark)")
            XCTAssertEqual(c.shadowText, shadow, "\(id) \(dark)")
        }
    }

    func testCentredGeometry() {
        // square card, square dish, caption 30 % of the width: room from −10 (pop out) to 100 − 30 − 1.5
        let d = CardDesign.base
        let f = d.plateFrame(imageAspect: 1, caption: 30)
        let room = 68.5 + 10.0
        XCTAssertEqual(f.height, room * 92 / 97, accuracy: 1e-9)
        XCTAssertEqual(f.width, f.height, accuracy: 1e-9)
        XCTAssertEqual(f.centerX, 50)
        XCTAssertEqual(f.centerY, (68.5 - 10) / 2, accuracy: 1e-9)
        // a wide tray: scaled down by √aspect and never wider than the size
        let wide = d.plateFrame(imageAspect: 2, caption: 30)
        XCTAssertLessThanOrEqual(wide.width, 92 + 1e-9)
        XCTAssertEqual(wide.width / wide.height, 2, accuracy: 1e-9)
    }

    func testCloseupNeverCoversTheCaptionOrLeavesTheCard() {
        for preset in [CardDesign.Preset.closeup, .closeupTablecloth] {
            var d = preset.design
            for aspect in [1.0, 0.8, 0.75] {
                d.aspect = aspect
                for imageAspect in [0.7, 1.0, 1.6] {
                    let caption = 32.0
                    let f = d.plateFrame(imageAspect: imageAspect, caption: caption)
                    let turn = abs(d.rotation) * .pi / 180
                    let boxW = f.width * cos(turn) + f.height * sin(turn)
                    let boxH = f.width * sin(turn) + f.height * cos(turn)
                    XCTAssertLessThanOrEqual(f.centerX + boxW / 2, 100 - CardDesign.plateInset + 1e-6)
                    XCTAssertGreaterThanOrEqual(f.centerX - boxW / 2, CardDesign.plateInset - 1e-6)
                    XCTAssertLessThanOrEqual(f.centerY + boxH / 2, 100 / aspect - caption - 1.5 + 1e-6)
                    XCTAssertGreaterThanOrEqual(f.centerY - boxH / 2, -d.overflow - 1e-6)
                }
            }
        }
    }
}
