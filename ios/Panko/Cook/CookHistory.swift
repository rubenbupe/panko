import Foundation

/// Local cook mode history (only on this device, in `UserDefaults`; doesn't touch the SwiftData schema
/// and isn't synced): which recipes were cooked recently and the last unfinished session ("Keep cooking").
enum CookHistory {
    private static let cookedKey = "cook.history.cooked"
    private static let resumeKey = "cook.history.resume"
    /// A session closed without finishing is offered for resuming during this time.
    static let resumeWindow: TimeInterval = 6 * 3600

    /// Session that was closed halfway.
    struct Resume: Codable, Equatable {
        var recipeIDs: [UUID]
        var factors: [Double]
        var current: Int
        var pages: [String: Int]
        var stepCounts: [Int]
        var titles: [String]
        var closedAt: Date

        var currentRecipeID: UUID? { recipeIDs.indices.contains(current) ? recipeIDs[current] : nil }
        var currentTitle: String { titles.indices.contains(current) ? titles[current] : "" }
        var currentPage: Int { currentRecipeID.flatMap { pages[$0.uuidString] } ?? 0 }
        var currentStepCount: Int { stepCounts.indices.contains(current) ? stepCounts[current] : 0 }
        var pageMap: [UUID: Int] {
            Dictionary(pages.compactMap { key, value in UUID(uuidString: key).map { ($0, value) } }, uniquingKeysWith: { a, _ in a })
        }
    }

    // MARK: - Cooked

    /// Date cook mode was last opened with each recipe.
    static var cooked: [UUID: Date] {
        let raw = UserDefaults.standard.dictionary(forKey: cookedKey) as? [String: Double] ?? [:]
        return Dictionary(raw.compactMap { key, value in UUID(uuidString: key).map { ($0, Date(timeIntervalSince1970: value)) } },
                          uniquingKeysWith: { a, _ in a })
    }

    static func markCooked(_ ids: [UUID], at date: Date = Date()) {
        var raw = UserDefaults.standard.dictionary(forKey: cookedKey) as? [String: Double] ?? [:]
        for id in ids { raw[id.uuidString] = date.timeIntervalSince1970 }
        // Only the 60 most recent.
        if raw.count > 60 {
            for key in raw.sorted(by: { $0.value > $1.value }).dropFirst(60).map(\.key) { raw[key] = nil }
        }
        UserDefaults.standard.set(raw, forKey: cookedKey)
        NotificationCenter.default.post(name: didChange, object: nil)
    }

    // MARK: - Keep cooking

    static var resume: Resume? {
        guard let data = UserDefaults.standard.data(forKey: resumeKey),
              let value = try? JSONDecoder().decode(Resume.self, from: data),
              Date().timeIntervalSince(value.closedAt) < resumeWindow else { return nil }
        return value
    }

    static func saveResume(_ value: Resume?) {
        if let value, let data = try? JSONEncoder().encode(value) {
            UserDefaults.standard.set(data, forKey: resumeKey)
        } else {
            UserDefaults.standard.removeObject(forKey: resumeKey)
        }
        NotificationCenter.default.post(name: didChange, object: nil)
    }

    static let didChange = Notification.Name("CookHistory.didChange")
}
