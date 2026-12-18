import Foundation
import XCTest

/// The app's string catalogs (ios/**/*.xcstrings) have every UI language of shared/data/languages.json, translated,
/// with matching format specifiers and plural categories: ios/tools/check_translations.py (docs/I18N.md).
final class TranslationCatalogTests: XCTestCase {
    static let ios = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    static let script = ios.appendingPathComponent("tools/check_translations.py")

    private func run(_ arguments: [String]) throws -> (status: Int32, output: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = ["python3", Self.script.path] + arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        try process.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return (process.terminationStatus, String(decoding: data, as: UTF8.self))
    }

    func testEveryCatalogIsFullyTranslated() throws {
        let result = try run([])
        XCTAssertEqual(result.status, 0, result.output)
    }

    func testTheCheckCatchesGaps() throws {
        // a copy of the share extension's catalog with one translation removed, one left "new" and a wrong format
        let source = Self.ios.appendingPathComponent("PankoShare/Localizable.xcstrings")
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: source)) as? [String: Any])
        var strings = try XCTUnwrap(json["strings"] as? [String: Any])
        let keys = strings.keys.sorted()
        XCTAssertGreaterThanOrEqual(keys.count, 2)
        var first = try XCTUnwrap(strings[keys[0]] as? [String: Any])
        var locs = try XCTUnwrap(first["localizations"] as? [String: Any])
        locs.removeValue(forKey: "en")
        first["localizations"] = locs
        strings[keys[0]] = first
        strings["Receta de %@"] = ["localizations": ["en": ["stringUnit": ["state": "needs_review", "value": "Recipe by %lld"]]]]
        json["strings"] = strings
        let broken = FileManager.default.temporaryDirectory.appendingPathComponent("broken-\(UUID().uuidString).xcstrings")
        try JSONSerialization.data(withJSONObject: json).write(to: broken)
        defer { try? FileManager.default.removeItem(at: broken) }

        let result = try run([broken.path])
        XCTAssertEqual(result.status, 1)
        XCTAssertTrue(result.output.contains("missing en"), result.output)
        XCTAssertTrue(result.output.contains("is 'needs_review'"), result.output)
        XCTAssertTrue(result.output.contains("format"), result.output)
    }
}
