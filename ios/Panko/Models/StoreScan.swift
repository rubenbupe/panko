import Foundation
import SwiftData

/// Reads every record of a type off the main thread in short pieces.
///
/// All model contexts share one store, and a fetch holds it while its rows become models: one fetch of a whole large
/// book (70–100 ms for 460 recipes on the simulator) made any main-thread fetch, save or fault in that time wait for
/// it. So the store identifiers are listed first (no models are made: a few ms), then the records are fetched by
/// identifier `chunk` at a time, each piece in a context of its own that is let go before the next one.
///
/// The identifiers are listed once: a record saved after that isn't visited, and one deleted in between is skipped.
/// Every record that exists for the whole scan is visited exactly once, in the order of the list.
enum StoreScan {
    static let chunk = 50

    /// Store identifiers of the records of `T` that match `predicate`.
    nonisolated static func ids<T: SyncRecord>(_ type: T.Type, container: ModelContainer,
                                               predicate: Predicate<T>? = nil) throws -> [PersistentIdentifier] {
        try ModelContext(container).fetchIdentifiers(FetchDescriptor<T>(predicate: predicate))
    }

    /// `body` with the records of `T` that match `predicate`, at most `chunk` at a time. A record can stop matching
    /// between the list and its piece: callers re-check what they rely on.
    nonisolated static func forEach<T: SyncRecord>(_ type: T.Type, container: ModelContainer, predicate: Predicate<T>? = nil,
                                                   chunk: Int = chunk, _ body: ([T]) throws -> Void) throws {
        try forEach(ids(type, container: container, predicate: predicate), of: type, container: container, chunk: chunk, body)
    }

    /// `body` with the records of `T` with these identifiers (those that still exist), at most `chunk` at a time, in
    /// the order of `ids`.
    nonisolated static func forEach<T: SyncRecord>(_ ids: [PersistentIdentifier], of type: T.Type, container: ModelContainer,
                                                   chunk: Int = chunk, _ body: ([T]) throws -> Void) throws {
        let size = max(chunk, 1)
        for start in stride(from: 0, to: ids.count, by: size) {
            let slice = Array(ids[start..<min(start + size, ids.count)])
            try autoreleasepool {
                // The models need their context alive while `body` reads them.
                let context = ModelContext(container)
                try withExtendedLifetime(context) {
                    let records = try context.fetch(T.withModelIDs(slice))
                    let byID = Dictionary(records.map { ($0.persistentModelID, $0) }, uniquingKeysWith: { a, _ in a })
                    try body(slice.compactMap { byID[$0] })
                }
            }
        }
    }
}
