import XCTest
@testable import PankoKit

final class DiscoveryTests: XCTestCase {
    func testFeedLinks() {
        let html = """
        <html><head>
        <link rel="stylesheet" href="/a.css">
        <link rel="alternate" type="application/rss+xml" title="Blog &raquo; Feed" href="https://blog.example/feed/" />
        <link rel='alternate' type='application/rss+xml' title='Comentarios' href='https://blog.example/comments/feed/'>
        <link type="application/atom+xml" rel="alternate" href="/atom.xml?a=1&amp;b=2">
        </head></html>
        """
        let links = FeedDiscovery.feedLinks(in: html, base: URL(string: "https://blog.example/receta/x")!)
        XCTAssertEqual(links.map(\.absoluteString), ["https://blog.example/feed/", "https://blog.example/atom.xml?a=1&b=2"])
    }

    func testNormalizedURL() {
        XCTAssertEqual(FeedDiscovery.normalizedURL(" directoalpaladar.com ")?.absoluteString, "https://directoalpaladar.com")
        XCTAssertNil(FeedDiscovery.normalizedURL(""))
    }

    func testOCRCleanerJoinsWrappedLines() {
        let lines = ["Bizcocho de yogur", "Ingredientes", "3 huevos", "sal", "Preparación", "1. Bate los huevos con el azúcar hasta que",
                     "blanqueen y doblen su volumen.", "2. Añade el yogur."]
        let text = OCRTextCleaner.clean(lines)
        XCTAssertEqual(text, "Bizcocho de yogur\nIngredientes\n3 huevos\nsal\nPreparación\n1. Bate los huevos con el azúcar hasta que blanqueen y doblen su volumen.\n2. Añade el yogur.")
        let parsed = TextRecipeParser.parse(text)
        XCTAssertEqual(parsed.title, "Bizcocho de yogur")
        XCTAssertEqual(parsed.ingredientsText, "3 huevos\nsal")
        XCTAssertEqual(parsed.stepsText.components(separatedBy: "\n").count, 2)
    }
}

final class MicrodataTests: XCTestCase {
    func testJetpackMicrodataRecipe() throws {
        let html = """
        <html><head><meta property="og:image" content="https://cdn.example/pierogi.jpg?fit=1200%2C800&#038;q=89" /></head><body>
        <div class="hrecipe h-recipe jetpack-recipe" itemscope itemtype="https://schema.org/Recipe"><h3 class="p-name" itemprop="name">Skillet Pierogi with Mushrooms</h3>
        <ul><li class="jetpack-recipe-servings" itemprop="recipeYield"><strong>Servings: </strong>3 to 4</li><li>
        <time itemprop="totalTime" datetime="P0DT0H20M0S"><strong>Time:</strong> <span class="time">20 minutes</span></time></li></ul>
        <div class="jetpack-recipe-content"></p>
        <p><div class="jetpack-recipe-notes">Look for smaller pierogi.</div></p>
        <p><div class="jetpack-recipe-ingredients"><ul><li class="ingredient" itemprop="recipeIngredient">1 tablespoon butter</li><li class="ingredient" itemprop="recipeIngredient">8 ounces sliced mushrooms</li></ul></div></p>
        <p><div class="jetpack-recipe-directions e-instructions"><strong>Start:</strong> Heat a skillet.</p>
        <p><strong>Finish:</strong> Serve with sour cream.</p>
        <p></div></p></div></body></html>
        """
        let r = try RecipeImporter.parse(html: html, url: URL(string: "https://www.smittenkitchen.com/2026/10/x/")!)
        XCTAssertEqual(r.title, "Skillet Pierogi with Mushrooms")
        XCTAssertEqual(r.servings, 3)
        XCTAssertEqual(r.prepMinutes + r.cookMinutes, 20)
        XCTAssertEqual(r.ingredientsText, "1 tablespoon butter\n8 ounces sliced mushrooms")
        XCTAssertEqual(r.stepsText, "Start: Heat a skillet.\nFinish: Serve with sour cream.")
        XCTAssertEqual(r.notes, "Look for smaller pierogi.")
        XCTAssertEqual(r.imageURL?.absoluteString, "https://cdn.example/pierogi.jpg?fit=1200%2C800&q=89")
        XCTAssertEqual(r.sourceName, "smittenkitchen.com")
    }

    func testUnquotedScriptTypeAndCommentedJSON() throws {
        let unquoted = #"<script type=application/ld+json class=yoast>{"@type":"Recipe","name":"Setas rellenas","recipeIngredient":["setas"]}</script>"#
        XCTAssertEqual(try RecipeImporter.parse(html: unquoted, url: URL(string: "https://a.com/r")!).title, "Setas rellenas")
        let commented = """
        <script type="application/ld+json">{
        	//   * las URLs deben ser absolutas
        	"@context": "https://schema.org/",
        	"@type": "Recipe",
        	"name": "Vieiras al horno",
        	"recipeIngredient": ["4 vieiras", "sal",],
        }</script>
        """
        let r = try RecipeImporter.parse(html: commented, url: URL(string: "https://javirecetas.com/vieiras/")!)
        XCTAssertEqual(r.title, "Vieiras al horno")
        XCTAssertEqual(r.ingredientsText, "4 vieiras\nsal")
    }

    func testPageWithoutRecipeStillThrows() {
        let html = #"<html><head><meta property="og:image" content="https://a.com/x.jpg"></head><body><p>Noticias</p></body></html>"#
        XCTAssertThrowsError(try RecipeImporter.parse(html: html, url: URL(string: "https://a.com/n")!))
    }
}
