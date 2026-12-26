import Foundation

/// Recipe card colours derived from a cutout's tint (docs/ARCHITECTURE.md §4.7; web `state/cardPalette.ts`, the same
/// maths). Works in OKLCH so lightness is perceptual: every colour keeps the dish's hue and gets a fixed lightness and a
/// clamped chroma, then the ink colours are darkened until they read on their background (WCAG contrast ≥ 4.5).
public struct CardPalette: Equatable, Sendable {
    /// Light background (tablecloth's top, plain pastel cards).
    public var light: String
    /// Dark text on the light background; dark mode's gradient start.
    public var ink: String
    /// The tablecloth's checks and stripes.
    public var checks: String
    /// A saturated colour (sticker cards).
    public var vivid: String
    /// A deep background (close-up cards, dark mode).
    public var deep: String

    /// The light end of a light gradient and the dark end of a dark one.
    public static let cream = "#fffcf4"
    public static let night = "#211f20"
    /// When a cutout has no stored tint.
    public static let fallbackTint = "#b08060"

    /// The customiser's fixed background colours (id, hex).
    public static let fixedColors: [(id: String, hex: String)] = [
        ("cream", "#f6ecda"), ("sand", "#e9d3b0"), ("sage", "#d5e3c4"), ("blush", "#f6d6d2"), ("sky", "#d3e4f2"), ("charcoal", "#3a3637"),
    ]
    /// The sticker outline's colours.
    public static let outlineColors: [(id: String, hex: String)] = [("white", "#ffffff"), ("cream", "#fff6e6"), ("charcoal", "#3a3637")]

    public struct Oklch: Equatable, Sendable {
        public var l, c, h: Double
        public init(l: Double, c: Double, h: Double) { self.l = l; self.c = c; self.h = h }
    }

    // MARK: Colour maths

