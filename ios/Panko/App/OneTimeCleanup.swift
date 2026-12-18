import Foundation
import SwiftData
import PankoKit

/// One-time cleanups of data left behind by old development versions.
enum OneTimeCleanup {
    /// An old sample seeding created "Entre semana" and "Repostería" with random ids; the current one uses fixed ids
    /// (…0001, …0002), so they ended up duplicated. They're only deleted if the fixed-id folder with the same
    /// name exists; recipes are kept (they only lose membership, as when deleting a folder by hand).
    private static let oldSampleFolders: [(old: String, fixed: String)] = [
        ("908D1FD9-C555-48A6-8FF9-A9C5B7D151BD", "00000000-0000-4000-8000-000000000001"),
        ("40EBDACE-D042-448F-95E5-72C99580CD8E", "00000000-0000-4000-8000-000000000002"),
    ]
    private static let doneKey = "cleanup.oldSampleFolders.v1"

    @MainActor
    static func run(_ context: ModelContext) {
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: doneKey) else { return }
        let folders = (try? context.fetch(FetchDescriptor<RecipeCollection>())) ?? []
        for pair in oldSampleFolders {
            guard let oldID = UUID(uuidString: pair.old), let fixedID = UUID(uuidString: pair.fixed),
                  let old = folders.first(where: { $0.id == oldID && !$0.trashed }),
                  let fixed = folders.first(where: { $0.id == fixedID && !$0.trashed }),
                  ImportRules.normalized(old.name) == ImportRules.normalized(fixed.name)
            else { continue }
            RecipeActions.deleteCollection(old, in: context)
        }
        defaults.set(true, forKey: doneKey)
    }
}
