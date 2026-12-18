import SwiftUI
import UIKit

/// Legibility helpers for the (pastel) accent colours, shared by the app and the widgets.
///
/// - `onAccent`: content drawn over a solid accent fill — a deep shade of the fill's own hue on light accents,
///   white on dark ones.
/// - `accentInk`: the accent used as text/icon colour. In light mode a livelier, deeper tone of the same hue
///   (pastels don't read on white); in dark mode the accent itself.
enum AccentContrast {
    /// OKLCH lightness of the content drawn over a light accent fill, and how much of the fill's chroma it keeps.
    /// Same values on Android (`onAccent`) and the web (`--color-on-accent`).
    static let onAccentLightness: CGFloat = 0.32
    static let onAccentChroma: CGFloat = 0.85

    /// WCAG relative luminance (0…1).
    static func luminance(_ color: UIColor) -> CGFloat {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        func lin(_ c: CGFloat) -> CGFloat {
            let c = max(0, min(1, c))
            return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }

    static func contrast(_ a: UIColor, _ b: UIColor) -> CGFloat {
        let (l1, l2) = (luminance(a), luminance(b))
        return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)
    }

    /// Content colour over a solid fill of `fill` (already resolved).
    static func onAccent(_ fill: UIColor) -> UIColor {
        luminance(fill) > 0.4 ? deepShade(fill) : .white
    }

    /// The fill's hue at a low OKLCH lightness: text on a pastel reads as a darker tone of it, not as black.
    static func deepShade(_ color: UIColor) -> UIColor {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        func lin(_ c: CGFloat) -> CGFloat {
            let c = max(0, min(1, c))
            return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        func gamma(_ c: CGFloat) -> CGFloat {
            let c = max(0, min(1, c))
            return c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055
        }
        let (lr, lg, lb) = (lin(r), lin(g), lin(b))
        let l = cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
        let m = cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
        let s = cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
        let oa = (1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s) * onAccentChroma
        let ob = (0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s) * onAccentChroma
        let lightness = onAccentLightness
        let l2 = pow(lightness + 0.3963377774 * oa + 0.2158037573 * ob, 3)
        let m2 = pow(lightness - 0.1055613458 * oa - 0.0638541728 * ob, 3)
        let s2 = pow(lightness - 0.0894841775 * oa - 1.2914855480 * ob, 3)
        return UIColor(
            red: gamma(4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2),
            green: gamma(-1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2),
            blue: gamma(-0.0041960863 * l2 - 0.7034186147 * m2 + 1.7076147010 * s2),
            alpha: 1
        )
    }

    /// The accent as text/icon colour on a light background: a livelier, deeper tone of the same hue that reaches
    /// 3:1 on white (icons, links, bold labels). Plain darkening turns warm pastels brown, so yellows and oranges
    /// lean towards orange at full saturation and violets stay soft. Same rule on Android and the web.
    static func deepInk(_ color: UIColor) -> UIColor {
        var (h, s, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        color.getHue(&h, saturation: &s, brightness: &b, alpha: &a)
        if s < 0.08 { return color } // greys: nothing to deepen
        var hue = h, saturation: CGFloat
        if h > 0.08, h < 0.2 {
            hue = 0.08 + (h - 0.08) * 0.55
            saturation = 1
        } else if h > 0.6, h < 0.85 {
            saturation = 0.6
        } else {
            saturation = max(s, 0.75)
        }
        var brightness = b
        var ink = UIColor(hue: hue, saturation: saturation, brightness: brightness, alpha: 1)
        while contrast(ink, .white) < 3, brightness > 0.05 {
            brightness -= 0.01
            ink = UIColor(hue: hue, saturation: saturation, brightness: brightness, alpha: 1)
        }
        return ink
    }

    /// Dynamic `onAccent` for a dynamic accent colour.
    static func dynamicOnAccent(_ accent: UIColor) -> UIColor {
        UIColor { onAccent(accent.resolvedColor(with: $0)) }
    }

    /// Dynamic accent ink: the deep shade in light mode, the accent itself in dark mode.
    static func dynamicInk(_ accent: UIColor) -> UIColor {
        UIColor { traits in
            let resolved = accent.resolvedColor(with: traits)
            return traits.userInterfaceStyle == .dark ? resolved : deepInk(resolved)
        }
    }

    /// `onAccent` for a SwiftUI colour (static colours, e.g. built from a hex).
    static func onAccent(_ color: Color) -> Color {
        Color(uiColor: dynamicOnAccent(UIColor(color)))
    }
}
