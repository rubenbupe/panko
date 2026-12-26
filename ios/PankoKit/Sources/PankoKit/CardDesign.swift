import Foundation

/// The recipe card customiser (docs/ARCHITECTURE.md §4.7, the same on every platform; web `state/cardDesign.ts`):
/// every card style is one configuration of one card, the presets are named configurations, and changing any control
/// turns the design into "custom". Synced with the account (`User.cardDesign`) unless the device keeps its own; every
/// device mirrors it in `UserDefaults["panko-card-design"]`. It never touches the account's Card photos setting.
public struct CardDesign: Equatable, Hashable, Sendable {
    public enum Kind: String, CaseIterable, Sendable { case photo, aura, designed }
    public enum Framing: String, CaseIterable, Sendable { case centred, closeup, side }
    public enum Background: String, CaseIterable, Sendable { case solid, gradient, aura }
    public enum ColorSource: String, CaseIterable, Sendable { case auto, fixed }
    public enum Palette: String, CaseIterable, Sendable { case pastel, natural, vivid, neutral }
    public enum Pattern: String, CaseIterable, Sendable { case none, tablecloth, stripes, dots, grid }
    public enum Scheme: String, CaseIterable, Sendable { case system, light, dark }
    public enum Shadow: String, CaseIterable, Sendable { case none, soft, hard }
    public enum Align: String, CaseIterable, Sendable { case start, center }
    public enum TextColor: String, CaseIterable, Sendable { case auto, light, dark }
    public enum Corners: String, CaseIterable, Sendable { case none, small, medium, large }
    /// A flat card, or a key: one of the app's raised buttons, card-sized (§4.7 "Key style").
    public enum CardStyle: String, CaseIterable, Sendable { case flat, key }

    /// Which card: the photo filling it, the "aura" card (§4.6), or a designed cutout card.
    public var kind: Kind = .designed
    public var framing: Framing = .centred
    /// The plate's width (centred, side) or its square's side (close-up), % of the card's width.
    public var size: Double = 92
    /// Extra offset of the plate, % of the card's width.
    public var offsetX: Double = 0
    public var offsetY: Double = 0
    /// Degrees.
    public var rotation: Double = 0
    /// The dish may leave the card through its top edge (the lists leave that room above each card).
    public var popOut = true
    /// How far the dish may rise above the card when it pops out, % of the card's width.
    public var overflow: Double = 10
    public var background: Background = .solid
    public var colorSource: ColorSource = .auto
    public var palette: Palette = .pastel
    public var fixedColor = "#f3e6d3"
    public var pattern: Pattern = .none
    /// Stripe period, % of the card's width.
    public var patternScale: Double = 14
    /// 0…1.
    public var patternOpacity: Double = 0.2
    /// Where the pattern has faded out, % of the card's height (100 = no fade).
    public var patternFade: Double = 76
    public var scheme: Scheme = .system
    public var outline = false
    /// % of the card's width.
    public var outlineWidth: Double = 2
    public var outlineColor = "#ffffff"
    public var shadow: Shadow = .soft
    /// 0…1.
    public var shadowStrength: Double = 0.6
    public var align: Align = .start
    /// 0.85…1.3.
    public var textScale: Double = 1
    public var textColor: TextColor = .auto
    public var showServings = true
    public var showTime = true
    public var showCooked = true
    /// Width / height.
    public var aspect: Double = 1
    public var corners: Corners = .large
    public var border = false
    public var cardStyle: CardStyle = .flat

    public init() {}

    /// The base every preset starts from (and the value of any missing or broken field).
    public static let base = CardDesign()

    /// The gap kept between a dish that stays inside the card and the card's edges, % of its width.
    public static let plateInset: Double = 4

    /// Numeric ranges (normalize clamps to them).
    public static let ranges: [String: ClosedRange<Double>] = [
        "size": 70...150, "offsetX": -40...40, "offsetY": -40...40, "rotation": -45...45, "overflow": 0...30,
        "patternScale": 6...30, "patternOpacity": 0...1, "patternFade": 30...100, "outlineWidth": 0.5...5,
        "shadowStrength": 0...1, "textScale": 0.85...1.3, "aspect": 0.6...1.4,
    ]

