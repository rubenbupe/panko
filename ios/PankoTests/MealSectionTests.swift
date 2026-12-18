import XCTest
import SwiftData
import PankoKit
@testable import Panko

/// Plan sections shared by the space (docs/ARCHITECTURE.md §4.5): the `mealSection` records behind rename, add,
/// delete and reorder, and how plan entries follow them.
@MainActor
final class MealSectionTests: XCTestCase {
    private var containers: [ModelContainer] = []

    private func store() -> ModelContext {
        let container = PankoStore.inMemory()
        containers.append(container)
        return container.mainContext
    }

    private func refs(_ context: ModelContext) -> [String] { PlanSections.current(in: context).map(\.ref) }

    func testUntouchedSpaceShowsTheBuiltInsWithoutRecords() throws {
        let context = store()
        XCTAssertEqual(refs(context), ["breakfast", "lunch", "dinner", "dessert", "snack"])
        XCTAssertEqual(try context.fetchCount(FetchDescriptor<MealSection>()), 0)
        XCTAssertEqual(PlanSections.current(in: context).map(\.name), Meal.allCases.map(\.planDisplayName))
    }

    func testRenameAddReorderAndDelete() throws {
        let context = store()
        let dinner = try XCTUnwrap(PlanSections.current(in: context).first { $0.ref == "dinner" })
        PlanSections.rename(dinner, to: "  Supper ", in: context)
        let record = try XCTUnwrap(try context.fetch(FetchDescriptor<MealSection>()).first)
        XCTAssertEqual(RecordCoding.id(record.id), MealSections.builtinId("dinner"))
        XCTAssertEqual(record.title, "Supper")
        XCTAssertEqual(PlanSections.current(in: context).first { $0.ref == "dinner" }?.name, "Supper")

        // Back to the default name: title nil (follows the language again).
        let renamed = try XCTUnwrap(PlanSections.current(in: context).first { $0.ref == "dinner" })
        PlanSections.rename(renamed, to: Meal.dinner.planDisplayName, in: context)
        XCTAssertNil(record.title)

        PlanSections.add("Brunch", in: context)
        PlanSections.add("   ", in: context)
        XCTAssertEqual(refs(context).count, 6)
        let brunch = try XCTUnwrap(PlanSections.current(in: context).last)
        XCTAssertEqual(brunch.name, "Brunch")
        XCTAssertNil(brunch.builtin)
        XCTAssertEqual(brunch.section.sortIndex, 5)

        var list = PlanSections.current(in: context)
        list.move(fromOffsets: [5], toOffset: 0)
        PlanSections.saveOrder(list, in: context)
        XCTAssertEqual(refs(context), [brunch.ref, "breakfast", "lunch", "dinner", "dessert", "snack"])

        // Deleting moves its entries to no section; entries elsewhere stay.
        let a = MealPlanEntry(day: "2026-12-10", meal: brunch.ref, title: "Tostadas", servings: 1, recipeID: nil, kind: .note)
        let b = MealPlanEntry(day: "2026-12-10", meal: "lunch", title: "Lentejas", servings: 1, recipeID: nil, kind: .note)
        context.insert(a)
        context.insert(b)
        try context.save()
        PlanSections.delete(try XCTUnwrap(PlanSections.current(in: context).first), in: context)
        XCTAssertEqual(refs(context), ["breakfast", "lunch", "dinner", "dessert", "snack"])
        XCTAssertNil(a.meal)
        XCTAssertFalse(a.trashed)
        XCTAssertEqual(b.meal, "lunch")

        // A deleted built-in is gone; an entry still pointing to it shows under no section.
        let dessert = try XCTUnwrap(PlanSections.current(in: context).first { $0.ref == "dessert" })
        PlanSections.delete(dessert, in: context)
        XCTAssertFalse(refs(context).contains("dessert"))
        XCTAssertNil(PlanSections.effective("dessert", in: PlanSections.current(in: context)))
    }

    func testRecordValues() {
        let section = MealSection(id: UUID(), title: "Merienda", sortIndex: 3)
        let wire = RecordFormat.wireValues(.mealSection, data: section.localData(), updatedAt: 10, deleted: false)
        XCTAssertEqual(wire["title"]?.string, "Merienda")
        XCTAssertEqual(wire["sortIndex"]?.int, 3)
        XCTAssertEqual(Set(wire.keys), ["title", "sortIndex", "deleted", "createdAt"])
        let builtin = MealSection(id: UUID(), title: nil, sortIndex: 0)
        XCTAssertEqual(RecordFormat.wireValues(.mealSection, data: builtin.localData(), updatedAt: 10, deleted: false)["title"], .null)

        // A plan entry keeps a custom section's id.
        let id = UUID().uuidString.lowercased()
        let entry = MealPlanEntry(day: "2026-12-10", meal: id, title: "x", servings: 1, recipeID: nil)
        XCTAssertEqual(RecordFormat.wireValues(.mealPlanEntry, data: entry.localData(), updatedAt: 10, deleted: false)["meal"]?.string, id)
        let copy = MealPlanEntry.makeEmpty()
        copy.applyLocal(RecordFormat.localData(.mealPlanEntry, values: ["meal": .string(id)]))
        XCTAssertEqual(copy.meal, id)
        copy.applyLocal(RecordFormat.localData(.mealPlanEntry, values: ["meal": .string("brunch")]))
        XCTAssertNil(copy.meal)
    }

    /// Siri and Shortcuts offer the space's sections: built-ins by key (also renamed), custom ones by id.
    func testShortcutsOfferTheSpacesSections() throws {
        let context = store()
        PlanSections.add("Brunch", in: context)
        let dinner = try XCTUnwrap(PlanSections.current(in: context).first { $0.ref == "dinner" })
        PlanSections.rename(dinner, to: "Supper", in: context)
        let snack = try XCTUnwrap(PlanSections.current(in: context).first { $0.ref == "snack" })
        PlanSections.delete(snack, in: context)

        let sections = PlanSections.current(in: context)
        let all = MealSectionEntity.all(in: sections)
        let brunch = try XCTUnwrap(all.first { $0.name == "Brunch" })
        XCTAssertEqual(all.map(\.id), ["breakfast", "lunch", "dinner", "dessert", brunch.id])
        XCTAssertTrue(MealSections.isValidRef(brunch.id))

        // Built-in keys still resolve (renamed or not); a deleted section or unknown id doesn't.
        let resolved = MealSectionEntity.resolve(["dinner", brunch.id.uppercased(), "snack", "brunch"], in: sections)
        XCTAssertEqual(resolved.map(\.id), ["dinner", brunch.id])
        XCTAssertEqual(resolved.first?.name, "Supper")
        XCTAssertEqual(MealSectionEntity.matching("brun", in: sections).map(\.id), [brunch.id])
    }
}
