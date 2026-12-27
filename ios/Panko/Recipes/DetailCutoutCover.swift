import SwiftUI
import UIKit
import PankoKit

// MARK: - Recipe page cover in Cut-out dish mode (docs/FEATURES.md "Recipe page cover"; web parts/DetailCutoutCover.tsx)

/// The recipe page's cover when the library shows cut-out dishes and the recipe has a ready cutout of its cover: the
/// library's card design behind the dish (its colours, pattern and light or dark look; never a key's border, lip or
/// band), across the whole photo area and fading out top to bottom into the page, and the dish whole and centred on
/// it. Only the background fades: the dish stays sharp and opaque.
struct DetailCutoutCover: View {
    let ref: CardImageRef
    let tint: String?
    let style: LibraryCardStyle
    /// Room at the top taken by the status and navigation bars, and at the bottom by the page's rounded sheet: the
    /// dish is fitted between them.
    var topInset: CGFloat = 0
    var bottomInset: CGFloat = 0
    /// The photo viewer is open: its copy of the dish is the one on screen.
    var hidesDish = false
    /// The decoded dish (the photo viewer's first page) and its global frame (where the viewer flies from and back to).
    var onDish: (UIImage) -> Void = { _ in }
    var onDishFrame: (CGRect) -> Void = { _ in }

    @Environment(\.colorScheme) private var colorScheme
    @State private var image: UIImage?

    /// Background opacity down the photo area (location, opacity).
    static let fade: [(Double, Double)] = [(0, 1), (0.19, 1), (0.33, 0.93), (0.55, 0.6), (0.76, 0.2), (0.96, 0), (1, 0)]
    /// The dish's box: a share of the width and of the height between the bars and the sheet.
    static let boxWidth = 0.92
    static let boxHeight = 0.88
    static let boxHeightCloseup = 0.94
    /// Long side the dish is decoded at (sharp on a full-width cover).
    private static let maxPixel: CGFloat = 1400
    /// The pattern keeps the period it has on a library card this wide.
    private static let patternCardWidth: CGFloat = 180

    private var design: CardDesign? {
        if case .designed(let d) = style { return d }
        return nil
    }

    private var dark: Bool {
        switch design?.scheme ?? .system {
        case .system: colorScheme == .dark
        case .light: false
        case .dark: true
        }
    }

    private var outlineShare: Double { design?.outlineShare ?? 0 }
    private var outlineColor: String { design?.outlineColor ?? "#ffffff" }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                background
                    .frame(width: geo.size.width, height: geo.size.height)
                    .mask {
                        LinearGradient(stops: Self.fade.map { .init(color: .black.opacity($0.1), location: $0.0) },
                                       startPoint: .top, endPoint: .bottom)
                    }
                if let image {
                    dish(image, in: geo.size)
                        .opacity(hidesDish ? 0 : 1)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .task(id: PlateKey(ref: ref, share: outlineShare, color: outlineColor)) { await load() }
        .onChange(of: image, initial: true) { _, image in if let image { onDish(image) } }
        .onReceive(NotificationCenter.default.publisher(for: .pankoPhotosChanged)) { _ in
            if image == nil { Task { await load() } }
        }
    }

    // MARK: Background

    @ViewBuilder private var background: some View {
        if let design {
            let colors = CardColorsCache.colors(design, tint: tint, dark: dark)
            CardDesignBackground(design: design, colors: colors, aura: design.background == .aura ? ref : nil, dark: dark,
                                 periodWidth: Self.patternCardWidth)
        } else {
            // The aura card: the cutout's tint darkened, under the blurred dish.
            let hex = tint.map(Cutout.auraBase) ?? "#4d3a26"
            ZStack {
                Color(UIColor(hex: UInt32(hex.dropFirst(), radix: 16) ?? 0x4d3a26))
                CutoutAura(ref: ref)
            }
            .clipped()
        }
    }

    // MARK: Dish

