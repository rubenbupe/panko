import SwiftUI

// MARK: - Recipe card (tall photo that blurs progressively towards the bottom, with title and details over it)

struct RecipeCard: View {
    let recipe: Recipe
    var height: CGFloat = 190
    var selected: Bool?

    private let radius: CGFloat = 22

    var body: some View {
        Color.clear
            .frame(height: height)
            .frame(maxWidth: .infinity)
            .background {
                RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 700, artworkShift: RecipeArtwork.captionShift)
                    .progressiveBlur(cardHeight: height)
            }
            .overlay(alignment: .bottomLeading) { caption }
            .overlay(alignment: .topTrailing) {
                if let selected {
                    SelectionMark(selected: selected).padding(10)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .macHover(cornerRadius: radius)
            .overlay {
                if selected == true {
                    RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(.tint, lineWidth: 3)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .accessibilityElement(children: .combine)
    }

    private var caption: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(recipe.title)
                .font(.subheadline.weight(.bold))
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if recipe.servings > 0 || recipe.totalMinutes > 0 {
                HStack(spacing: 10) {
                    if recipe.servings > 0 { Label("\(recipe.servings)", systemImage: "person.2.fill") }
                    if recipe.totalMinutes > 0 { Label(Format.minutes(recipe.totalMinutes), systemImage: "clock") }
                }
                .labelStyle(PillLabelStyle())
                .font(.caption.weight(.semibold))
                .opacity(0.9)
                .lineLimit(1)
            }
        }
        .photoCaption()
    }
}

// MARK: - Progressive blur (same as the web's .photo-card / .photo-caption)

extension View {
    /// Blurs the bottom of a card's photo progressively, from sharp to a 24 pt blur at the bottom
    /// edge, with a dark wash on top so white text stays legible (see `ProgressiveBlur`). Apply it to
    /// a view that exactly fills the card (an image already clipped to its frame).
    func progressiveBlur(cardHeight: CGFloat) -> some View {
        modifier(ProgressiveBlur(fraction: ProgressiveBlur.fraction(cardHeight: cardHeight)))
    }

    /// White, leading-aligned caption at the bottom of a card with a progressive blur.
    func photoCaption() -> some View {
        foregroundStyle(.white)
            .shadow(color: .black.opacity(0.25), radius: 8, y: 1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.bottom, 11)
    }
}

/// Resolve one view per card so the four blur bands share a single photo
/// load and update together when its thumbnail arrives.
struct ProgressiveBlur: ViewModifier {
    /// Part of the card's height (from the bottom) that blurs.
    let fraction: CGFloat

    /// The web's 7.5rem zone on a 11.875rem card: 120 pt, but at most 63 % of short cards.
    static func fraction(cardHeight: CGFloat) -> CGFloat {
        guard cardHeight > 0 else { return 0.63 }
        return min(120, cardHeight * 0.63) / cardHeight
    }

    /// Blur radius and its mask band: (location within the zone, opacity).
    private static let bands: [(radius: CGFloat, stops: [(CGFloat, Double)])] = [
        (2, [(0, 0), (0.2, 1), (0.4, 1), (0.6, 0)]),
        (5, [(0.2, 0), (0.4, 1), (0.6, 1), (0.8, 0)]),
        (11, [(0.4, 0), (0.6, 1), (0.8, 1), (1, 0)]),
        (24, [(0.6, 0), (0.8, 1), (1, 1)]),
    ]

    func body(content: Content) -> some View {
        let top = 1 - fraction
        GeometryReader { proxy in
            Canvas { context, size in
                guard let photo = context.resolveSymbol(id: 0) else { return }
                let bounds = CGRect(origin: .zero, size: size)
                context.draw(photo, in: bounds)
                for band in Self.bands {
                    var layer = context
                    let mask = Gradient(stops: band.stops.map {
                        .init(color: .black.opacity($0.1), location: top + fraction * $0.0)
                    })
                    layer.clipToLayer { clip in
                        clip.fill(Path(bounds), with: .linearGradient(mask, startPoint: .zero,
                                                                     endPoint: CGPoint(x: 0, y: size.height)))
                    }
                    layer.addFilter(.blur(radius: band.radius, options: .opaque))
                    layer.draw(photo, in: bounds)
                }
            } symbols: {
                content.frame(width: proxy.size.width, height: proxy.size.height).drawingGroup().tag(0)
            }
        }
        .overlay {
            LinearGradient(stops: [.init(color: .clear, location: top),
                                   .init(color: .black.opacity(0.18), location: top + fraction * 0.45),
                                   .init(color: .black.opacity(0.42), location: 1)],
                           startPoint: .top, endPoint: .bottom)
        }
        .accessibilityHidden(true)
    }
}

/// Pill with servings and total time. Not shown if there's no data.
struct MetaPill: View {
    let servings: Int
    let minutes: Int
    var onPhoto = true