    /// The room a list leaves above each card for a dish that rises above it, a share of the card's width.
    public var overflowShare: Double {
        switch kind {
        case .photo: 0
        case .aura: 0.14
        case .designed: (popOut ? overflow + max(0, offsetY) : max(0, offsetY - Self.plateInset)) / 100
        }
    }
}

// MARK: - Presets

extension CardDesign {
    public enum Preset: String, CaseIterable, Sendable {
        case aura, pastel, pastelKeys, closeup, sticker, tablecloth, stickerTablecloth, closeupTablecloth

        public var design: CardDesign {
            var d = CardDesign.base
            switch self {
            case .aura:
                d.kind = .aura; d.background = .aura; d.overflow = 14; d.shadow = .soft
            case .pastel:
                d.size = 88; d.overflow = 8
            case .pastelKeys:
                d.size = 88; d.overflow = 8; d.cardStyle = .key
            case .closeup:
                d.framing = .closeup; d.size = 121; d.rotation = -14; d.overflow = 14; d.scheme = .dark; d.shadow = .soft
            case .sticker:
                d.size = 86; d.rotation = -3; d.overflow = 8; d.palette = .vivid; d.outline = true; d.outlineWidth = 2.2
                d.shadow = .hard; d.shadowStrength = 0.5; d.scheme = .light
            case .tablecloth:
                d.tablecloth(); d.size = 97; d.overflow = 9; d.align = .center
            case .stickerTablecloth:
                d.tablecloth(); d.size = 92; d.rotation = -2; d.overflow = 10; d.outline = true; d.outlineWidth = 2; d.align = .center
            case .closeupTablecloth:
                d.tablecloth(); d.framing = .closeup; d.size = 121; d.rotation = -14; d.overflow = 14
            }
            return d
        }
    }

    private mutating func tablecloth() {
        background = .gradient; pattern = .tablecloth; patternScale = 14; patternOpacity = 0.2; patternFade = 76; palette = .pastel
    }
}

/// The stored choice: a preset, or a custom design (`preset == nil`).
public struct StoredCardDesign: Equatable, Sendable {
    public var preset: CardDesign.Preset?
    public var design: CardDesign

    public init(preset: CardDesign.Preset?, design: CardDesign) {
        self.preset = preset
        self.design = design
    }

    public init(_ preset: CardDesign.Preset) { self.init(preset: preset, design: preset.design) }

    public static let `default` = StoredCardDesign(.aura)
    public static let storageKey = "panko-card-design"

    public var isDefault: Bool { preset == Self.default.preset }

    /// The stored text: `{"preset":"<id>"}` or `{"preset":"custom","design":{…}}`; missing or broken → aura.
    public static func read(_ raw: String?) -> StoredCardDesign {
        guard let raw, let v = JSONValue.parse(raw) else { return .default }
        return read(value: v)
    }

    /// The same, already parsed (the account's `cardDesign`). The former `original` preset (photo cards, now Card
    /// photos → Photo) and a custom design of kind photo read as the default.
    public static func read(value v: JSONValue?) -> StoredCardDesign {
        guard let v, v.object != nil else { return .default }
        if let id = v["preset"]?.string, let preset = CardDesign.Preset(rawValue: id) { return StoredCardDesign(preset) }
        if v["preset"]?.string == "original" { return .default }
        let design = CardDesign.normalize(v["design"])
        return design.kind == .photo ? .default : StoredCardDesign(preset: nil, design: design)
    }

    /// The stored form: a preset by its id, a custom design in full.
    public var value: JSONValue {
        guard let preset else { return .object(["preset": .string("custom"), "design": design.json]) }
        return .object(["preset": .string(preset.rawValue)])
    }

    public var json: String { value.canon }