    private func dish(_ image: UIImage, in size: CGSize) -> some View {
        let bounds = CutoutOpaqueBounds.of(image, key: "\(ref.key)|\(outlineShare)")
        let closeup = design?.framing == .closeup
        let top = min(topInset, size.height * 0.4)
        let room = max(1, size.height - top - bottomInset)
        let boxW = size.width * Self.boxWidth
        let boxH = room * (closeup ? Self.boxHeightCloseup : Self.boxHeight)
        let imageAspect = image.size.width / max(1, image.size.height)
        // The visible dish (the image without its transparent margins) fitted in the box.
        let contentAspect = (bounds.width * imageAspect) / max(0.001, bounds.height)
        let contentW = min(boxW, boxH * contentAspect)
        let displayW = contentW / max(0.001, bounds.width)
        let displayH = displayW / imageAspect
        let cx = size.width / 2, cy = top + room / 2
        let x = cx + (0.5 - bounds.midX) * displayW
        let y = cy + (0.5 - bounds.midY) * displayH
        return Image(uiImage: image)
            .resizable()
            .interpolation(.high)
            .frame(width: displayW, height: displayH)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { onDishFrame($0) }
            .modifier(DishShadow(design: design, unit: contentW / 100))
            .position(x: x, y: y)
            .accessibilityHidden(true)
    }

    // MARK: Loading

    private struct PlateKey: Hashable { let ref: CardImageRef; let share: Double; let color: String }

    private func load() async {
        // The card's decoded dish at once (no blank first frame while the page zooms in), then a sharper one.
        if image == nil {
            image = CardPlateImages.cachedPlate(ref, share: outlineShare, color: outlineColor, maxPixel: Self.maxPixel)
                ?? CardPlateImages.cachedPlate(ref, share: outlineShare, color: outlineColor)
        }
        if let sharp = await CardPlateImages.plate(ref, share: outlineShare, color: outlineColor, maxPixel: Self.maxPixel) {
            if image == nil {
                withAnimation(.easeOut(duration: 0.2)) { image = sharp }
            } else {
                image = sharp
            }
        }
    }
}

/// The dish's shadow on the cover: the design's own (soft or hard), or the aura card's soft one.
private struct DishShadow: ViewModifier {
    let design: CardDesign?
    /// 1 % of the dish's visible width.
    let unit: CGFloat

    func body(content: Content) -> some View {
        if let design {
            // The card's shadow is in shares of a card about as wide as its dish.
            content.modifier(PlateShadow(shadow: design.plateShadow, unit: unit))
        } else {
            content.shadow(color: .black.opacity(0.35), radius: 3 * unit, y: 5 * unit)
        }
    }
}

/// The share (0…1) of a cutout image its opaque pixels take: where the dish actually is inside its transparent margins.
/// Measured once per image on a small copy and cached.
enum CutoutOpaqueBounds {
    @MainActor private static var cache: [String: CGRect] = [:]
    private static let full = CGRect(x: 0, y: 0, width: 1, height: 1)

    @MainActor static func of(_ image: UIImage, key: String) -> CGRect {
        if let hit = cache[key] { return hit }
        let made = measure(image) ?? full
        if cache.count > 200 { cache.removeAll() }
        cache[key] = made
        return made
    }

    nonisolated static func measure(_ image: UIImage) -> CGRect? {
        guard let cg = image.cgImage else { return nil }
        let side = 160
        let scale = Double(side) / Double(max(cg.width, cg.height))
        let w = max(1, Int((Double(cg.width) * scale).rounded())), h = max(1, Int((Double(cg.height) * scale).rounded()))
        var pixels = [UInt8](repeating: 0, count: w * h)
        let found: CGRect? = pixels.withUnsafeMutableBytes { buffer in
            guard let ctx = CGContext(data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue)
            else { return nil }
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
            let alpha = buffer.bindMemory(to: UInt8.self)
            var minX = w, minY = h, maxX = -1, maxY = -1
            for y in 0..<h {
                for x in 0..<w where alpha[y * w + x] > 24 {
                    minX = min(minX, x); maxX = max(maxX, x)
                    minY = min(minY, y); maxY = max(maxY, y)
                }
            }
            guard maxX >= minX, maxY >= minY else { return nil }
            // A bitmap context's first row in memory is the image's top row.
            return CGRect(x: Double(minX) / Double(w), y: Double(minY) / Double(h),
                          width: Double(maxX - minX + 1) / Double(w), height: Double(maxY - minY + 1) / Double(h))
        }
        return found
    }
}
