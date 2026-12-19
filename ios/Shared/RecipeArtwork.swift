import SwiftUI
import UIKit

// MARK: - Brand palette (shared by the app, the widgets and the Live Activities)

/// The accent pastels and the app icon's background gradient for each of them. The icon stops are the light ones in
/// `web/apps/web/src/parts/brand-art.ts` (`LOGO_STOPS`, generated from brand/).
enum BrandPalette {
    static let fallbackKey = "apricot"

    /// Accent colour (`AppAccent`), 0xRRGGBB — the same in light and dark mode.
    static let accentHex: [String: UInt32] = [
        "peach": 0xFFB08A, "apricot": 0xFFC67A, "butter": 0xF3D774, "pistachio": 0xB6D98C, "mint": 0x93D6BE,
        "sky": 0x94C6F0, "lavender": 0xBFAEEF, "blush": 0xF3A5BF, "coral": 0xF79A8C,
    ]

    /// Accent key for a stored accent hex (widget snapshot, Live Activity attributes); apricot if unknown.
    static func key(forHex hex: UInt32) -> String {
        accentHex.first { $0.value == hex }?.key ?? fallbackKey
    }

    /// App icon background (light mode), 6 evenly spaced stops, top → bottom. Dark mode uses the neutral
    /// surface instead (see `gradient`).
    static let iconStops: [String: [UInt32]] = [
        "peach": [0xFFBA8C, 0xFFAF84, 0xF9A47C, 0xF29975, 0xEC8D6F, 0xE5826A],
        "apricot": [0xFFD180, 0xFDC673, 0xF9BA68, 0xF4AF5D, 0xEFA352, 0xEA9748],
        "butter": [0xF3E37E, 0xF0D76E, 0xECCC5E, 0xE9C04E, 0xE5B53C, 0xE1A928],
        "pistachio": [0xB5E39A, 0xB0D98B, 0xACCF7B, 0xA8C56B, 0xA5BB5B, 0xA1B149],
        "mint": [0x97DECC, 0x8ED6BF, 0x85CDB3, 0x7DC4A6, 0x75BC99, 0x6DB38C],
        "sky": [0xA1CCFA, 0x93C4F2, 0x85BDE9, 0x77B5E0, 0x69ADD7, 0x59A6CD],
        "lavender": [0xCDB4F4, 0xC1ACEF, 0xB5A3E9, 0xA89BE4, 0x9C94DE, 0x8F8CD8],
        "blush": [0xFEADC0, 0xF5A3BB, 0xEC99B6, 0xE28FB2, 0xD986AE, 0xCF7CAA],
        "coral": [0xFFA38C, 0xF89886, 0xF18D80, 0xE9827C, 0xE27777, 0xDA6C73],
    ]

    /// The icon's cream (the chef's hat and the sparkles).
    static let cream: UInt32 = 0xFDF5EC

    /// Light: the app icon's gradient for the accent. Dark: the app's neutral dark surface, a subtle vertical
    /// gradient from the background mixed 12% toward the primary text colour down to 4%.
    static func gradient(_ key: String, dark: Bool) -> [Color] {
        guard dark else {
            return (iconStops[key] ?? iconStops[fallbackKey]!).map { Color(uiColor: UIColor(brandHex: $0)) }
        }
        let traits = UITraitCollection(userInterfaceStyle: .dark)
        let background = UIColor.systemBackground.resolvedColor(with: traits)
        let text = UIColor.label.resolvedColor(with: traits)
        return [Color(uiColor: mix(background, text, 0.12)), Color(uiColor: mix(background, text, 0.04))]
    }

    /// Letter and sparkles: the icon's cream in light mode; in dark mode the accent colour itself.
    static func artworkInk(_ key: String, dark: Bool) -> Color {
        Color(uiColor: UIColor(brandHex: dark ? (accentHex[key] ?? accentHex[fallbackKey]!) : cream))
    }

    private static func mix(_ a: UIColor, _ b: UIColor, _ t: CGFloat) -> UIColor {
        var (ar, ag, ab, aa): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        var (br, bg, bb, ba): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        a.getRed(&ar, green: &ag, blue: &ab, alpha: &aa)
        b.getRed(&br, green: &bg, blue: &bb, alpha: &ba)
        return UIColor(red: ar + (br - ar) * t, green: ag + (bg - ag) * t, blue: ab + (bb - ab) * t, alpha: 1)
    }
}

