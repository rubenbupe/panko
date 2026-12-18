import XCTest
import UIKit
import PDFKit
import PankoKit
@testable import Panko

/// Recipe PDF (docs/RECIPE-PDF.md): A4 pages, every section present, a new page per recipe, steps never split.
/// Set `TEST_RUNNER_RECIPE_PDF_OUT=<folder>` when running the tests to also get the PDF and a PNG of page 1.
@MainActor
final class RecipePDFTests: XCTestCase {
    /// The sample recipe shared by the three platforms' renders (docs/RECIPE-PDF.md).
    static func sample() -> Recipe {
        let r = Recipe(title: "Spanish omelette with caramelised onion")
        r.summary = "The classic: juicy inside, with the potatoes slowly confited in olive oil."
        r.sourceURL = "https://www.example.com/recipes/spanish-omelette"
        r.servings = 4
        r.prepMinutes = 15
        r.cookMinutes = 30
        r.rating = 4
        r.ingredientsText = """
        6 eggs
        700 g potatoes, thinly sliced
        1 medium onion
        250 ml extra virgin olive oil
        To serve:
        1 tsp flaky salt
        2 tbsp chopped parsley
        """
        r.stepsText = """
        Potatoes:
        Peel the potatoes and slice them thinly. Slice the onion into thin half-moons.
        Heat the oil in a deep frying pan over medium heat and confit the potatoes and onion for 20 minutes, until tender but not browned.
        Drain well, keeping the oil for later, and season with salt.
        Setting:
        Beat the eggs in a large bowl, add the potatoes and let them rest for 5 minutes so they soak up the egg.
        Pour into a hot non-stick pan with a spoonful of the oil, cook for 3 minutes, flip with a plate and cook 2 minutes more.
        """
        r.notes = "Even better the next day. For a runnier centre, cut the second side to 1 minute."
        r.nutrition = "Calories: 320 kcal\nFat: 18 g\nProtein: 12 g\nCarbohydrates: 22 g"
        r.imageData = samplePhoto()
        return r
    }

    /// A plate on a warm background, drawn here so the test needs no binary fixture.
    static func samplePhoto() -> Data {
        let size = CGSize(width: 1200, height: 900)
        return UIGraphicsImageRenderer(size: size).jpegData(withCompressionQuality: 0.85) { ctx in
            UIColor(red: 0.78, green: 0.66, blue: 0.5, alpha: 1).setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            UIColor(red: 0.96, green: 0.95, blue: 0.93, alpha: 1).setFill()
            ctx.cgContext.fillEllipse(in: CGRect(x: 250, y: 130, width: 700, height: 700))
            UIColor(red: 0.93, green: 0.7, blue: 0.28, alpha: 1).setFill()
            ctx.cgContext.fillEllipse(in: CGRect(x: 370, y: 250, width: 460, height: 460))
            UIColor(red: 0.47, green: 0.59, blue: 0.31, alpha: 1).setFill()
            ctx.cgContext.fillEllipse(in: CGRect(x: 1000, y: 80, width: 150, height: 150))
        }
    }

    private func render(_ recipes: [Recipe]) -> Data {
        let contents = recipes.map { RecipePDFContent($0).loadingImages() }
        // A fixed accent (the default, apricot) so the render compares with the other platforms'.
        let accent = AppAccent.apricot.uiColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        return RecipePDFRenderer(title: recipes[0].title, accent: accent).data(for: contents)
    }

    func testSampleIsA4WithEverySection() throws {
        let data = render([Self.sample()])
        let doc = try XCTUnwrap(PDFDocument(data: data))
        XCTAssertLessThanOrEqual(doc.pageCount, 2)
        let bounds = try XCTUnwrap(doc.page(at: 0)).bounds(for: .mediaBox)
        XCTAssertEqual(bounds.width, 595.28, accuracy: 0.5)
        XCTAssertEqual(bounds.height, 841.89, accuracy: 0.5)
        let text = doc.string ?? ""
        for expected in ["Spanish omelette", "example.com", "700 g potatoes", "To serve", "Setting", "Panko · 1", "320 kcal"] {
            XCTAssertTrue(text.contains(expected), expected)
        }
        try writeOutput(data, doc: doc)
    }

    func testEachRecipeStartsANewPage() throws {
        let one = try XCTUnwrap(PDFDocument(data: render([Self.sample()]))).pageCount
        let doc = try XCTUnwrap(PDFDocument(data: render([Self.sample(), Self.sample()])))
        XCTAssertEqual(doc.pageCount, one * 2)
        XCTAssertTrue(doc.page(at: one)?.string?.contains("Spanish omelette") == true)
        XCTAssertTrue(doc.page(at: one)?.string?.contains("Panko · \(one + 1)") == true)
    }

    func testLongRecipeNeverSplitsAStep() throws {
        let r = Self.sample()
        r.stepsText = (1...40).map { "Batch \($0) stir gently and keep cooking over a low heat until everything is evenly combined and glossy." }
            .joined(separator: "\n")
        let doc = try XCTUnwrap(PDFDocument(data: render([r])))
        XCTAssertGreaterThan(doc.pageCount, 1)
        // Each step's text stays on a single page.
        for n in 1...40 {
            let pages = (0..<doc.pageCount).filter { doc.page(at: $0)?.string?.contains("Batch \(n) stir gently") == true }
            XCTAssertEqual(pages.count, 1, "step \(n)")
        }
    }

    private func writeOutput(_ data: Data, doc: PDFDocument) throws {
        guard let folder = ProcessInfo.processInfo.environment["RECIPE_PDF_OUT"], !folder.isEmpty else { return }
        let dir = URL(fileURLWithPath: folder, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try data.write(to: dir.appendingPathComponent("ios.pdf"))
        let page = try XCTUnwrap(doc.page(at: 0))
        let image = page.thumbnail(of: CGSize(width: 595.28 * 2, height: 841.89 * 2), for: .mediaBox)
        try XCTUnwrap(image.pngData()).write(to: dir.appendingPathComponent("ios.png"))
    }
}
