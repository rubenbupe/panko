import XCTest
import SwiftData
@testable import Panko

/// The queries and caches that keep the main thread free at launch (see `RecipeLibrary`,
/// `SyncRecord.visibilityMismatch`, `RecipeImage.storedCover`).
@MainActor
final class LaunchPerformanceTests: XCTestCase {
    private var container: ModelContainer!
    private var context: ModelContext!

    override func setUp() async throws {
        container = PankoStore.inMemory()
        context = container.mainContext
    }

    @discardableResult
    private func recipe(_ title: String, space: String?, offSpace: Bool) -> Recipe {
        let r = Recipe(title: title)
        r.spaceID = space
        r.offSpace = offSpace
        context.insert(r)
        return r
    }

    /// Only the records whose `offSpace` disagrees with the active space come back.
    func testVisibilityMismatchFindsOnlyWrongFlags() throws {
        recipe("active, shown", space: "A", offSpace: false)
        let activeHidden = recipe("active, hidden", space: "A", offSpace: true)
        recipe("other, hidden", space: "B", offSpace: true)
        let otherShown = recipe("other, shown", space: "B", offSpace: false)
        recipe("local, shown", space: nil, offSpace: false)
        let localHidden = recipe("local, hidden", space: nil, offSpace: true)
        try context.save()

        let wrong = try context.fetch(Recipe.visibilityMismatch("A")).map(\.title).sorted()
        XCTAssertEqual(wrong, [activeHidden, localHidden, otherShown].map(\.title).sorted())

        // Without an active space everything is visible: only hidden records are wrong.
        let noSpace = try context.fetch(Recipe.visibilityMismatch(nil)).map(\.title).sorted()
        XCTAssertEqual(noSpace, ["active, hidden", "local, hidden", "other, hidden"])

        // The same query on another model.
        let tag = Tag(name: "t")
        tag.spaceID = "B"
        context.insert(tag)
        try context.save()
        XCTAssertEqual(try context.fetch(Tag.visibilityMismatch("A")).count, 1)
        XCTAssertEqual(try context.fetch(Tag.visibilityMismatch("B")).count, 0)
    }

    /// The library serves the visible recipes by title and refetches only after a save.
    func testRecipeLibraryRefreshesOnSave() throws {
        let library = RecipeLibrary.shared(context)
        recipe("Soup", space: nil, offSpace: false)
        recipe("Apple pie", space: nil, offSpace: false)
        recipe("Elsewhere", space: "B", offSpace: true)
        try context.save()
        XCTAssertEqual(library.recipes.map(\.title), ["Apple pie", "Soup"])

        let bread = recipe("Bread", space: nil, offSpace: false)
        try context.save()
        XCTAssertEqual(library.recipes.map(\.title), ["Apple pie", "Bread", "Soup"])

        bread.softDelete()
        try context.save()
        XCTAssertEqual(library.recipes.map(\.title), ["Apple pie", "Soup"])
    }

    func testFolderIndexTracksMembershipAndVisibility() throws {
        let library = RecipeLibrary.shared(context)
        let first = RecipeCollection(name: "Folder 10")
        let second = RecipeCollection(name: "Folder 2")
        let hidden = RecipeCollection(name: "Hidden")
        hidden.offSpace = true
        let tag = Tag(name: "Dinner")
        context.insert(second)
        context.insert(first)
        context.insert(hidden)
        context.insert(tag)
        let soup = recipe("Soup", space: nil, offSpace: false)
        soup.collectionIDs = [first.id, second.id]
        let pie = recipe("Apple pie", space: nil, offSpace: false)
        let other = recipe("Elsewhere", space: "B", offSpace: true)
        other.collectionIDs = [hidden.id]
        try context.save()

        XCTAssertEqual(library.folders.collections.map(\.name), ["Folder 10", "Folder 2"])
        XCTAssertEqual(library.folders.tags.map(\.name), ["Dinner"])
        XCTAssertEqual(library.folders.contents.unsorted.map(\.id), [pie.id])
        XCTAssertEqual(library.folders.contents.byFolder[first.id]?.map(\.id), [soup.id])
        XCTAssertEqual(library.folders.contents.byFolder[second.id]?.map(\.id), [soup.id])

        pie.collectionIDs = [first.id]
        soup.collectionIDs = [first.id]
        tag.softDelete()
        second.softDelete()
        try context.save()
        XCTAssertTrue(library.folders.tags.isEmpty)
        XCTAssertTrue(library.folders.contents.unsorted.isEmpty)
        XCTAssertNil(library.folders.contents.byFolder[second.id])
        XCTAssertEqual(library.folders.collections.map(\.id), [first.id])
        XCTAssertEqual(library.folders.contents.byFolder[first.id]?.map(\.id), [pie.id, soup.id])

        // Switching the active space flips visibility before the next library read.
        first.offSpace = true
        soup.offSpace = true
        pie.offSpace = true
        hidden.offSpace = false
        other.offSpace = false
        try context.save()
        XCTAssertEqual(library.folders.collections.map(\.id), [hidden.id])
        XCTAssertNil(library.folders.contents.byFolder[first.id])
        XCTAssertEqual(library.folders.contents.byFolder[hidden.id]?.map(\.id), [other.id])
    }

    func testPreparedGridResolvesOnlyVisibleRecentRecipesInOrder() async throws {
        let library = RecipeLibrary.shared(context)
        let a = recipe("Apple pie", space: nil, offSpace: false)
        let b = recipe("Bread", space: nil, offSpace: false)
        let hidden = recipe("Soup", space: "B", offSpace: true)
        a.lastViewedAt = Date(timeIntervalSince1970: 100)
        b.lastViewedAt = Date(timeIntervalSince1970: 200)
        a.imageHash = "cover"
        try context.save()
        await library.prepareForLaunch().value
        let entries = library.folders.contents.all
        XCTAssertEqual(entries.map(\.id), [a.id, b.id])
        XCTAssertEqual(entries.first?.imageHash, "cover")
        let viewed = RecentRecipes.list(entries, limit: 10, cooked: [hidden.id: Date()])
        XCTAssertEqual(library.resolveRecent(viewed.recipes).map(\.id), [b.id, a.id])
        let cooked = RecentRecipes.list(entries, limit: 1, cooked: [a.id: Date()])
        XCTAssertEqual(library.resolveRecent(cooked.recipes).map(\.id), [a.id])
    }

    func testSaveInvalidatesInFlightLaunchRead() async throws {
        let library = RecipeLibrary.shared(context)
        let a = recipe("Apple pie", space: nil, offSpace: false)
        try context.save()
        let read = library.prepareForLaunch()
        a.offSpace = true
        let b = recipe("Bread", space: nil, offSpace: false)
        try context.save()
        await read.value
        XCTAssertEqual(library.folders.contents.all.map(\.id), [b.id])
    }

    /// Cover bytes are read in a context of their own, and only while the cover is still the one asked for.
    func testStoredCoverMatchesHash() throws {
        let r = recipe("Photo", space: nil, offSpace: false)
        let bytes = Data([1, 2, 3, 4])
        r.imageData = bytes
        r.imageHash = "hash-1"
        try context.save()
        let id = r.id
        let container = container!
        let found = try XCTUnwrap(RecipeImage.storedCover(container, id: id, hash: "hash-1"))
        XCTAssertEqual(found, bytes)
        XCTAssertNil(RecipeImage.storedCover(container, id: id, hash: "another"))
    }
}
