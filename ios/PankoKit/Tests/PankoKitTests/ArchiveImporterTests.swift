import XCTest
@testable import PankoKit

/// Importers for other apps against `shared/vectors` (IMPORTERS §4–§9): `import-detect.json`, `import-common.json`
/// and one file per format with its entries in `import-fixtures/`.
final class ArchiveImporterTests: XCTestCase {
    static let vectors = SharedVectorTests.vectors

    func load(_ name: String) throws -> JSONValue {
        try JSONValue.parse(Data(contentsOf: Self.vectors.appendingPathComponent(name)))
    }

    func fixture(_ path: String) throws -> Data {
        try Data(contentsOf: Self.vectors.appendingPathComponent(path))
    }

    // MARK: import-detect.json

    func testDetect() throws {
        let cases = try load("import-detect.json")["cases"]!.array!
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            let fileName = c["fileName"]!.string!
            let d = ArchiveImporter.detect(fileName: fileName, data: try fixture(c["file"]!.string!))
            XCTAssertEqual(d.format.rawValue, c["expect"]!["format"]!.string, fileName)
            XCTAssertEqual(d.container.rawValue, c["expect"]!["container"]!.string, fileName)
        }
    }

    // MARK: import-common.json

    func testCommon() throws {
        let v = try load("import-common.json")
        XCTAssertEqual(v["namespace"]!.string, ImportCommon.namespace)
        for c in v["parseDurationText"]!.array! {
            XCTAssertEqual(ImportCommon.parseDurationText(c["text"]?.string), c["expect"]!.int, "\(c["text"]?.string ?? "null")")
        }
        for c in v["parseServingsText"]!.array! {
            XCTAssertEqual(ImportCommon.parseServingsText(c["value"]?.any), c["expect"]!.int, c["value"]?.canon ?? "null")
        }
        for c in v["parseDate"]!.array! {
            XCTAssertEqual(ImportCommon.parseDate(c["text"]?.string).map(Double.init), c["expect"]!.number, c["text"]?.canon ?? "null")
        }
        for c in v["melaDate"]!.array! {
            XCTAssertEqual(ImportCommon.melaDate(c["value"]?.any).map(Double.init), c["expect"]!.number, c["value"]?.canon ?? "null")
        }
        for c in v["cleanIngredientLine"]!.array! {
            XCTAssertEqual(ImportCommon.cleanIngredientLine(c["line"]!.string!), c["expect"]!.string, c["line"]!.string!)
        }
        for c in v["cleanStepLine"]!.array! {
            XCTAssertEqual(ImportCommon.cleanStepLine(c["line"]!.string!), c["expect"]!.string, c["line"]!.string!)
        }
        for c in v["sourceUuid"]!.array! {
            XCTAssertEqual(ImportCommon.sourceUuid(c["value"]!.string), c["expect"]!.string, c["value"]!.string!)
        }
        for c in v["nativeId"]!.array! {
            let context = ImportContext(format: ImportFormat(rawValue: c["format"]!.string!)!)
            let id = context.id(uuid: c["nativeId"]!.string, native: c["nativeId"]!.string, title: "", sourceURL: nil)
            XCTAssertEqual(id.uuidString.lowercased(), c["expect"]!.string, c["name"]!.string!)
            XCTAssertEqual(ImportCommon.uuidv5(c["name"]!.string!), c["expect"]!.string)
        }
        for c in v["fallbackId"]!.array! {
            let context = ImportContext(format: ImportFormat(rawValue: c["format"]!.string!)!)
            var id = UUID()
            for _ in 0...c["occurrence"]!.int! {
                id = context.id(uuid: nil, native: nil, title: c["title"]!.string!, sourceURL: c["sourceURL"]!.string)
            }
            XCTAssertEqual(id.uuidString.lowercased(), c["expect"]!.string, c["name"]!.string!)
        }
        for c in v["source"]!.array! {
            let input = c["input"]!
            let s = ImportCommon.source(input["url"]!.array!.map(\.string), input["name"]?.string)
            XCTAssertEqual(s.url, c["expect"]!["sourceURL"]!.string, input.canon)
            XCTAssertEqual(s.name, c["expect"]!["sourceName"]!.string, input.canon)
        }
        for c in v["quantityText"]!.array! {
            XCTAssertEqual(ImportRules.quantity(c["value"]!.number!), c["expect"]!.string)
        }
        for c in v["dedupe"]!.array! {
            var dedupe = ImportDedupe()
            for e in c["existing"]!.array! {
                dedupe.addExisting(id: e["id"]!.string!, title: e["title"]!.string!, sourceURL: e["sourceURL"]?.string,
                                   deleted: e["deleted"]!.bool!)
            }
            let got = c["incoming"]!.array!.map {
                dedupe.decide(id: $0["id"]!.string, title: $0["title"]!.string!, sourceURL: $0["sourceURL"]?.string).rawValue
            }
            XCTAssertEqual(got, c["expect"]!.array!.map { $0.string! }, c["name"]!.string!)
        }
    }

    // MARK: Formats

    static func json(_ r: ArchiveRecipe) -> JSONValue {
        .object([
            "id": .from(r.id?.uuidString.lowercased()),
            "title": .string(r.title),
            "summary": .string(r.summary),
            "servings": .from(r.servings),
            "prepMinutes": .from(r.prepMinutes),
            "cookMinutes": .from(r.cookMinutes),
            "sourceURL": .from(r.sourceURL),
            "sourceName": .from(r.sourceName),
            "notes": .string(r.notes),
            "nutrition": .string(r.nutrition),
            "rating": .from(r.rating),
            "isFavorite": .bool(r.isFavorite),
            "tags": .array(r.tags.map { .object(["name": .string($0.name), "color": .string($0.color)]) }),
            "folders": .array(r.folders.map(JSONValue.string)),
            "ingredientsText": .string(r.ingredientsText),
            "stepsText": .string(r.stepsText),
            "createdAt": r.createdAt.map { .number(($0.timeIntervalSince1970 * 1000).rounded()) } ?? .null,
            "photoCount": .from(r.photos.count),
        ])
    }

    func runFormat(_ file: String) throws {
        let cases = try load(file)["cases"]!.array!
        XCTAssertFalse(cases.isEmpty, file)
        for c in cases {
            let name = c["name"]!.string!
            let path = c["file"]!.string!
            let fileName = (path as NSString).lastPathComponent
            let expected = c["expected"]!
            let plan = try ArchiveImporter.plan(fileName: fileName, data: try fixture(path))
            XCTAssertEqual(plan.format.rawValue, expected["format"]!.string, name)
            XCTAssertEqual(plan.container.rawValue, expected["container"]!.string, name)
            var recipes: [String: JSONValue] = [:]
            var errors: [String] = []
            for unit in plan.units {
                for outcome in unit.read() {
                    switch outcome {
                    case .recipe(let r): recipes[r.id?.uuidString.lowercased() ?? "nil"] = Self.json(r)
                    case .failure(let e): errors.append(e)
                    }
                }
            }
            let want = expected["recipes"]!.array!
            XCTAssertEqual(recipes.count, want.count, "\(name): recipes \(recipes.keys.sorted())")
            for w in want {
                let id = w["id"]!.string!
                guard let got = recipes[id] else { XCTFail("\(name): missing \(id)"); continue }
                for (key, value) in w.object! where got[key] != value {
                    XCTFail("\(name) \(id).\(key): \(got[key]?.canon ?? "nothing") ≠ \(value.canon)")
                }
                XCTAssertEqual(Set(got.object!.keys), Set(w.object!.keys), "\(name) \(id)")
            }
            XCTAssertEqual(errors.sorted(), expected["errors"]!.array!.map { $0.string! }.sorted(), name)
        }
    }

    func testPaprika() throws { try runFormat("paprika.json") }
    func testMela() throws { try runFormat("mela.json") }
    func testRecipeKeeper() throws { try runFormat("recipekeeper.json") }
    func testSchemaOrgArchive() throws { try runFormat("schemaorg-archive.json") }
    func testMealie() throws { try runFormat("mealie.json") }

    // MARK: Others

    func testGzipRoundTrip() throws {
        let text = String(repeating: "Tortilla de patatas ", count: 2000)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("a.txt")
        try Data(text.utf8).write(to: file)
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/gzip")
        process.arguments = ["-k", file.path]
        try process.run()
        process.waitUntilExit()
        let gz = try Data(contentsOf: dir.appendingPathComponent("a.txt.gz"))
        XCTAssertEqual(String(decoding: try Gzip.decompress(gz), as: UTF8.self), text)
        XCTAssertThrowsError(try Gzip.decompress(gz, limit: 100))
        XCTAssertThrowsError(try Gzip.decompress(Data("no".utf8)))
    }

    func testUnknownThrows() {
        XCTAssertThrowsError(try ArchiveImporter.plan(fileName: "notes.txt", data: Data("hello".utf8)))
    }

    func testTolerantHTML() {
        let root = TolerantHTML.parse("<div class=a><img src=x/y.jpg itemprop=photo0/><p>Uno<p><b>Dos:</b></div><p>Tres &amp; más")
        let imgs = root.descendants { $0.name == "img" }
        XCTAssertEqual(imgs.first?.attribute("src"), "x/y.jpg")
        XCTAssertEqual(imgs.first?.attribute("itemprop"), "photo0")
        let ps = root.descendants { $0.name == "p" }
        XCTAssertEqual(ps.map(\.textContent), ["Uno", "Dos:", "Tres & más"])
        XCTAssertEqual(ps[1].textOutsideBold, "")
    }
}