    private static func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, v)) }

    static func rgb(_ hex: String) -> (Double, Double, Double) {
        let s = hex.trimmingCharacters(in: .whitespaces)
        let body = s.hasPrefix("#") ? String(s.dropFirst()) : s
        let n = body.count == 6 && body.allSatisfy(\.isHexDigit) ? Int(body, radix: 16) ?? 0x808080 : 0x808080
        return (Double((n >> 16) & 255), Double((n >> 8) & 255), Double(n & 255))
    }

    private static func toLinear(_ v: Double) -> Double {
        let s = v / 255
        return s <= 0.04045 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
    }

    private static func fromLinear(_ v: Double) -> Int {
        let s = v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1 / 2.4) - 0.055
        return Int((clamp(s, 0, 1) * 255).rounded())
    }

    public static func oklch(_ hex: String) -> Oklch {
        let (r8, g8, b8) = rgb(hex)
        let r = toLinear(r8), g = toLinear(g8), b = toLinear(b8)
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        let L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
        let A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
        let B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
        var h = atan2(B, A) * 180 / .pi + 360
        h = h.truncatingRemainder(dividingBy: 360)
        return Oklch(l: L, c: (A * A + B * B).squareRoot(), h: h)
    }

    private static func inGamut(_ o: Oklch) -> [Double]? {
        let a = o.c * cos(o.h * .pi / 180)
        let b = o.c * sin(o.h * .pi / 180)
        let l_ = pow3(o.l + 0.3963377774 * a + 0.2158037573 * b)
        let m_ = pow3(o.l - 0.1055613458 * a - 0.0638541728 * b)
        let s_ = pow3(o.l - 0.0894841775 * a - 1.291485548 * b)
        let rgb = [
            4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
            -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
            -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
        ]
        return rgb.allSatisfy { $0 >= -0.0005 && $0 <= 1.0005 } ? rgb : nil
    }

    private static func pow3(_ v: Double) -> Double { pow(v, 3) }

    private static func hexString(_ v: [Int]) -> String { "#" + v.map { String(format: "%02x", $0) }.joined() }

    /// OKLCH → hex, lowering the chroma until the colour fits in sRGB.
    public static func hex(_ color: Oklch) -> String {
        var c = color.c
        var rgb = inGamut(color)
        while rgb == nil && c > 0 {
            c = max(0, c - 0.005)
            rgb = inGamut(Oklch(l: color.l, c: c, h: color.h))
        }
        return hexString((rgb ?? [0, 0, 0]).map(fromLinear))
    }

    private static func luminance(_ hex: String) -> Double {
        let (r, g, b) = rgb(hex)
        return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
    }

    /// WCAG contrast ratio of two colours (1…21).
    public static func contrast(_ a: String, _ b: String) -> Double {
        let x = luminance(a), y = luminance(b)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    /// `share` of a and the rest of b, in sRGB.
    public static func mix(_ a: String, _ b: String, _ share: Double) -> String {
        let p = rgb(a), q = rgb(b)
        func m(_ x: Double, _ y: Double) -> Int { Int((x * share + y * (1 - share)).rounded()) }
        return hexString([m(p.0, q.0), m(p.1, q.1), m(p.2, q.2)])
    }

    /// The colour, darkened (lower OKLCH lightness) until it reads on every background with at least `ratio`.
    public static func readable(_ color: String, on backgrounds: [String], ratio: Double = 4.5) -> String {
        let o = oklch(color)
        var out = color
        var l = o.l
        while l > 0.05 && backgrounds.contains(where: { contrast(out, $0) < ratio }) {
            out = hex(Oklch(l: l, c: o.c, h: o.h))
            l -= 0.02
        }
        return out
    }

    /// White or the ink, whichever reads better on the background.
    public static func text(on background: String, ink: String) -> String {
        contrast("#ffffff", background) >= contrast(ink, background) ? "#ffffff" : ink
    }

    // MARK: Palette

    /// The card colours for a tint; `palette` sets the light background's character.
    public init(tint: String?, palette: CardDesign.Palette = .pastel) {
        let valid = tint.map { t in
            let body = t.hasPrefix("#") ? t.dropFirst() : Substring(t)
            return body.count == 6 && body.allSatisfy(\.isHexDigit)
        } ?? false
        let o = Self.oklch(valid ? tint! : Self.fallbackTint)
        // a near-grey dish keeps a faint warm hue instead of a random one
        let h = o.c < 0.02 ? 70 : o.h
        let c = o.c < 0.02 ? 0.02 : o.c
        let clamp = Self.clamp
        let light: String = switch palette {
        case .vivid: Self.hex(Oklch(l: 0.86, c: clamp(c * 1.2, 0.08, 0.14), h: h))
        case .natural: Self.hex(Oklch(l: 0.88, c: clamp(c * 0.8, 0.03, 0.09), h: h))
        case .neutral: Self.hex(Oklch(l: 0.95, c: 0.008, h: h))
        case .pastel: Self.hex(Oklch(l: 0.93, c: clamp(c * 0.9, 0.045, 0.085), h: h))
        }
        self.light = light
        ink = Self.readable(Self.hex(Oklch(l: 0.38, c: clamp(c * 1.4, 0.07, 0.14), h: h)), on: [light, Self.cream])
        checks = Self.hex(Oklch(l: 0.66, c: clamp(c * 1.8, 0.1, 0.16), h: h))
        vivid = Self.hex(Oklch(l: 0.64, c: clamp(c * 1.6, 0.12, 0.2), h: h))
        // dark cards: a deep tone that still reads as the dish's colour (like the dark tinted buttons), not a brown
        deep = Self.hex(Oklch(l: 0.33, c: clamp(c * 1.5, 0.07, 0.13), h: h))
    }

    /// A card without a cutout has no dish colour: a stable hue from its title instead (the same on every platform:
    /// Σ UTF-16 code unit × position, mod 360).
    public static func titleTint(_ title: String) -> String {
        var sum = 0
        for (i, unit) in title.utf16.enumerated() { sum += Int(unit) * (i + 1) }
        return hex(Oklch(l: 0.6, c: 0.08, h: Double(sum % 360)))
    }

    /// `share` of a and the rest of b, mixed in OKLab (CSS `color-mix(in oklab, …)`).
    public static func mixOklab(_ a: String, _ b: String, _ share: Double) -> String {
        func lab(_ hex: String) -> (Double, Double, Double) {
            let o = oklch(hex)
            return (o.l, o.c * cos(o.h * .pi / 180), o.c * sin(o.h * .pi / 180))
        }
        let p = lab(a), q = lab(b)
        let l = p.0 * share + q.0 * (1 - share)
        let x = p.1 * share + q.1 * (1 - share)
        let y = p.2 * share + q.2 * (1 - share)
        var h = atan2(y, x) * 180 / .pi + 360
        h = h.truncatingRemainder(dividingBy: 360)
        return hex(Oklch(l: l, c: (x * x + y * y).squareRoot(), h: h))
    }
}

