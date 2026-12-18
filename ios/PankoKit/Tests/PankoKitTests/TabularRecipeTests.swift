import XCTest
@testable import PankoKit

final class TabularRecipeTests: XCTestCase {
    let tortillaIngredients = [
        "600 g de patatas (mejor monalisa)", "1 cebolla grande", "6 huevos",
        "250 ml de aceite de oliva virgen extra", "Sal al gusto",
    ]
    let tortillaSteps = [
        "Pela y corta las patatas en láminas finas y la cebolla en juliana.",
        "Pocha las patatas y la cebolla en el aceite a fuego medio durante 20 minutos.",
        "Escurre el aceite y mezcla con los huevos batidos y la sal.",
        "Cuaja la tortilla 3 min por cada lado.",
    ]

    func testMatcherReturnsIndices() {
        XCTAssertEqual(StepIngredientMatcher.indices(in: tortillaSteps[2], from: tortillaIngredients), [2, 3, 4])
        XCTAssertEqual(StepIngredientMatcher.ingredients(in: tortillaSteps[0], from: tortillaIngredients),
                       ["600 g de patatas (mejor monalisa)", "1 cebolla grande"])
    }

    func testTortillaIsAChainOfMergedGroups() {
        let t = TabularRecipe.build(ingredients: tortillaIngredients, steps: tortillaSteps)
        XCTAssertEqual(t.rows.map(\.ingredient), [0, 1, 3, 2, 4]) // patatas, cebolla, aceite, huevos, sal
        XCTAssertEqual(t.rows.map(\.leaderEnd), [0, 0, 1, 2, 2])
        XCTAssertEqual(t.columnCount, 4)
        XCTAssertEqual(t.blocks.map(\.rows), [0...1, 0...2, 0...4, 0...4])
        XCTAssertEqual(t.blocks.map(\.columns), [1...1, 2...2, 3...3, 4...4])
        XCTAssertEqual(t.unused, [])
        XCTAssertEqual(t.unanchoredSteps, [])
        // "Cuaja la tortilla" doesn't mention ingredients: it continues the previous step.
        XCTAssertEqual(t.steps[3].mentioned, [])
    }

    func testParallelBranchesStackInTheSameColumn() {
        let ingredients = ["3 huevos", "100 g de azúcar", "Para la masa:", "200 g de harina", "1 sobre de levadura",
                           "Mantequilla para el molde"]
        let steps = [
            "Precalienta el horno a 180 °C.",
            "Bate los huevos con el azúcar.",
            "Tamiza la harina con la levadura.",
            "Mezcla los huevos con la harina.",
            "Hornea 30 minutos.",
        ]
        let t = TabularRecipe.build(ingredients: ingredients, steps: steps)
        XCTAssertEqual(t.unanchoredSteps, [0])
        XCTAssertEqual(t.rows.map(\.ingredient), [0, 1, 3, 4])
        XCTAssertEqual(t.unused, [5]) // the section doesn't count as an ingredient
        XCTAssertEqual(t.columnCount, 3)
        XCTAssertEqual(t.block(forStep: 1), .init(step: 1, rows: 0...1, columns: 1...1))
        XCTAssertEqual(t.block(forStep: 2), .init(step: 2, rows: 2...3, columns: 1...1))
        XCTAssertEqual(t.block(forStep: 3), .init(step: 3, rows: 0...3, columns: 2...2))
        XCTAssertEqual(t.block(forStep: 4), .init(step: 4, rows: 0...3, columns: 3...3))
        XCTAssertNil(t.block(forStep: 0))
    }

    func testShallowGroupStretchesUntilItsParent() {
        // The sauce (step 3) joins the pasta at the end, which already has two steps: its block stretches to the right.
        let ingredients = ["Espaguetis", "Agua", "Tomate", "Albahaca"]
        let steps = [
            "Hierve el agua.",
            "Cuece los espaguetis en el agua 9 minutos.",
            "Tritura el tomate con la albahaca.",
            "Mezcla los espaguetis con el tomate.",
        ]
        let t = TabularRecipe.build(ingredients: ingredients, steps: steps)
        XCTAssertEqual(t.rows.map(\.ingredient), [1, 0, 2, 3])
        XCTAssertEqual(t.block(forStep: 2)?.columns, 1...2)
        XCTAssertEqual(t.block(forStep: 3)?.columns, 3...3)
        XCTAssertEqual(t.rows.first { $0.ingredient == 0 }?.leaderEnd, 1) // spaghetti enters at step 2 (column 2)
    }

    func testAddingVerbJoinsThePreviousStep() {
        let ingredients = ["1 cebolla", "2 dientes de ajo", "1 cda de curry en polvo", "1 lata de garbanzos (400 g)",
                           "400 ml de leche de coco", "2 tazas de espinacas frescas", "Sal"]
        let steps = [
            "Sofríe la cebolla y el ajo picados 5 minutos.",
            "Añade el curry y tuesta 30 segundos.",
            "Incorpora los garbanzos y la leche de coco y cuece 10 minutos.",
            "Añade las espinacas al final y rectifica de sal.",
        ]
        let t = TabularRecipe.build(ingredients: ingredients, steps: steps)
        XCTAssertEqual(t.rows.map(\.ingredient), [0, 1, 2, 3, 4, 5, 6])
        XCTAssertEqual(t.blocks.map(\.rows), [0...1, 0...2, 0...4, 0...6])
        XCTAssertEqual(t.blocks.map(\.columns), [1...1, 2...2, 3...3, 4...4])
        // Without an "add" verb, two parallel preparations stay separate (see testParallelBranches…).
        XCTAssertFalse(TabularRecipe.addsToPrevious("Tamiza la harina con la levadura."))
    }

    func testSectionsAndEmptyRecipes() {
        let t = TabularRecipe.build(ingredients: [], steps: ["Para el relleno:", "Mezcla todo."])
        XCTAssertEqual(t.steps.count, 1)
        XCTAssertEqual(t.steps[0].section, "Para el relleno")
        XCTAssertEqual(t.unanchoredSteps, [0])
        XCTAssertEqual(t.columnCount, 0)
        XCTAssertTrue(t.rows.isEmpty)

        let none = TabularRecipe.build(ingredients: ["Sal"], steps: [])
        XCTAssertEqual(none.unused, [0])
        XCTAssertTrue(none.blocks.isEmpty)
    }

    func testSummary() {
        XCTAssertEqual(TabularRecipe.summary("Cuaja la tortilla."), "Cuaja la tortilla.")
        XCTAssertEqual(TabularRecipe.summary("Bate los huevos. Añade la sal."), "Bate los huevos…")
        XCTAssertEqual(TabularRecipe.summary("Pocha las patatas y la cebolla en el aceite a fuego medio durante 20 minutos",
                                             maxLength: 30), "Pocha las patatas y la…")
    }
}
