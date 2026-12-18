import XCTest
import SwiftData
import UIKit
import PankoKit
@testable import Panko

/// `.panko` backups (docs/ARCHITECTURE.md §15.4): the `panko.export` v1 document must survive import → export
/// unchanged, the same on every platform (`shared/vectors/panko-export.json`).
@MainActor
final class PankoExportTests: XCTestCase {
    private static let vectorURL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("shared/vectors/panko-export.json")

    /// Containers stay alive for the whole test (a context doesn't retain its container).
    private var containers: [ModelContainer] = []

    private func store() -> ModelContext {
        let container = PankoStore.inMemory()
        containers.append(container)
        return container.mainContext
    }

    /// The conformance vector, packed as a `.panko` archive (plain export documents aren't accepted).
    private func vector() throws -> Data { PankoArchive.pack(document: try vectorDocument(), photos: []) }

    private func vectorDocument() throws -> Data { try Data(contentsOf: Self.vectorURL) }

    private func archiveEntry(_ archive: Data, _ name: String) throws -> JSONValue {
        let zip = try ZipReader(data: archive)
        let entry = try XCTUnwrap(zip.entries.first { $0.name == name }, name)
        return try JSONValue.parse(try zip.extract(entry))
    }

    /// The document without what the round trip ignores (exportedAt and the vector's `$comment`).
    private func comparable(_ doc: JSONValue) -> [String: JSONValue] {
        var o = doc.object ?? [:]
        o["exportedAt"] = nil
        o["$comment"] = nil
        o["records"] = nil
        return o
    }

    private func records(_ doc: JSONValue, _ kind: RecordKind) -> [String: JSONValue] {
        var out: [String: JSONValue] = [:]
        for r in doc["records"]?[kind.rawValue]?.array ?? [] {
            if let id = r["id"]?.string { out[id] = r }
        }
        return out
    }

    private func assertSameRecords(_ expected: JSONValue, _ actual: JSONValue, file: StaticString = #filePath, line: UInt = #line) {
        for kind in SyncEngine.exportKinds {
            let a = records(expected, kind), b = records(actual, kind)
            XCTAssertEqual(Set(a.keys), Set(b.keys), "\(kind.rawValue) ids", file: file, line: line)
            for (id, record) in a {
                XCTAssertEqual(record.canon, b[id]?.canon, "\(kind.rawValue) \(id)", file: file, line: line)
            }
        }
        XCTAssertEqual(Set(actual["records"]?.object?.keys ?? [:].keys), Set(SyncEngine.exportKinds.map(\.rawValue)))
    }

    func testVectorRoundTripIsLossless() throws {
        let input = try JSONValue.parse(try vectorDocument())
        let context = store()

        XCTAssertEqual(try BackupService.importData(try vector(), into: context), 2)
        let archive = BackupService.exportArchive(context: context, spaceName: "Family cookbook")
        let first = try archiveEntry(archive, "panko.json")
        XCTAssertEqual(comparable(first).mapValues(\.canon), comparable(input).mapValues(\.canon))
        assertSameRecords(input, first)

        // Through the whole archive into another store: still the same records.
        let other = store()
        XCTAssertEqual(try BackupService.importData(archive, into: other), 2)
        assertSameRecords(input, BackupService.exportDocument(context: other, spaceName: "").document)
    }

