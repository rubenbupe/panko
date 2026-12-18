import XCTest
@testable import PankoKit

final class PankoArchiveTests: XCTestCase {
    func testCRC32() {
        XCTAssertEqual(ZipWriter.crc32(Data("123456789".utf8)), 0xCBF4_3926)
    }

    func testRoundTrip() throws {
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3])
        let hash = String(repeating: "b", count: 64)
        let doc = Data(String(repeating: #"{"format":"panko.export","version":1,"records":{}}"#, count: 20).utf8)
        let zip = PankoArchive.pack(document: doc, photos: [(hash, jpeg), (hash, jpeg)])
        XCTAssertTrue(ZipReader.isZip(zip))
        XCTAssertEqual(try ZipReader(data: zip).entries.map(\.name), ["manifest.json", "panko.json", "photos/\(hash).jpg"])
        let contents = try PankoArchive.unpack(zip)
        XCTAssertTrue(contents.isArchive)
        XCTAssertEqual(contents.document, doc)
        XCTAssertEqual(contents.photos, [hash: jpeg])
    }

    func testPlainDocument() throws {
        let doc = Data(#"{"format":"panko.recipe","recipe":{"title":"x"}}"#.utf8)
        let contents = try PankoArchive.unpack(doc)
        XCTAssertFalse(contents.isArchive)
        XCTAssertEqual(contents.document, doc)
    }

    func testZipWithoutDocument() throws {
        var w = ZipWriter()
        w.add("manifest.json", Data(#"{"format":"panko-archive","version":1}"#.utf8), compress: false)
        w.add("other.json", Data("{}".utf8), compress: false)
        XCTAssertThrowsError(try PankoArchive.unpack(w.finish()))
    }

    func testZipWithoutManifest() throws {
        var w = ZipWriter()
        w.add("panko.json", Data(#"{"format":"panko.export","version":1}"#.utf8), compress: false)
        XCTAssertThrowsError(try PankoArchive.unpack(w.finish()))
    }

    func testManifest() throws {
        let zip = PankoArchive.pack(document: Data("{}".utf8), photos: [], date: Date(timeIntervalSince1970: 1_765_000_000))
        let reader = try ZipReader(data: zip)
        let entry = try XCTUnwrap(reader.entries.first { $0.name == "manifest.json" })
        let manifest = try XCTUnwrap(try JSONSerialization.jsonObject(with: reader.extract(entry)) as? [String: Any])
        XCTAssertEqual(Set(manifest.keys), ["format", "version", "createdAt", "app", "platform"])
        XCTAssertEqual(manifest["format"] as? String, "panko-archive")
        XCTAssertEqual(manifest["version"] as? Int, 1)
        XCTAssertEqual(manifest["createdAt"] as? Int, 1_765_000_000_000)
        XCTAssertEqual(manifest["app"] as? String, "panko")
        XCTAssertEqual(manifest["platform"] as? String, "ios")
    }
}