    /// The design after a control changed: a preset becomes custom unless the result is still exactly a preset. A
    /// control on the photo or aura card turns it into a designed card (from photo: with a solid background, unless the
    /// control was the background).
    public static func edit(_ current: CardDesign, _ change: (inout CardDesign) -> Void) -> StoredCardDesign {
        var next = current
        change(&next)
        var design = CardDesign.normalize(next.json, base: current)
        if design.kind != .designed {
            design.kind = .designed
            if current.kind == .photo, design.background == current.background { design.background = .solid }
        }
        let same = CardDesign.Preset.allCases.first { $0.design == design }
        return StoredCardDesign(preset: same, design: design)
    }
}

// MARK: - JSON

extension CardDesign {
    static func isHex(_ s: String) -> Bool {
        s.count == 7 && s.first == "#" && s.dropFirst().allSatisfy(\.isHexDigit)
    }

    /// A stored or hand-edited value → a valid design (unknown or broken fields take the base's value, numbers are
    /// clamped to their range).
    public static func normalize(_ value: JSONValue?, base: CardDesign = .base) -> CardDesign {
        let v = value?.object ?? [:]
        var d = base
        func num(_ key: String, _ path: WritableKeyPath<CardDesign, Double>) {
            guard let x = v[key]?.number, x.isFinite else { return }
            d[keyPath: path] = ranges[key].map { min($0.upperBound, max($0.lowerBound, x)) } ?? x
        }
        func flag(_ key: String, _ path: WritableKeyPath<CardDesign, Bool>) {
            if let x = v[key]?.bool { d[keyPath: path] = x }
        }
        func choice<E: RawRepresentable>(_ key: String, _ path: WritableKeyPath<CardDesign, E>) where E.RawValue == String {
            if let x = v[key]?.string, let e = E(rawValue: x) { d[keyPath: path] = e }
        }
        func color(_ key: String, _ path: WritableKeyPath<CardDesign, String>) {
            if let x = v[key]?.string, isHex(x) { d[keyPath: path] = x }
        }
        choice("kind", \.kind)
        choice("framing", \.framing)
        num("size", \.size)
        num("offsetX", \.offsetX)
        num("offsetY", \.offsetY)
        num("rotation", \.rotation)
        flag("popOut", \.popOut)
        num("overflow", \.overflow)
        choice("background", \.background)
        choice("colorSource", \.colorSource)
        choice("palette", \.palette)
        color("fixedColor", \.fixedColor)
        choice("pattern", \.pattern)
        num("patternScale", \.patternScale)
        num("patternOpacity", \.patternOpacity)
        num("patternFade", \.patternFade)
        choice("scheme", \.scheme)
        flag("outline", \.outline)
        num("outlineWidth", \.outlineWidth)
        color("outlineColor", \.outlineColor)
        choice("shadow", \.shadow)
        num("shadowStrength", \.shadowStrength)
        choice("align", \.align)
        num("textScale", \.textScale)
        choice("textColor", \.textColor)
        flag("showServings", \.showServings)
        flag("showTime", \.showTime)
        flag("showCooked", \.showCooked)
        num("aspect", \.aspect)
        choice("corners", \.corners)
        flag("border", \.border)
        choice("cardStyle", \.cardStyle)
        return d
    }

    public var json: JSONValue {
        .object([
            "kind": .string(kind.rawValue), "framing": .string(framing.rawValue), "size": .number(size),
            "offsetX": .number(offsetX), "offsetY": .number(offsetY), "rotation": .number(rotation), "popOut": .bool(popOut),
            "overflow": .number(overflow), "background": .string(background.rawValue),
            "colorSource": .string(colorSource.rawValue), "palette": .string(palette.rawValue),
            "fixedColor": .string(fixedColor), "pattern": .string(pattern.rawValue), "patternScale": .number(patternScale),
            "patternOpacity": .number(patternOpacity), "patternFade": .number(patternFade), "scheme": .string(scheme.rawValue),
            "outline": .bool(outline), "outlineWidth": .number(outlineWidth), "outlineColor": .string(outlineColor),
            "shadow": .string(shadow.rawValue), "shadowStrength": .number(shadowStrength), "align": .string(align.rawValue),
            "textScale": .number(textScale), "textColor": .string(textColor.rawValue), "showServings": .bool(showServings),
            "showTime": .bool(showTime), "showCooked": .bool(showCooked), "aspect": .number(aspect),
            "corners": .string(corners.rawValue), "border": .bool(border), "cardStyle": .string(cardStyle.rawValue),
        ])
    }
}