    func testExportedArchiveShape() throws {
        let context = store()
        try BackupService.importData(try vector(), into: context)
        let exportedAt = Date(timeIntervalSince1970: 1_765_000_000)
        let archive = BackupService.exportArchive(context: context, spaceName: "Family cookbook", exportedAt: exportedAt)
        XCTAssertEqual(try ZipReader(data: archive).entries.map(\.name), ["manifest.json", "panko.json"])

        let doc = try archiveEntry(archive, "panko.json")
        XCTAssertEqual(Set(doc.object?.keys ?? [:].keys), ["format", "version", "exportedAt", "spaceName", "records"])
        XCTAssertEqual(doc["format"]?.string, "panko.export")
        XCTAssertEqual(doc["version"]?.int, 1)
        XCTAssertEqual(doc["exportedAt"]?.int, 1_765_000_000_000)
        XCTAssertEqual(doc["spaceName"]?.string, "Family cookbook")
        XCTAssertEqual(Set(doc["records"]?.object?.keys ?? [:].keys),
                       ["recipe", "collection", "tag", "mealPlanEntry", "shoppingItem", "feed", "cookLog", "mealSection"])
        for (kind, list) in doc["records"]?.object ?? [:] {
            for record in list.array ?? [] {
                XCTAssertNotNil(record["id"]?.string, kind)
                XCTAssertEqual(record["deleted"], .bool(false), kind)
                XCTAssertNotNil(record["createdAt"]?.number, kind)
            }
        }

        let manifest = try archiveEntry(archive, "manifest.json")
        XCTAssertEqual(Set(manifest.object?.keys ?? [:].keys), ["format", "version", "createdAt", "app", "platform"])
        XCTAssertEqual(manifest["format"]?.string, "panko-archive")
        XCTAssertEqual(manifest["version"]?.int, 1)
        XCTAssertEqual(manifest["createdAt"]?.int, 1_765_000_000_000)
        XCTAssertEqual(manifest["app"]?.string, "panko")
        XCTAssertEqual(manifest["platform"]?.string, "ios")
    }

    func testRejectsWhatIsNotAPankoFile() throws {
        let context = store()
        func assertRejected(_ data: Data, _ message: String, line: UInt = #line) {
            XCTAssertThrowsError(try BackupService.importData(data, into: context), message, line: line) { error in
                XCTAssertEqual(error.localizedDescription, PankoArchive.Failure.notPankoFile.localizedDescription, message, line: line)
            }
        }
        let document = try vectorDocument()
        assertRejected(document, "plain export document")
        let noFormat = try JSONSerialization.data(withJSONObject: ["version": 1, "recipes": [["id": UUID().uuidString, "title": "Lentejas"]]])
        assertRejected(noFormat, "document without format")
        assertRejected(PankoArchive.pack(document: noFormat, photos: []), "document without format in an archive")
        var other = try JSONSerialization.jsonObject(with: document) as! [String: Any]
        other["version"] = 2
        assertRejected(PankoArchive.pack(document: try JSONSerialization.data(withJSONObject: other), photos: []), "unknown version")
        var noManifest = ZipWriter()
        noManifest.add("panko.json", document, compress: true)
        assertRejected(noManifest.finish(), "archive without manifest")
        XCTAssertEqual(try context.fetch(FetchDescriptor<Recipe>()).count, 0)
    }

    func testImportedRecordsArePendingWithEveryClientField() throws {
        let context = store()
        try BackupService.importData(try vector(), into: context)
        let recipes = try context.fetch(FetchDescriptor<Recipe>())
        XCTAssertEqual(recipes.count, 2)
        for r in recipes {
            XCTAssertTrue(r.pendingSync)
            let dirty = Set((JSONValue.parse(r.dirtyFields)?.array ?? []).compactMap(\.string))
            let clocks = JSONValue.parse(r.fieldClocks)?.object ?? [:]
            XCTAssertEqual(dirty, Set((JSONValue.parse(r.fieldValues)?.object ?? [:]).keys))
            XCTAssertEqual(Set(clocks.keys), dirty)
        }
        let tortilla = try XCTUnwrap(recipes.first { $0.title == "Spanish omelette" })
        XCTAssertEqual(tortilla.servings, 4)
        XCTAssertEqual(tortilla.prepMinutes, 15)
        XCTAssertEqual(tortilla.collectionIDs.count, 2)
        // Server-written feed fields are kept but never uploaded.
        let feed = try XCTUnwrap(try context.fetch(FetchDescriptor<Feed>()).first)
        let dirty = Set((JSONValue.parse(feed.dirtyFields)?.array ?? []).compactMap(\.string))
        XCTAssertTrue(dirty.isDisjoint(with: RecordKind.feed.serverFields))
        XCTAssertEqual(JSONValue.parse(feed.fieldValues)?["status"]?.string, "ok")
    }

