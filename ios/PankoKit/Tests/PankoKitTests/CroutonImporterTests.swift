import XCTest
@testable import PankoKit

/// Validates the Crouton importer against `shared/vectors/crouton.json` (same vectors as Android).
final class CroutonImporterTests: XCTestCase {
    static let vectors = SharedFixtureTests.fixtures.deletingLastPathComponent().appendingPathComponent("vectors")

    func testVectors() throws {
        let file = try JSONSerialization.jsonObject(with: Data(contentsOf: Self.vectors.appendingPathComponent("crouton.json"))) as! [String: Any]
        let cases = file["cases"] as! [[String: Any]]
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            let name = c["name"] as! String
            let input = try JSONSerialization.data(withJSONObject: c["input"]!)
            let r = try CroutonImporter.parse(input)
            let e = c["expected"] as! [String: Any]
            XCTAssertEqual(r.id?.uuidString.lowercased(), e["id"] as? String, name)
            XCTAssertEqual(r.title, e["title"] as? String, name)
            XCTAssertEqual(r.servings, e["servings"] as? Int, name)
            XCTAssertEqual(r.prepMinutes, e["prepMinutes"] as? Int, name)
            XCTAssertEqual(r.cookMinutes, e["cookMinutes"] as? Int, name)
            XCTAssertEqual(r.sourceURL, e["sourceURL"] as? String, name)
            XCTAssertEqual(r.sourceName, e["sourceName"] as? String, name)
            XCTAssertEqual(r.notes, e["notes"] as? String, name)
            XCTAssertEqual(r.nutrition, e["nutrition"] as? String, name)
            XCTAssertEqual(r.isFavorite, e["isFavorite"] as? Bool, name)
            let tags = (e["tags"] as! [[String: String]]).map { ArchiveRecipe.Tag(name: $0["name"]!, color: $0["color"]!) }
            XCTAssertEqual(r.tags, tags, name)
            XCTAssertEqual(r.ingredientsText, e["ingredientsText"] as? String, name)
            XCTAssertEqual(r.stepsText, e["stepsText"] as? String, name)
            XCTAssertEqual(r.imagesBase64.count, e["imageCount"] as? Int, name)
        }
    }

    func testTagColors() {
        XCTAssertEqual(ImportRules.tagColor(hex: "#3398EE"), "blue")
        XCTAssertEqual(ImportRules.tagColor(hex: "#8E8E93"), "gray")
        XCTAssertEqual(ImportRules.tagColor(hex: "nope"), "blue")
        XCTAssertEqual(ImportRules.tagColor(hex: "#FF0008"), "red") // normalized negative hue (~358°)
    }

    func testNormalized() {
        XCTAssertEqual(ImportRules.normalized("  Albóndigas  en\nSALSA "), "albondigas en salsa")
    }

    /// Real zip made with /usr/bin/zip (deflate) to test the reader.
    func testZipReader() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let text = String(repeating: "Albóndigas en salsa ", count: 500)
        try Data(text.utf8).write(to: dir.appendingPathComponent("a.crumb"))
        try Data("x".utf8).write(to: dir.appendingPathComponent("b.txt"))
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/zip")
        process.currentDirectoryURL = dir
        process.arguments = ["-q", "t.zip", "a.crumb", "b.txt"]
        try process.run()
        process.waitUntilExit()
        let zip = try ZipReader(url: dir.appendingPathComponent("t.zip"))
        XCTAssertEqual(zip.entries.map(\.name), ["a.crumb", "b.txt"])
        XCTAssertEqual(String(decoding: try zip.extract(zip.entries[0]), as: UTF8.self), text)
        XCTAssertEqual(String(decoding: try zip.extract(zip.entries[1]), as: UTF8.self), "x")
    }
}
