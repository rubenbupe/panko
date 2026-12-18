import SwiftUI
import SwiftData
import PankoKit

/// "Detect feeds when importing" (Settings → Import): after importing a recipe from a link, looks in the
/// background for the site's RSS/Atom feed and offers to follow it in Discover. Each site is offered only once.
@MainActor @Observable
final class FeedOffer {
    static let shared = FeedOffer()

    struct Candidate: Identifiable, Equatable {
        let id = UUID()
        let host: String
        let feedURL: String
        let title: String
    }

    var candidate: Candidate?

    private static let offeredKey = "import.offeredFeedHosts"

    private var offeredHosts: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: Self.offeredKey) ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: Self.offeredKey) }
    }

    /// Starts detection for the link of a freshly imported recipe (does nothing if disabled).
    func check(sourceURL: String?, context: ModelContext) {
        guard UserDefaults.standard.bool(forKey: Prefs.detectFeedsOnImport),
              let raw = sourceURL, let url = URL(string: raw), let host = Self.host(url),
              !offeredHosts.contains(host) else { return }
        let feeds = (try? context.fetch(FetchDescriptor<Feed>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? []
        guard !feeds.contains(where: { URL(string: $0.url).flatMap(Self.host) == host }) else { return }
        guard let root = URL(string: "/", relativeTo: url)?.absoluteURL else { return }
        Task {
            guard let (feedURL, parsed) = try? await FeedDiscovery.resolve(root.absoluteString) else { return }
            // It may have been disabled in the meantime.
            guard UserDefaults.standard.bool(forKey: Prefs.detectFeedsOnImport) else { return }
            offeredHosts.insert(host)
            let title = parsed.title.trimmingCharacters(in: .whitespacesAndNewlines)
            candidate = Candidate(host: host, feedURL: feedURL.absoluteString, title: title.isEmpty ? host : title)
        }
    }

    static func host(_ url: URL) -> String? {
        url.host?.lowercased().replacingOccurrences(of: "www.", with: "")
    }
}

/// "Follow this site in Discover?" prompt after an import.
struct FeedOfferHost: ViewModifier {
    @Environment(\.modelContext) private var context
    @State private var offer = FeedOffer.shared

    func body(content: Content) -> some View {
        content
            .alert(offer.candidate.map { String(localized: "¿Seguir «\($0.title)»?") } ?? "",
                   isPresented: Binding(get: { offer.candidate != nil }, set: { if !$0 { offer.candidate = nil } }),
                   presenting: offer.candidate) { candidate in
                Button("Seguir en Descubrir") { follow(candidate) }
                Button("Ahora no", role: .cancel) {}
            } message: { candidate in
                Text("\(candidate.host) tiene un feed de recetas. Síguelo para ver sus nuevas recetas en Descubrir.")
            }
    }

    private func follow(_ candidate: FeedOffer.Candidate) {
        Task {
            guard let feed = try? await FeedService.add(candidate.feedURL, context: context) else { return }
            if feed.title.isEmpty { feed.title = candidate.title }
            await FeedStore.shared.refresh(feeds: (try? context.fetch(FetchDescriptor<Feed>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? [])
        }
    }
}