    func testExistingSkippedAndTombstonesRestored() throws {
        let data = try vector()
        let context = store()
        XCTAssertEqual(try BackupService.importData(data, into: context), 2)
        XCTAssertEqual(try BackupService.importData(data, into: context), 0)
        XCTAssertEqual(try context.fetch(FetchDescriptor<Recipe>()).count, 2)

        let gazpacho = try XCTUnwrap(try context.fetch(FetchDescriptor<Recipe>()).first { $0.title == "Gazpacho" })
        gazpacho.title = "Andalusian gazpacho"
        gazpacho.softDelete()
        try context.save()
        let afterDelete = BackupService.exportDocument(context: context, spaceName: "").document
        XCTAssertEqual(records(afterDelete, .recipe).count, 1)

        XCTAssertEqual(try BackupService.importData(data, into: context), 1)
        let restored = try XCTUnwrap(try context.fetch(FetchDescriptor<Recipe>()).first { $0.id == gazpacho.id })
        XCTAssertFalse(restored.trashed)
        XCTAssertEqual(restored.title, "Gazpacho")
        assertSameRecords(try JSONValue.parse(try vectorDocument()), BackupService.exportDocument(context: context, spaceName: "").document)
    }

    func testLocalEditIsExported() throws {
        let context = store()
        try BackupService.importData(try vector(), into: context)
        let tortilla = try XCTUnwrap(try context.fetch(FetchDescriptor<Recipe>()).first { $0.title == "Spanish omelette" })
        tortilla.notes = "Con cebolla caramelizada."
        tortilla.touch()
        try context.save()
        let out = records(BackupService.exportDocument(context: context, spaceName: "").document, .recipe)
        let r = try XCTUnwrap(out[SyncEngine.idString(tortilla.id)])
        XCTAssertEqual(r["notes"]?.string, "Con cebolla caramelizada.")
        // What the local model doesn't represent is kept.
        XCTAssertEqual(r["language"]?.string, "en")
        XCTAssertEqual(r["author"]?["name"]?.string, "Alex Morgan")
        XCTAssertEqual(r["ingredients"]?.array?.first?["items"]?.array?.first?["note"]?.string, "thinly sliced")
    }