private extension UIColor {
    convenience init(brandHex hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

// MARK: - Recipe artwork

/// What a recipe without a photo shows: the app icon's gradient for the accent (a neutral dark surface in dark
/// mode) with the title's initial in the serif display face and the icon's sparkles off its upper-right corner. The cutlery when the
/// title has no letter or digit. Fills the proposed frame; the caller clips it.
struct RecipeArtwork: View {
    var title: String?
    /// Accent key (`AppAccent.rawValue`); nil = the app's stored accent.
    var accent: String?
    /// Vertical shift of the glyph as a fraction of the tile height (negative = up), e.g. to keep it clear of a
    /// bottom caption.
    var glyphShift: CGFloat = 0

    @AppStorage("appAccent") private var storedAccent = BrandPalette.fallbackKey
    @Environment(\.colorScheme) private var colorScheme

    /// Cards with a bottom caption: the glyph rises just enough to clear it (−23pt on a 190pt card, as on the web).
    static let captionShift: CGFloat = -23 / 190

    var body: some View {
        let key = accent ?? storedAccent
        let dark = colorScheme == .dark
        LinearGradient(colors: BrandPalette.gradient(key, dark: dark), startPoint: .top, endPoint: .bottom)
            .overlay {
                GeometryReader { proxy in
                    let size = proxy.size
                    let side = min(size.width, size.height)
                    let small = side <= 64
                    RecipeArtworkGlyph(initial: Self.initial(of: title), fontSize: side * 0.41,
                                       showsSparkles: !small, ink: BrandPalette.artworkInk(key, dark: dark))
                        .position(x: size.width / 2, y: size.height / 2 + (small ? 0 : glyphShift * size.height))
                }
            }
            .accessibilityHidden(true)
    }

    /// First letter or digit of the title, uppercased; nil when it has none.
    nonisolated static func initial(of title: String?) -> String? {
        guard let first = title?.first(where: { $0.isLetter || $0.isNumber }) else { return nil }
        return String(first).uppercased()
    }
}

/// The initial (or the cutlery) with the sparkles, both in the ink colour with the icon's soft drop shadow.
private struct RecipeArtworkGlyph: View {
    let initial: String?
    let fontSize: CGFloat
    let showsSparkles: Bool
    let ink: Color

    var body: some View {
        // Shadows are specified for a 78pt glyph (190pt card); they scale with it.
        let k = max(fontSize / 78, 0.25)
        glyph
            .overlay(alignment: .topTrailing) {
                if showsSparkles {
                    let s = fontSize * 0.28
                    SparklesShape()
                        .fill(ink)
                        .frame(width: s, height: s)
                        .offset(x: s * 0.95, y: sparklesTop - s * 0.55)
                }
            }
            .shadow(color: .black.opacity(0.10), radius: 2 * k, y: 2 * k)
            .shadow(color: .black.opacity(0.12), radius: 14 * k, y: 6 * k)
    }

    @ViewBuilder private var glyph: some View {
        if let initial {
            Text(initial)
                .font(.system(size: fontSize, weight: .semibold, design: .serif))
                .foregroundStyle(ink)
                .lineLimit(1)
                .fixedSize()
        } else {
            Image(systemName: "fork.knife")
                .font(.system(size: fontSize * 0.8, weight: .semibold))
                .foregroundStyle(ink)
        }
    }

    /// Distance from the top of the text frame to the top of the capitals (the frame includes the ascender space).
    private var sparklesTop: CGFloat {
        guard initial != nil else { return 0 }
        let base = UIFont.systemFont(ofSize: fontSize, weight: .semibold)
        let font = base.fontDescriptor.withDesign(.serif).map { UIFont(descriptor: $0, size: fontSize) } ?? base
        return max(font.ascender - font.capHeight, 0)
    }
}

// MARK: - Sparkles

/// The app icon's sparkles (the «sparkles» layer of `AppIcon.icon`), fitted to the rect keeping its aspect.
struct SparklesShape: Shape {
    func path(in rect: CGRect) -> Path {
        let source = Self.source
        let box = source.boundingRect
        guard box.width > 0, box.height > 0 else { return Path() }
        let scale = min(rect.width / box.width, rect.height / box.height)
        let dx = rect.midX - box.midX * scale, dy = rect.midY - box.midY * scale
        return source.applying(CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: dx, ty: dy))
    }

    private static let source: Path = SVGPath.parse(data)

    /// From `AppIcon.icon/Assets/sparkles.svg` (its own coordinates, before the file's 0.5 scale).
    private static let data = "M1604.4 660C1604.9 674.1 1582.5 719 1575.9 734.2C1572.4 742.2 1569.6 754 1563.5 760.2C1561.4 762.3 1558.5 763.4 1555.9 764.7C1543.4 770.9 1531.8 768.1 1523.9 756.4C1521.8 753.2 1519.9 750.2 1519.6 746.2C1517.9 726.5 1532.9 691.6 1538 671.3C1540 663.1 1542.3 648 1547.9 641.8C1567.1 620.7 1603.3 629.5 1604.4 660ZM1617.1 816.3C1600.7 816.5 1590.3 795.5 1596.3 781.5C1600.4 771.9 1608.8 765 1615.7 757.5C1619.6 753.2 1622.9 748.4 1626.7 744C1633.4 736.3 1640.6 729.4 1647.3 721.8C1649.7 719.2 1651.4 716 1653.8 713.5C1659.3 707.3 1670.5 701.6 1679 701.9C1702.7 702.9 1713.9 729.4 1703.8 749.2C1698.9 758.8 1689.3 764.8 1681.3 771.4C1675.9 776 1671.2 781.4 1665.7 785.9C1663.3 787.9 1660.2 788.9 1657.8 790.9C1656 792.5 1654.7 794.7 1652.8 796.3C1644 803.7 1629.1 816.1 1617.1 816.3ZM1724.5 821.4C1728.2 821.6 1731.7 823.5 1735 825C1749.9 832.1 1757.3 849.3 1750.8 864.9C1749.6 867.8 1748.4 871.1 1746.2 873.5C1734.5 886.1 1705.4 888.9 1689 892.5C1683.3 893.8 1667.6 898.2 1662.7 897.8C1645.2 896.4 1635.6 882.5 1639 865.7C1639.6 862.4 1640.6 858.9 1642.9 856.3C1654 844.1 1672.4 840.2 1687.5 834.8C1692.9 832.9 1697.8 830 1703.3 828.2C1709.7 826.1 1717.4 821.1 1724.5 821.4Z"
}

/// Minimal SVG path-data parser (M, L, H, V, C, Z, absolute and relative) — enough for the brand artwork.
private enum SVGPath {
    static func parse(_ d: String) -> Path {
        var path = Path()
        var tokens = tokenize(d)[...]
        var command: Character = "M"
        var current = CGPoint.zero, start = CGPoint.zero

        func number() -> CGFloat? {
            guard case .number(let value)? = tokens.first else { return nil }
            tokens.removeFirst()
            return value
        }

        while let token = tokens.first {
            if case .command(let c) = token {
                command = c
                tokens.removeFirst()
                if c == "Z" || c == "z" {
                    path.closeSubpath()
                    current = start
                    continue
                }
            }
            let relative = command.isLowercase
            let origin = relative ? current : .zero
            switch command {
            case "M", "m":
                guard let x = number(), let y = number() else { return path }
                current = CGPoint(x: origin.x + x, y: origin.y + y)
                start = current
                path.move(to: current)
                command = relative ? "l" : "L" // further pairs are line-tos
            case "L", "l":
                guard let x = number(), let y = number() else { return path }
                current = CGPoint(x: origin.x + x, y: origin.y + y)
                path.addLine(to: current)
            case "H", "h":
                guard let x = number() else { return path }
                current.x = (relative ? current.x : 0) + x
                path.addLine(to: current)
            case "V", "v":
                guard let y = number() else { return path }
                current.y = (relative ? current.y : 0) + y
                path.addLine(to: current)
            case "C", "c":
                guard let x1 = number(), let y1 = number(), let x2 = number(), let y2 = number(),
                      let x = number(), let y = number() else { return path }
                let c1 = CGPoint(x: origin.x + x1, y: origin.y + y1)
                let c2 = CGPoint(x: origin.x + x2, y: origin.y + y2)
                current = CGPoint(x: origin.x + x, y: origin.y + y)
                path.addCurve(to: current, control1: c1, control2: c2)
            default:
                return path
            }
        }
        return path
    }

    private enum Token { case command(Character), number(CGFloat) }

    private static func tokenize(_ d: String) -> [Token] {
        var tokens: [Token] = []
        var buffer = ""
        func flush() {
            if let value = Double(buffer) { tokens.append(.number(CGFloat(value))) }
            buffer = ""
        }
        for ch in d {
            if ch.isLetter && ch != "e" && ch != "E" {
                flush()
                tokens.append(.command(ch))
            } else if ch == "-" {
                if buffer.last == "e" || buffer.last == "E" { buffer.append(ch) } else { flush(); buffer = "-" }
            } else if ch == "." {
                if buffer.contains(".") { flush() }
                buffer.append(ch)
            } else if ch.isNumber || ch == "e" || ch == "E" {
                buffer.append(ch)
            } else {
                flush()
            }
        }
        flush()
        return tokens
    }
}
