import SwiftUI

/// Dense recipe row (thumbnail + title + "35 min · Quick dinners · ★ 5") for grouped lists.
struct RecipeRow: View {
    let recipe: Recipe
    var folderName: String?
    var selected: Bool?
    var side: CGFloat = 56

    var body: some View {
        HStack(spacing: 12) {
            if let selected { SelectionMark(selected: selected) }
            RecipeThumbnail(recipe: recipe, side: side)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text(recipe.title)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                let meta = RecipeMeta.line(recipe, folder: folderName)
                if !meta.isEmpty {
                    Text(meta)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

enum RecipeMeta {
    static func line(_ recipe: Recipe, folder: String?) -> String {
        var parts: [String] = []
        if recipe.totalMinutes > 0 { parts.append(Format.minutes(recipe.totalMinutes)) }
        if let folder, !folder.isEmpty { parts.append(folder) }
        if parts.isEmpty, recipe.servings > 0 { parts.append(String(localized: "\(recipe.servings) raciones")) }
        return parts.joined(separator: " · ")
    }

    /// Name of the recipe's first folder.
    static func folderName(_ recipe: Recipe, in collections: [RecipeCollection]) -> String? {
        guard let id = recipe.collectionIDs.first else { return nil }
        return collections.first { $0.id == id }?.name
    }
}
