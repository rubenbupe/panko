import XCTest
@testable import PankoKit

final class ShareInboxTests: XCTestCase {
    private var root: URL!
    private var out: URL!

    override func setUpWithError() throws {
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("ShareInboxTests-\(UUID().uuidString)")
        root = base.appendingPathComponent("inbox")
        out = base.appendingPathComponent("out")
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root.deletingLastPathComponent())
    }

    func testTokensAreLowercaseUUIDs() {
        let token = ShareInbox.newToken()
        XCTAssertTrue(ShareInbox.isValidToken(token))
        XCTAssertFalse(ShareInbox.isValidToken(token.uppercased()))
        XCTAssertFalse(ShareInbox.isValidToken("../../Library"))
        XCTAssertFalse(ShareInbox.isValidToken(""))
        XCTAssertFalse(ShareInbox.isValidToken(token + "/x"))
    }

    func testImportURL() {
        let url = ShareInbox.importURL(token: "0b9f6a3e-2c1d-4e5f-8a7b-9c0d1e2f3a4b")
        XCTAssertEqual(url.absoluteString, "panko://import?file=0b9f6a3e-2c1d-4e5f-8a7b-9c0d1e2f3a4b")
    }

    func testSafeFileName() {
        XCTAssertEqual(ShareInbox.safeFileName("Tarta de queso.pdf"), "Tarta de queso.pdf")
        XCTAssertEqual(ShareInbox.safeFileName("../../etc/passwd"), "passwd")
        XCTAssertEqual(ShareInbox.safeFileName("a\\b\\c.jpg"), "c.jpg")
        XCTAssertEqual(ShareInbox.safeFileName(".hidden.panko"), "hidden.panko")
        XCTAssertEqual(ShareInbox.safeFileName(""), "shared")
        XCTAssertEqual(ShareInbox.safeFileName("...", fallbackExtension: "txt"), "shared.txt")
        XCTAssertEqual(ShareInbox.safeFileName("IMG_0001", fallbackExtension: "heic"), "IMG_0001.heic")
        XCTAssertEqual(ShareInbox.safeFileName("li\nne:s.txt"), "lines.txt")
        XCTAssertEqual(ShareInbox.safeFileName(String(repeating: "x", count: 300) + ".pdf").count, 104)
    }

    func testDepositAndTakeRoundTrip() throws {
        let source = root.deletingLastPathComponent().appendingPathComponent("src.pdf")
        try FileManager.default.createDirectory(at: source.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("pdf".utf8).write(to: source)
        let token = try ShareInbox.deposit([
            .init(name: "photo.jpg", source: .data(Data([1, 2, 3]))),
            .init(name: "photo.jpg", source: .data(Data([4]))),
            .init(name: "../recipe.pdf", source: .file(source)),
        ], in: root)
        XCTAssertTrue(ShareInbox.isValidToken(token))

        let files = ShareInbox.take(token, from: root, to: out)
        XCTAssertEqual(files.map(\.lastPathComponent), ["photo-2.jpg", "photo.jpg", "recipe.pdf"])
        XCTAssertEqual(try Data(contentsOf: files[1]), Data([1, 2, 3]))
        XCTAssertTrue(files.allSatisfy { $0.path.hasPrefix(out.path) })
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appendingPathComponent(token).path))
        // A token is used once.
        XCTAssertEqual(ShareInbox.take(token, from: root, to: out), [])
    }

    func testTakeRejectsInvalidAndUnknownTokens() throws {
        XCTAssertEqual(ShareInbox.take("..", from: root, to: out), [])
        XCTAssertEqual(ShareInbox.take(ShareInbox.newToken(), from: root, to: out), [])
        XCTAssertThrowsError(try ShareInbox.deposit([], in: root))
    }

    func testPurgeRemovesOldFolders() throws {
        let token = try ShareInbox.deposit([.init(name: "a.txt", source: .data(Data("hi".utf8)))], in: root)
        ShareInbox.purge(in: root, now: Date())
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent(token).path))
        ShareInbox.purge(in: root, now: Date().addingTimeInterval(ShareInbox.maxAge + 60))
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appendingPathComponent(token).path))
    }
}