    var body: some View {
        if servings > 0 || minutes > 0 {
            HStack(spacing: 10) {
                if servings > 0 {
                    Label("\(servings)", systemImage: "person.2.fill")
                }
                if minutes > 0 {
                    Label(Format.minutes(minutes), systemImage: "clock")
                }
            }
            .labelStyle(PillLabelStyle())
            .font(.footnote.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 10)
            .frame(height: 28)
            .modifier(PillBackground(onPhoto: onPhoto))
        }
    }
}

private struct PillBackground: ViewModifier {
    let onPhoto: Bool
    func body(content: Content) -> some View {
        if onPhoto {
            content
                .foregroundStyle(.white)
                .glassCapsule()
                .environment(\.colorScheme, .dark)
        } else {
            content
                .foregroundStyle(.secondary)
                .background(Color.raisedSurface, in: Capsule())
        }
    }
}

struct PillLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.icon.imageScale(.small)
            configuration.title
        }
    }
}

struct SelectionMark: View {
    let selected: Bool
    var body: some View {
        ZStack {
            Circle().fill(selected ? AnyShapeStyle(Color.brand) : AnyShapeStyle(.black.opacity(0.25)))
            Circle().strokeBorder(.white, lineWidth: 2)
            if selected {
                Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.onBrand)
            }
        }
        .frame(width: 26, height: 26)
    }
}

// MARK: - List row (105×90 thumbnail)

struct RecipeListRow: View {
    let recipe: Recipe
    var selected: Bool?

    var body: some View {
        HStack(spacing: 14) {
            if let selected {
                SelectionMark(selected: selected)
            }
            RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 320)
            .frame(width: 105, height: 90)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            // The page zooms out of the photo (the cover is the shared element), not out of the whole row.
            .recipeZoomSource(recipe)
            VStack(alignment: .leading, spacing: 8) {
                Text(recipe.title)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                MetaPill(servings: recipe.servings, minutes: recipe.totalMinutes, onPhoto: false)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}

// MARK: - Folder (illustration with cards peeking out)

struct FolderTile: View {
    let name: String
    let count: Int
    var previews: [Recipe] = []
    var entries: [RecipeLibrary.Entry]?
    var muted = false
    var selected = false

    var body: some View {
        VStack(spacing: 6) {
            FolderArt(previews: previews, entries: entries, muted: muted)
                .frame(width: FolderArt.size.width, height: FolderArt.size.height)
                .macHover()
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 16, style: .continuous).fill(.tint.opacity(0.16))
                    }
                }
            VStack(spacing: 2) {
                Text(name)
                    .font(.body.weight(.medium))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                Text(Format.recipes(count))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name), \(Format.recipes(count))")
    }
}

// MARK: - Tags and folders

/// Marker that represents a tag everywhere: the `tag.fill` symbol tinted with the tag's palette color.
struct TagIcon: View {
    let color: TagColor

    var body: some View {
        Image(systemName: "tag.fill")
            .foregroundStyle(color.color)
            .accessibilityHidden(true)
    }
}

/// Neutral capsule chip for a folder or a tag, in the app's iOS pill style (system fill, like
/// `FillCapsuleLabel`): primary-ink label, and color only on the leading glyph (the tag's color, or a
/// secondary folder glyph). Selected: solid accent fill with `onBrand` content.
struct LibraryChip: View {
    enum Kind {
        case folder
        case tag(TagColor)
    }

    let name: String
    let kind: Kind
    var selected = false

    var body: some View {
        HStack(spacing: 6) {
            Group {
                if selected {
                    Image(systemName: "checkmark").fontWeight(.bold).accessibilityHidden(true)
                } else {
                    switch kind {
                    case .folder: Image(systemName: "folder").foregroundStyle(.secondary).accessibilityHidden(true)
                    case .tag(let color): TagIcon(color: color)
                    }
                }
            }
            .font(.caption.weight(.semibold))
            Text(name)
                .font(.footnote.weight(.semibold))
                .lineLimit(1)
        }
        .foregroundStyle(selected ? Color.onBrand : Color.primary)
        .padding(.horizontal, 12)
        .frame(minHeight: 30)
        .background(selected ? AnyShapeStyle(Color.brand) : AnyShapeStyle(Color(.tertiarySystemFill)), in: Capsule())
        .contentShape(Capsule())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Tag chip (a `LibraryChip` of kind `.tag`).
struct TagChip: View {
    let name: String
    let color: TagColor
    var selected = false

    var body: some View {
        LibraryChip(name: name, kind: .tag(color), selected: selected)
    }
}

/// Wrapping row layout (tag chips, step text).
struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for item in row.items {
                subviews[item.index].place(at: CGPoint(x: x, y: y + row.baseline - item.baseline),
                                           proposal: ProposedViewSize(item.size))
                x += item.size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private struct Item { let index: Int; let size: CGSize; let baseline: CGFloat }
    private struct Row { var items: [Item] = []; var width: CGFloat = 0; var height: CGFloat = 0; var baseline: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for (index, subview) in subviews.enumerated() {
            var size = subview.sizeThatFits(.unspecified)
            if size.width > width { size = subview.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
            let dims = subview.dimensions(in: ProposedViewSize(size))
            let baseline = dims[VerticalAlignment.firstTextBaseline]
            let needed = rows[rows.count - 1].items.isEmpty ? size.width : rows[rows.count - 1].width + spacing + size.width
            if needed > width, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            var row = rows[rows.count - 1]
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            let above = max(row.baseline, baseline)
            let below = max(row.height - row.baseline, size.height - baseline)
            row.baseline = above
            row.height = above + below
            row.items.append(Item(index: index, size: size, baseline: baseline))
            rows[rows.count - 1] = row
        }
        return rows.filter { !$0.items.isEmpty }
    }
}