// MARK: - Geometry (% of the card's width)

extension CardDesign {
    /// The plate's frame in the card: centre and size of the (unrotated) plate, in % of the card's width, y from the
    /// card's top (negative = above the card). Rotation is `rotation` degrees about the centre.
    public struct PlateFrame: Equatable, Sendable {
        public var centerX: Double
        public var centerY: Double
        public var width: Double
        public var height: Double
    }

    /// Where the dish may start: up to `overflow` above the card when it pops out, else the inset.
    public var plateTop: Double { popOut ? -overflow : Self.plateInset }

    /// The plate for an image of `imageAspect` (width / height). `caption` is the caption's height (% of the card's
    /// width): as laid out for the centred framing, as if the title took two lines for close-up and side (so every card
    /// in a row gets the same plate).
    public func plateFrame(imageAspect: Double, caption: Double) -> PlateFrame {
        let a = imageAspect > 0 && imageAspect.isFinite ? imageAspect : 1
        let inset = Self.plateInset
        let H = 100 / aspect
        let top = plateTop
        if framing == .centred {
            // Every dish gets about the same visual weight whatever its shape: a square one fills the room's height, a
            // wider one is scaled down by √aspect and never wider than the size; all centred on the room's middle.
            let bottom = H - caption - 1.5
            let room = max(0, bottom - top)
            let fill = (a > 1 ? 1 / a.squareRoot() : 1) * min(1, size / 97)
            let boxH = room * fill
            let maxW = min(size, 100 - inset)
            var w = boxH * a, h = boxH
            if w > maxW { w = maxW; h = maxW / a }
            return PlateFrame(centerX: 50 + offsetX, centerY: (top + bottom) / 2 - offsetY, width: w, height: h)
        }
        // Close-up: a big dish against the card's right inset, resting on the caption; side: a smaller one, centred in
        // the room. Its rotated box always fits between the insets and between `top` and the caption.
        let room = H - caption - 1.5
        let maxW = framing == .closeup ? 100 - 2 * inset : 62
        let turn = abs(rotation) * .pi / 180
        func spreadW(_ w0: Double) -> Double { w0 * cos(turn) + (w0 / a) * sin(turn) }
        func spreadH(_ w0: Double) -> Double { w0 * sin(turn) + (w0 / a) * cos(turn) }
        var w = min(size, maxW)
        w = min(w, w * maxW / spreadW(w), w * (room - top) / spreadH(w))
        w = max(0, w)
        let h = w / a
        let boxW = spreadW(w), boxH = spreadH(w)
        let cx = 100 - inset - boxW / 2
        let cy = framing == .closeup ? room - boxH / 2 : max(top + boxH / 2, min((top + room) / 2, room - boxH / 2))
        return PlateFrame(centerX: cx + offsetX, centerY: cy - offsetY, width: w, height: h)
    }

    /// Caption metrics in % of the card's width.
    public static let captionSide: Double = 7
    public static let captionBottom: Double = 6.5
    public static let captionGap: Double = 1

    /// Sticker outline: its width as a share of the plate's width.
    public var outlineShare: Double { outline ? outlineWidth / max(size, 1) : 0 }

    /// Drop shadow in % of the card's width: offset, blur (CSS blur radius) and black opacity; nil without one.
    public var plateShadow: (x: Double, y: Double, blur: Double, opacity: Double)? {
        switch shadow {
        case .none: nil
        case .soft: (0, 2.6, 3.2, 0.1 + 0.35 * shadowStrength)
        case .hard: (1.4, 1.8, 0, 0.15 + 0.35 * shadowStrength)
        }
    }
}
