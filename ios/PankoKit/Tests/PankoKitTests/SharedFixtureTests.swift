import XCTest
@testable import PankoKit

/// Validates PankoKit against the fixtures shared with Android (`shared/fixtures`).
final class SharedFixtureTests: XCTestCase {
    /// The fixtures expect Spanish unit names and decimal comma (cases with `locale` set their own);
    /// `swift test` runs with the host's language.
    override func setUp() {
        super.setUp()
        PankoLanguage.override = "es"
    }

    override func tearDown() {
        PankoLanguage.override = nil
        super.tearDown()
    }

    static let fixtures = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // PankoKitTests
        .deletingLastPathComponent() // Tests
        .deletingLastPathComponent() // PankoKit
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // repo
        .appendingPathComponent("shared/fixtures")

    func load(_ name: String) throws -> Any {
        let data = try Data(contentsOf: Self.fixtures.appendingPathComponent(name))
        return try JSONSerialization.jsonObject(with: data)
    }

    func double(_ any: Any?) -> Double? { (any as? NSNumber)?.doubleValue }

    /// A fixture and its per-language extensions: shared/fixtures/<name> plus every shared/fixtures/lang/<code>/<name>
    /// (same shape; its cases default to `lang: <code>`). Documents ({ cases, … }) are listed (as core/test/helpers.ts).
    func fixtureDocs(_ name: String) throws -> [Any] {
        var docs: [Any] = [try load(name)]
        let dir = Self.fixtures.appendingPathComponent("lang")
        let codes = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).sorted()
        for code in codes {
            let file = dir.appendingPathComponent(code).appendingPathComponent(name)
            guard FileManager.default.fileExists(atPath: file.path) else { continue }
            let doc = try JSONSerialization.jsonObject(with: Data(contentsOf: file))
            func withLang(_ cases: [Any]) -> [Any] {
                cases.map { c in
                    guard var d = c as? [String: Any] else { return c }
                    if d["lang"] == nil { d["lang"] = code }
                    return d
                }
            }
            if let array = doc as? [Any] {
                docs.append(withLang(array))
            } else if var d = doc as? [String: Any] {
                d["cases"] = withLang(d["cases"] as? [Any] ?? [])
                docs.append(d)
            }
        }
        return docs
    }

    /// Every case of an array fixture, with its per-language extensions.
    func fixtureCases(_ name: String) throws -> [Any] {
        try fixtureDocs(name).flatMap { $0 as? [Any] ?? [] }
    }

    func testIngredients() throws {
        for case let c as [String: Any] in try fixtureCases("ingredients.json") {
            let line = c["line"] as! String
            let p = IngredientParser.parse(line)
            XCTAssertEqual(p.quantity.map { ($0 * 1000).rounded() }, double(c["quantity"]).map { ($0 * 1000).rounded() }, line)
            XCTAssertEqual(p.quantityMax, double(c["quantityMax"]), line)
            XCTAssertEqual(p.unit, c["unit"] as? String, line)
            XCTAssertEqual(p.name, c["name"] as? String, line)
            XCTAssertEqual(p.isSection, c["isSection"] as? Bool, line)
        }
    }

    func testScaling() throws {
        for case let c as [String: Any] in try load("scaling.json") as! [Any] {
            let line = c["line"] as! String
            PankoLanguage.override = c["locale"] as? String ?? "es"
            defer { PankoLanguage.override = "es" }
            XCTAssertEqual(Scaling.scaled(line, factor: double(c["factor"])!), c["expected"] as? String, line)
        }
    }

    func testDurations() throws {
        for case let c as [String: Any] in try load("durations.json") as! [Any] {
            XCTAssertEqual(ISODuration.minutes(c["iso"] as? String), c["minutes"] as? Int, c["iso"] as? String ?? "")
        }
    }

    func testTimers() throws {
        for case let c as [String: Any] in try fixtureCases("timers.json") {
            let step = c["step"] as! String
            XCTAssertEqual(TimerDetector.detect(step), c["seconds"] as? [Int], step)
        }
    }

    func testCategories() throws {
        for case let root as [String: Any] in try fixtureDocs("categories.json") {
            for case let c as [String: Any] in root["cases"] as! [Any] {
                let name = c["name"] as! String
                XCTAssertEqual(ShoppingCategorizer.categorize(name), c["category"] as? String, name)
            }
        }
    }

    static let sharedData = fixtures.deletingLastPathComponent().appendingPathComponent("data")

    /// JSON of a shared/data file without the `$schema` / `$comment` editor keys (the generators drop them).
    func sharedJSON(_ path: String) throws -> Any {
        func strip(_ v: Any) -> Any {
            if let d = v as? [String: Any] {
                return d.filter { !$0.key.hasPrefix("$") }.mapValues(strip)
            }
            if let a = v as? [Any] { return a.map(strip) }
            return v
        }
        return strip(try JSONSerialization.jsonObject(with: Data(contentsOf: Self.sharedData.appendingPathComponent(path))))
    }

    func testAisleDataMatchesShared() throws {
        let expected = try sharedJSON("aisles.json") as! NSDictionary
        let embedded = try JSONSerialization.jsonObject(with: Data(AisleData.json.utf8)) as! NSDictionary
        XCTAssertEqual(embedded, expected, "AisleData.generated.swift is stale: run shared/aisles/build_aisles.py")
        // New shape: terms by language, then by aisle; every language listed.
        let languages = try XCTUnwrap(expected["languages"] as? [String])
        let aisles = try XCTUnwrap(expected["aisles"] as? [String: [String: [String]]])
        let forced = try XCTUnwrap(expected["forced"] as? [String: [String: [String]]])
        XCTAssertEqual(Set(aisles.keys), Set(languages))
        XCTAssertTrue(Set(forced.keys).isSubset(of: Set(languages)))
        // Every language's terms are indexed (merged).
        for (_, byAisle) in aisles {
            for (aisle, terms) in byAisle {
                for term in terms.prefix(5) {
                    let first = String(term.split(separator: " ").first ?? "")
                    XCTAssertTrue(ShoppingCategorizer.dictionary.regular[first]?.contains { $0.category == aisle && $0.words.joined(separator: " ") == term } == true, term)
                }
            }
        }
    }

    func testLanguageDataMatchesShared() throws {
        let index = try XCTUnwrap((try sharedJSON("lexicon/index.json") as? [String: Any])?["languages"] as? [String])
        XCTAssertEqual(LexiconData.lexicons.map(\.language), index, "Lexicon.generated.swift is stale: run shared/lexicon/build_lexicon.py")
        for (language, json) in LexiconData.lexicons {
            let embedded = try JSONSerialization.jsonObject(with: Data(json.utf8)) as! NSDictionary
            let expected = try sharedJSON("lexicon/\(language).json") as! NSDictionary
            XCTAssertEqual(embedded, expected, "Lexicon.generated.swift is stale (\(language)): run shared/lexicon/build_lexicon.py")
        }
        XCTAssertEqual(try JSONSerialization.jsonObject(with: Data(LexiconData.units.utf8)) as! NSDictionary,
                       try sharedJSON("units.json") as! NSDictionary, "units.json: run shared/lexicon/build_lexicon.py")
        XCTAssertEqual(try JSONSerialization.jsonObject(with: Data(LexiconData.languages.utf8)) as! NSDictionary,
                       try sharedJSON("languages.json") as! NSDictionary, "languages.json: run shared/lexicon/build_lexicon.py")
        // The decoded data covers every language and unit.
        XCTAssertEqual(Lexicons.all.map(\.language), index)
        XCTAssertEqual(Lexicons.uiLanguages, ["es", "en", "ca", "de", "eu", "fr", "gl", "it", "nl", "pt-PT", "pt-BR"])
        XCTAssertEqual(Lexicons.defaultRegion("es"), "es-ES")
        XCTAssertEqual(Lexicons.defaultRegion("en"), "en-US")
        XCTAssertEqual(Lexicons.uiLanguage(of: "es-MX"), "es")
        XCTAssertEqual(Lexicons.uiLanguage(of: "fr"), "fr")
        XCTAssertEqual(Lexicons.uiLanguage(of: "ja"), "en")
        XCTAssertEqual(Lexicons.uiLanguage(of: "pt_br"), "pt-BR")
        XCTAssertEqual(Lexicons.uiLanguage(of: "pt-AO"), "pt-PT")
        XCTAssertEqual(Lexicons.uiLanguage(of: "pt"), "pt-PT")
        XCTAssertEqual(Lexicons.languageName("pt-BR"), "Português (Brasil)")
        XCTAssertNil(Lexicons.uiLanguage(of: ""))
        XCTAssertEqual(Lexicons.merged.unitAliases["tazas"], "cup")
        XCTAssertEqual(Lexicons.merged.caseSensitiveUnitAliases["T"], "tbsp")
        XCTAssertEqual(Lexicons.nutritionField(of: "Hidratos de carbono"), "carbs")
        XCTAssertEqual(Lexicons.nutritionField(of: "Calorías"), "calories")
    }

    func testRecipeImport() throws {
        let html = try String(contentsOf: Self.fixtures.appendingPathComponent("recipe-page.html"), encoding: .utf8)
        let expected = try load("recipe-page.expected.json") as! [String: Any]
        let url = URL(string: expected["url"] as! String)!
        let r = try RecipeImporter.parse(html: html, url: url)
        XCTAssertEqual(r.title, expected["title"] as? String)
        XCTAssertEqual(r.summary, expected["summary"] as? String)
        XCTAssertEqual(r.imageURL?.absoluteString, expected["imageUrl"] as? String)
        XCTAssertEqual(r.servings, expected["servings"] as? Int)
        XCTAssertEqual(r.prepMinutes, expected["prepMinutes"] as? Int)
        XCTAssertEqual(r.cookMinutes, expected["cookMinutes"] as? Int)
        XCTAssertEqual(r.ingredientsText, expected["ingredientsText"] as? String)
        XCTAssertEqual(r.stepsText, expected["stepsText"] as? String)
        XCTAssertEqual(r.sourceName, expected["sourceName"] as? String)
    }

    func testNoRecipe() {
        XCTAssertThrowsError(try RecipeImporter.parse(html: "<html></html>", url: URL(string: "https://a.com")!))
    }

    func testStepIngredients() {
        let lines = ["600 g de patatas", "1 cebolla", "6 huevos", "Sal", "Para la salsa:"]
        XCTAssertEqual(
            StepIngredientMatcher.ingredients(in: "Pocha las patatas y la cebolla.", from: lines),
            ["600 g de patatas", "1 cebolla"]
        )
    }

    // MARK: - Phase 1: conversion, temperatures, text, feeds

    func testConversion() throws {
        for case let c as [String: Any] in try load("conversion.json") as! [Any] {
            let line = c["line"] as! String
            let system = UnitSystem(rawValue: c["system"] as! String)!
            PankoLanguage.override = c["locale"] as? String ?? "es"
            defer { PankoLanguage.override = "es" }
            XCTAssertEqual(UnitConverter.convert(line, to: system), c["expected"] as? String, "\(line) → \(system)")
        }
    }

    func testConversionOriginalIsIdentity() {
        XCTAssertEqual(UnitConverter.convert("8 oz flour", to: .original), "8 oz flour")
    }

    func testTemperatures() throws {
        for case let c as [String: Any] in try fixtureCases("temperatures.json") {
            let text = c["text"] as! String
            let expected = c["temps"] as! [[String: Any]]
            let found = TemperatureDetector.detect(text)
            XCTAssertEqual(found.count, expected.count, text)
            for (f, e) in zip(found, expected) {
                XCTAssertEqual(f.value, double(e["value"]), text)
                XCTAssertEqual(f.unit, e["unit"] as? String, text)
                XCTAssertEqual(f.match, e["match"] as? String, text)
            }
        }
    }

    func testTextImport() throws {
        // text-import-social.json: social media descriptions (not yet ported to Android).
        let cases = try fixtureCases("text-import.json") + fixtureCases("text-import-social.json")
        for case let c as [String: Any] in cases {
            let text = c["text"] as! String
            let e = c["expected"] as! [String: Any]
            let r = TextRecipeParser.parse(text)
            // Only the keys a case lists are compared (like expectSubset in core and Android's test).
            if e.keys.contains("title") { XCTAssertEqual(r.title, e["title"] as? String, text) }
            if e.keys.contains("summary") { XCTAssertEqual(r.summary, e["summary"] as? String, text) }
            if e.keys.contains("servings") { XCTAssertEqual(r.servings, e["servings"] as? Int, text) }
            if e.keys.contains("ingredientsText") { XCTAssertEqual(r.ingredientsText, e["ingredientsText"] as? String, text) }
            if e.keys.contains("stepsText") { XCTAssertEqual(r.stepsText, e["stepsText"] as? String, text) }
            if e.keys.contains("notes") { XCTAssertEqual(r.notes, e["notes"] as? String, text) }
        }
    }

    func testFeeds() throws {
        let expected = try load("feeds.expected.json") as! [String: Any]
        XCTAssertEqual(expected.count, 2)
        for (file, value) in expected {
            let e = value as! [String: Any]
            let data = try Data(contentsOf: Self.fixtures.appendingPathComponent(file))
            let feed = try FeedParser.parse(data)
            XCTAssertEqual(feed.title, e["title"] as? String, file)
            XCTAssertEqual(feed.siteUrl, e["siteUrl"] as? String, file)
            let items = e["items"] as! [[String: Any]]
            XCTAssertEqual(feed.items.count, items.count, file)
            for (item, ei) in zip(feed.items, items) {
                XCTAssertEqual(item.id, ei["id"] as? String, file)
                XCTAssertEqual(item.title, ei["title"] as? String, file)
                XCTAssertEqual(item.link, ei["link"] as? String, file)
                XCTAssertEqual(item.imageUrl, ei["imageUrl"] as? String, file)
                XCTAssertEqual(item.publishedAt, (ei["publishedAt"] as? NSNumber)?.int64Value, "\(file) \(item.title)")
            }
        }
    }

    func testInvalidFeed() {
        XCTAssertThrowsError(try FeedParser.parse("<html><body>nope</body></html>"))
    }

    func testNutritionAndExtraImages() throws {
        let html = """
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Crema",
        "image":["https://a.com/1.jpg","https://a.com/2.jpg",{"url":"https://a.com/3.jpg"},"https://a.com/1.jpg"],
        "nutrition":{"@type":"NutritionInformation","calories":"320 kcal","proteinContent":"12 g","fatContent":"9 g","sodiumContent":0.5},
        "recipeIngredient":["1 huevo"],"recipeInstructions":"Bate."}</script>
        """
        let r = try RecipeImporter.parse(html: html, url: URL(string: "https://www.a.com/crema")!)
        XCTAssertEqual(r.nutrition, "Calorías: 320 kcal\nGrasas: 9 g\nProteínas: 12 g\nSal: 0,5")
        XCTAssertEqual(r.imageURL?.absoluteString, "https://a.com/1.jpg")
        XCTAssertEqual(r.extraImageURLs.map(\.absoluteString), ["https://a.com/2.jpg", "https://a.com/3.jpg"])
    }

    func testFixtureNutritionIsEmpty() throws {
        let html = try String(contentsOf: Self.fixtures.appendingPathComponent("recipe-page.html"), encoding: .utf8)
        let r = try RecipeImporter.parse(html: html, url: URL(string: "https://www.cocinatest.com/recetas/tortilla")!)
        XCTAssertEqual(r.extraImageURLs, [])
    }

    func testShoppingCopyText() {
        let items: [ShoppingText.Item] = [
            .init(name: "harina", quantity: 200, unit: "g", category: "pantry", isChecked: false),
            .init(name: "cebolla", quantity: 2, unit: nil, category: "produce", isChecked: false),
            .init(name: "leche", quantity: 1.5, unit: "cup", category: "dairy", isChecked: false),
            .init(name: "sal", quantity: nil, unit: nil, category: "spices", isChecked: false),
            .init(name: "huevos", quantity: 6, unit: nil, category: "dairy", isChecked: true),
        ]
        XCTAssertEqual(ShoppingText.copyText(items),
                       "Frutas y verduras\n2 cebolla\n\nLácteos y huevos\n1½ tazas leche\n\nDespensa\n200 g harina\n\nEspecias\nsal")
    }

    func testStepHighlights() {
        let lines = ["600 g de patatas", "1 cebolla", "250 ml de aceite de oliva", "Sal", "Para la salsa:"]
        let step = "Pocha las patatas y la cebolla en el aceite de oliva durante 20 minutos a 180 ºC."
        let h = StepHighlighter.highlights(in: step, ingredients: lines)
        let described = h.map { (String(step[$0.range]), $0.kind) }
        XCTAssertEqual(described.map(\.0), ["patatas", "cebolla", "aceite de oliva", "20 minutos", "180 ºC"])
        XCTAssertEqual(described.map(\.1), [.ingredient(0), .ingredient(1), .ingredient(2), .duration(seconds: 1200), .temperature])
    }

    func testIngredientHighlightsFixture() throws {
        for case let fx as [String: Any] in try fixtureDocs("highlights.json") {
            let lines = try XCTUnwrap(fx["ingredients"] as? [String])
            for case let c as [String: Any] in try XCTUnwrap(fx["cases"] as? [Any]) {
                let step = try XCTUnwrap(c["step"] as? String)
                let got = StepHighlighter.highlights(in: step, ingredients: lines)
                    .filter { if case .ingredient = $0.kind { true } else { false } }
                    .map { String(step[$0.range]) }
                XCTAssertEqual(got, c["highlighted"] as? [String], step)
            }
        }
    }

    /// A case's optional `lang` is a language with a lexicon.
    func testFixtureLanguagesHaveLexicons() throws {
        let languages = Set(Lexicons.lexiconLanguages)
        let arrays = ["ingredients.json", "scaling.json", "conversion.json", "timers.json", "temperatures.json",
                      "text-import.json", "text-import-social.json"]
        var cases: [(String, Any)] = []
        for f in arrays { cases += try fixtureCases(f).map { (f, $0) } }
        for f in ["highlights.json", "categories.json"] {
            for case let doc as [String: Any] in try fixtureDocs(f) { cases += (doc["cases"] as? [Any] ?? []).map { (f, $0) } }
        }
        for (file, c) in cases {
            if let lang = (c as? [String: Any])?["lang"] as? String { XCTAssertTrue(languages.contains(lang), "\(file): \(lang)") }
        }
    }

    func testLanguageGuessAndMorphology() {
        XCTAssertEqual(Lexicons.guessLanguage(TextNormalizer.words("Pocha las patatas y la cebolla en el aceite")), "es")
        XCTAssertEqual(Lexicons.guessLanguage(TextNormalizer.words("Fry the potatoes and the onion in the oil")), "en")
        XCTAssertNil(Lexicons.guessLanguage(["la"]))
        XCTAssertNil(Lexicons.guessLanguage([]))
        // es/en glue no words: no compound matches.
        XCTAssertFalse(Lexicons.containsKeyword("tomatera", "tomate", lang: "es"))
        XCTAssertEqual(Lexicons.keywordCandidates("tomatera", lang: "es"), [])
        for lang in Lexicons.morphologyLanguages {
            let lex = Lexicons.byLanguage[lang]!
            XCTAssertTrue(lex.compounds != nil || lex.inflectionSuffixes != nil, lang)
        }
        XCTAssertEqual(Lexicons.displayLanguage("es-MX"), "es")
        XCTAssertEqual(Lexicons.displayLanguage("ja"), "en")
        if Lexicons.byLanguage["pt"] != nil {
            XCTAssertEqual(Lexicons.displayLanguage("pt-BR"), "pt-BR")
            XCTAssertEqual(Lexicons.displayLanguage("pt-AO"), "pt-PT")
        }
    }

    func testDurationMatchesKeepRanges() {
        let step = "Cuece 1-2 horas"
        let m = TimerDetector.matches(step)
        XCTAssertEqual(m.map(\.seconds), [7200])
        XCTAssertEqual(m.map { String(step[$0.range]) }, ["1-2 horas"])
    }
}
