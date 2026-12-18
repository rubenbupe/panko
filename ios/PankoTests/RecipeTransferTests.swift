import XCTest
import PankoKit
@testable import Panko

/// Moving or copying recipes to another space (docs/ARCHITECTURE.md §5.10): the pure parts of `TransferPlan`.
final class RecipeTransferTests: XCTestCase {
    private func space(_ id: String, _ name: String, kind: String = "shared", role: String = "editor") -> SpaceInfo {
        SpaceInfo(["id": .string(id), "name": .string(name), "kind": .string(kind), "role": .string(role)])!
    }

    func testTargetsAreTheOtherWritableSpacesPersonalFirst() {
        let spaces = [
            space("s1", "Zeta book"), space("me", "Me", kind: "personal", role: "owner"),
            space("s2", "Alpha book", role: "owner"), space("s3", "Read only", role: "viewer"),
        ]
        XCTAssertEqual(TransferPlan.targets(from: "s1", spaces: spaces).map(\.id), ["me", "s2"])
        XCTAssertEqual(TransferPlan.targets(from: "me", spaces: spaces).map(\.id), ["s2", "s1"])
        // local-only recipes (no space) can't be moved
        XCTAssertEqual(TransferPlan.targets(from: nil, spaces: spaces).map(\.id), [])
        XCTAssertEqual(TransferPlan.targets(from: "s1", spaces: [space("s1", "Only")]).map(\.id), [])
    }

    func testCopiedValuesKeepTheContentButNotIdentityDatesOrState() {
        let folder = UUID(), tag = UUID()
        let values: [String: JSONValue] = [
            "title": "Tortilla", "summary": "Classic", "language": "es", "rating": 4, "isFavorite": true,
            "images": [["hash": "aa"]], "steps": [["name": .null, "items": [["text": "Beat", "imageHash": "bb"]]]],
            "video": ["url": "https://example.com/v"], "author": ["name": "Ana"],
            "createdAt": 1000, "deleted": true, "collectionIds": ["x"], "tagIds": ["y"],
        ]
        let copy = TransferPlan.copiedValues(values, collectionIDs: [folder], tagIDs: [tag], mode: .copy)
        XCTAssertEqual(copy["title"], "Tortilla")
        XCTAssertEqual(copy["rating"], 4)
        XCTAssertEqual(copy["isFavorite"], true)
        XCTAssertEqual(copy["language"], "es")
        XCTAssertEqual(copy["author"], values["author"])
        XCTAssertEqual(copy["video"], values["video"])
        XCTAssertEqual(copy["steps"], values["steps"])
        XCTAssertEqual(copy["collectionIds"], .array([.string(folder.uuidString.lowercased())]))
        XCTAssertEqual(copy["tagIds"], .array([.string(tag.uuidString.lowercased())]))
        XCTAssertNil(copy["createdAt"], "a copy is a new recipe")
        XCTAssertNil(copy["deleted"])
        XCTAssertNil(copy["id"])

        let moved = TransferPlan.copiedValues(values, collectionIDs: [], tagIDs: [], mode: .move)
        XCTAssertEqual(moved["createdAt"], 1000, "a move keeps when the recipe was added")
        XCTAssertEqual(moved["collectionIds"], .array([]))
    }

    func testBlobHashesCoverGalleryAndStepPhotosOnce() {
        let values: [String: JSONValue] = [
            "images": [["hash": "AA"], ["hash": "bb"], ["url": "https://x"]],
            "steps": [["items": [["text": "1", "imageHash": "cc"], ["text": "2"], ["text": "3", "imageHash": "aa"]]],
                      ["items": [["text": "4", "imageHash": "dd"]]]],
        ]
        XCTAssertEqual(TransferPlan.blobHashes(values), ["aa", "bb", "cc", "dd"])
        XCTAssertEqual(TransferPlan.blobHashes([:]), [])
    }

    func testFoldersAndTagsMatchByNameIgnoringCaseAccentsAndSpaces() {
        let a = UUID(), b = UUID(), c = UUID(), d = UUID(), e = UUID()
        let target1 = UUID(), target2 = UUID()
        let wanted: [TransferPlan.Named] = [
            .init(id: a, name: "Postres"), .init(id: b, name: " CAFÉ "), .init(id: c, name: "Cenas"),
            .init(id: d, name: "cenas"), .init(id: e, name: "  "),
        ]
        let target: [TransferPlan.Named] = [.init(id: target1, name: "postres"), .init(id: target2, name: "Cafe")]
        let (matched, missing) = TransferPlan.matchByName(wanted, target: target)
        XCTAssertEqual(matched, [a: target1, b: target2])
        // one record per missing name, blank names ignored
        XCTAssertEqual(missing.map(\.id), [c])

        let created = UUID()
        let map = TransferPlan.withCreated(wanted, matched: matched, missing: missing, created: [created])
        XCTAssertEqual(map, [a: target1, b: target2, c: created, d: created])
        XCTAssertEqual(TransferPlan.remap([d, UUID(), c, a], map), [created, target1])
    }

    func testMatchingIgnoresNothingButTheTargetList() {
        // deleted target folders are filtered by the caller; an empty target creates every name once
        let a = UUID()
        let (matched, missing) = TransferPlan.matchByName([.init(id: a, name: "Sopas")], target: [])
        XCTAssertTrue(matched.isEmpty)
        XCTAssertEqual(missing, [.init(id: a, name: "Sopas")])
    }

    func testLinkFailures() {
        let notFound = PankoAPIError(status: 404, code: "not_found", message: "")
        let forbidden = PankoAPIError(status: 403, code: "forbidden", message: "")
        let offline = PankoAPIError(status: 0, code: "network", message: "")
        let server = PankoAPIError(status: 500, code: "internal", message: "")
        XCTAssertFalse(TransferPlan.linkFailureIsFatal(notFound, photoOnDevice: false))
        XCTAssertTrue(TransferPlan.linkFailureIsFatal(forbidden, photoOnDevice: true))
        XCTAssertFalse(TransferPlan.linkFailureIsFatal(offline, photoOnDevice: true))
        XCTAssertTrue(TransferPlan.linkFailureIsFatal(offline, photoOnDevice: false))
        XCTAssertTrue(TransferPlan.linkFailureIsFatal(server, photoOnDevice: false))
        XCTAssertFalse(TransferPlan.linkFailureIsFatal(URLError(.notConnectedToInternet), photoOnDevice: true))
    }

    func testUUIDv7() {
        let date = Date(timeIntervalSince1970: 1_700_000_000.5)
        let id = TransferPlan.uuidv7(date).uuidString.lowercased()
        XCTAssertEqual(Array(id)[14], "7")
        XCTAssertTrue("89ab".contains(Array(id)[19]))
        let ms = UInt64(id.replacingOccurrences(of: "-", with: "").prefix(12), radix: 16)
        XCTAssertEqual(ms, UInt64(1_700_000_000_500))
        XCTAssertNotEqual(TransferPlan.uuidv7(date), TransferPlan.uuidv7(date))
    }
}
