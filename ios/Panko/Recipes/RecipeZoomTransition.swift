import SwiftUI

/// The recipe page opens "from the card" (iOS 18+ zoom) instead of sliding in from the side. The navigation stack
/// publishes its `Namespace` in the environment; cards use it as the source and the destination as the transition.
private struct RecipeZoomNamespaceKey: EnvironmentKey {
    static let defaultValue: Namespace.ID? = nil
}

extension EnvironmentValues {
    var recipeZoomNamespace: Namespace.ID? {
        get { self[RecipeZoomNamespaceKey.self] }
        set { self[RecipeZoomNamespaceKey.self] = newValue }
    }
}

private struct RecipeZoomSource: ViewModifier {
    let id: UUID
    @Environment(\.recipeZoomNamespace) private var namespace

    func body(content: Content) -> some View {
        if #available(iOS 18, *), let namespace {
            content.matchedTransitionSource(id: id, in: namespace)
        } else {
            content
        }
    }
}

private struct RecipeZoomDestination: ViewModifier {
    let id: UUID
    @Environment(\.recipeZoomNamespace) private var namespace

    func body(content: Content) -> some View {
        if #available(iOS 18, *), let namespace {
            content.navigationTransition(.zoom(sourceID: id, in: namespace))
        } else {
            content
        }
    }
}

extension View {
    /// Marks `recipe`'s card as the zoom source when opening its page.
    func recipeZoomSource(_ recipe: Recipe) -> some View { modifier(RecipeZoomSource(id: recipe.id)) }

    /// Opens `recipe`'s page with a zoom from its card (if the card is on screen).
    func recipeZoomDestination(_ recipe: Recipe) -> some View { modifier(RecipeZoomDestination(id: recipe.id)) }
}