/// A designed card's colours for a design, a tint and a scheme (web `designColors`).
public struct CardColors: Equatable, Sendable {
    /// Background: one colour, or a vertical gradient from `top` to `bottom` ending at `gradientEnd` (share of the height).
    public var top: String
    public var bottom: String
    public var gradientEnd: Double?
    public var checks: String
    public var title: String
    public var meta: String
    /// Text gets a soft shadow.
    public var shadowText: Bool
    /// Under everything while the aura loads.
    public var base: String
    /// A key card's own colour (its face: the light base, or the dark top) and its deep tone.
    public var key: String
    public var keyInk: String
    /// A key card's relief (§4.7 "Key style"): the 1 px rim outside, the 2 px foot band inside the bottom edge, and the
    /// band that flips to the top when pressed. Gentler shares of the ink than the accent button's (on a pastel the
    /// button's own read muddy); dark mixes the key with black instead.
    public var keyRim: String
    public var keyFoot: String
    public var keyBand: String
    public var patternOpacity: Double

    public init(design: CardDesign, tint: String?, dark: Bool) {
        let p = CardPalette(tint: tint, palette: design.palette)
        let fixed = design.colorSource == .fixed ? design.fixedColor : nil
        let gradient = design.background == .gradient
        checks = fixed.map { var o = CardPalette.oklch($0); o.l = 0.62; return CardPalette.hex(o) } ?? p.checks
        let lightBase = fixed ?? (design.palette == .vivid ? p.vivid : p.light)
        if dark {
            let top = fixed.map { CardPalette.mix($0, CardPalette.night, 0.4) } ?? (gradient ? p.ink : p.deep)
            self.top = top
            bottom = gradient ? CardPalette.night : top
            gradientEnd = gradient ? 0.79 : nil
            key = top
        } else {
            top = lightBase
            bottom = gradient ? CardPalette.cream : lightBase
            gradientEnd = gradient ? 0.78 : nil
            key = lightBase
        }
        keyInk = fixed.map { var o = CardPalette.oklch($0); o.l = 0.36; return CardPalette.hex(o) } ?? p.ink
        if dark {
            keyRim = CardPalette.mixOklab(key, "#000000", 0.72)
            keyFoot = CardPalette.mixOklab(key, "#000000", 0.7)
            keyBand = keyFoot
        } else {
            keyRim = CardPalette.mixOklab(keyInk, key, 0.28)
            keyFoot = CardPalette.mixOklab(keyInk, key, 0.2)
            keyBand = CardPalette.mixOklab(keyInk, key, 0.18)
        }
        let ink: String
        if let fixed {
            var o = CardPalette.oklch(fixed)
            o.l = 0.36
            ink = CardPalette.readable(CardPalette.hex(o), on: [bottom])
        } else {
            ink = CardPalette.readable(p.ink, on: [bottom])
        }
        if design.background == .aura || design.textColor == .light {
            title = "#ffffff"; meta = "#ffffff"
        } else if design.textColor == .dark {
            title = CardPalette.readable(p.ink, on: [bottom]); meta = title
        } else if dark {
            title = fixed.map { CardPalette.mix($0, "#ffffff", 0.35) } ?? p.light
            meta = "#ffffff"
        } else {
            title = CardPalette.text(on: bottom, ink: ink); meta = title
        }
        shadowText = design.background == .aura || (dark && design.textColor != .dark) || title == "#ffffff"
        base = dark ? CardPalette.night : CardPalette.mix(p.ink, "#000000", 0.4)
        patternOpacity = min(1, design.patternOpacity * (dark ? 1.6 : 1))
    }
}