    func testPhotosTravelByHash() throws {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).pngData { ctx in
            UIColor(red: 0.91, green: 0.62, blue: 0.13, alpha: 1).setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 2, height: 2))
        }
        let hash = Hashing.sha256(png)
        var doc = try JSONValue.parse(try vectorDocument())
        guard case .object(var root) = doc, case .object(var recs) = root["records"]!,
              case .array(var recipes) = recs["recipe"]!, case .object(var gazpacho) = recipes[1] else { return XCTFail() }
        gazpacho["images"] = [["hash": .string(hash)]]
        recipes[1] = .object(gazpacho)
        recs["recipe"] = .array(recipes)
        root["records"] = .object(recs)
        doc = .object(root)

        let context = store()
        try BackupService.importData(PankoArchive.pack(document: doc.data, photos: [(hash, png)]), into: context)
        let recipe = try XCTUnwrap(try context.fetch(FetchDescriptor<Recipe>()).first { $0.title == "Gazpacho" })
        XCTAssertEqual(recipe.imageHash, hash)
        XCTAssertEqual(recipe.imageData, png)
        let exported = BackupService.exportDocument(context: context, spaceName: "")
        XCTAssertTrue(exported.photos.contains { $0.hash == hash && $0.data == png })
        XCTAssertEqual(records(exported.document, .recipe)[gazpacho["id"]!.string!]?["images"], [["hash": .string(hash)]])
    }

    func testSingleRecipeImports() throws {
        let context = store()
        let single: JSONValue = ["format": "panko.recipe", "recipe": [
            "title": "Pumpkin soup", "language": "en", "summary": "",
            "ingredients": [["name": .null, "items": [["text": "1 pumpkin"]]]],
            "steps": [["name": .null, "items": [["text": "Asa y tritura."]]]],
            "images": [["url": "https://example.com/c.jpg"]],
        ]]
        XCTAssertEqual(try BackupService.importData(single.data, into: context), 1)
        let soup = try XCTUnwrap(records(BackupService.exportDocument(context: context, spaceName: "").document, .recipe)
            .values.first { $0["title"]?.string == "Pumpkin soup" })
        XCTAssertEqual(soup["language"]?.string, "en")
        XCTAssertEqual(soup["images"]?.array?.count, 0)
    }

    /// A selection export keeps only the chosen recipes and their folders, tags and cook logs.
    func testSelectionExportKeepsWhatBelongsToTheRecipes() throws {
        let context = store()
        try BackupService.importData(try vector(), into: context)
        let recipes = try context.fetch(FetchDescriptor<Recipe>()).filter { !$0.trashed }
        let chosen = try XCTUnwrap(recipes.first)
        let archive = BackupService.exportArchive(recipes: [chosen], context: context)
        let doc = try archiveEntry(archive, "panko.json")
        XCTAssertEqual(Set(records(doc, .recipe).keys), [SyncEngine.idString(chosen.id)])
        XCTAssertEqual(Set(records(doc, .collection).keys), Set(chosen.collectionIDs.map(SyncEngine.idString)))
        XCTAssertEqual(Set(records(doc, .tag).keys), Set(chosen.tagIDs.map(SyncEngine.idString)))
        for log in records(doc, .cookLog).values {
            XCTAssertEqual(log["recipeId"]?.string, SyncEngine.idString(chosen.id))
        }
        XCTAssertTrue(records(doc, .mealPlanEntry).isEmpty)
        XCTAssertTrue(records(doc, .shoppingItem).isEmpty)
        XCTAssertTrue(records(doc, .feed).isEmpty)
    }

    /// A single recipe `.panko` is a one-recipe archive (manifest, `panko.export` document, `photos/` entry) that
    /// imports back with its photo.
    func testSingleRecipeExportRoundTrip() throws {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).pngData { ctx in
            UIColor(red: 0.2, green: 0.5, blue: 0.3, alpha: 1).setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 2, height: 2))
        }
        let hash = Hashing.sha256(png)
        var doc = try JSONValue.parse(try vectorDocument())
        guard case .object(var root) = doc, case .object(var recs) = root["records"]!,
              case .array(var recipes) = recs["recipe"]!, case .object(var gazpacho) = recipes[1] else { return XCTFail() }
        gazpacho["images"] = [["hash": .string(hash)]]
        recipes[1] = .object(gazpacho)
        recs["recipe"] = .array(recipes)
        root["records"] = .object(recs)
        doc = .object(root)
        let context = store()
        try BackupService.importData(PankoArchive.pack(document: doc.data, photos: [(hash, png)]), into: context)
        let recipe = try XCTUnwrap(try context.fetch(FetchDescriptor<Recipe>()).first { $0.title == "Gazpacho" })

        let data = BackupService.exportRecipe(recipe, context: context)
        let contents = try PankoArchive.unpack(data)
        XCTAssertTrue(contents.isArchive)
        XCTAssertEqual(contents.photos[hash], png)
        let single = try JSONValue.parse(contents.document)
        XCTAssertEqual(single["format"]?.string, "panko.export")
        XCTAssertEqual(single["version"]?.int, 1)
        XCTAssertEqual(Set(records(single, .recipe).keys), [SyncEngine.idString(recipe.id)])
        XCTAssertEqual(Set(records(single, .collection).keys), Set(recipe.collectionIDs.map(SyncEngine.idString)))
        XCTAssertEqual(Set(records(single, .tag).keys), Set(recipe.tagIDs.map(SyncEngine.idString)))
        XCTAssertNotNil(try? archiveEntry(data, "manifest.json"))

        let other = store()
        XCTAssertEqual(try BackupService.importData(data, into: other), 1)
        let copy = try XCTUnwrap(try other.fetch(FetchDescriptor<Recipe>()).first)
        XCTAssertEqual(copy.title, recipe.title)
        XCTAssertEqual(copy.id, recipe.id)
        XCTAssertEqual(copy.imageHash, hash)
    }
}
