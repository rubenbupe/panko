import XCTest
@testable import PankoKit

/// conformance vectors (`shared/vectors`, Swift column of its README).
final class SharedVectorTests: XCTestCase {
    static let vectors = SharedFixtureTests.fixtures.deletingLastPathComponent().appendingPathComponent("vectors")

    func load(_ name: String) throws -> JSONValue {
        try JSONValue.parse(Data(contentsOf: Self.vectors.appendingPathComponent(name)))
    }

    /// Subset comparison (README §Common rules): `expect` keys present and equal; arrays in full.
    func assertSubset(_ actual: JSONValue?, _ expect: JSONValue, _ path: String, file: StaticString = #filePath, line: UInt = #line) {
        switch expect {
        case .object(let eo):
            guard let ao = actual?.object else { return XCTFail("\(path): expected an object, got \(actual?.canon ?? "nothing")", file: file, line: line) }
            for (k, ev) in eo {
                if ev.isNull, ao[k] == nil { continue }
                assertSubset(ao[k], ev, "\(path).\(k)", file: file, line: line)
            }
        case .array(let ea):
            guard let aa = actual?.array, aa.count == ea.count else {
                return XCTFail("\(path): different array: \(actual?.canon ?? "nothing") vs \(expect.canon)", file: file, line: line)
            }
            for (i, ev) in ea.enumerated() { assertSubset(aa[i], ev, "\(path)[\(i)]", file: file, line: line) }
        case .number(let n):
            guard let a = actual?.number, abs(a - n) < 1e-9 else {
                return XCTFail("\(path): \(actual?.canon ?? "nothing") ≠ \(expect.canon)", file: file, line: line)
            }
        default:
            XCTAssertEqual(actual ?? .null, expect, path, file: file, line: line)
        }
    }

    // MARK: hlc.json

    func testHlcClock() throws {
        let v = try load("hlc.json")
        for c in v["clock"]!.array! {
            let name = c["name"]!.string!
            var clock = Hlc(node: c["node"]!.string!, initial: c["initial"]?.string)
            for step in c["steps"]!.array! {
                if step["op"]!.string == "now" {
                    let got = clock.now(Int64(step["pt"]!.number!))
                    XCTAssertEqual(got, step["expect"]!.string, name)
                } else {
                    clock.observe(step["hlc"]!.string!)
                }
                XCTAssertEqual(clock.current, step["state"]!.string, name)
            }
        }
    }

    func testHlcCompareParseFromMs() throws {
        let v = try load("hlc.json")
        for c in v["compare"]!.array! {
            XCTAssertEqual(Hlc.compare(c["a"]!.string!, c["b"]!.string!), c["expect"]!.int)
        }
        for s in v["parse"]!["valid"]!.array! { XCTAssertTrue(Hlc.isValid(s.string!), s.string!) }
        for s in v["parse"]!["invalid"]!.array! { XCTAssertFalse(Hlc.isValid(s.string!), s.string!) }
        for c in v["fromMs"]!.array! {
            XCTAssertEqual(Hlc.fromMs(Int64(c["ms"]!.number!), node: c["node"]!.string!), c["expect"]!.string)
        }
        XCTAssertEqual(Hlc.zero, v["zero"]!.string)
    }

    // MARK: merge.json

    func fieldMap(_ v: JSONValue?) -> FieldMap? {
        guard let o = v?.object else { return nil }
        return o.mapValues { FieldValue(v: $0["v"] ?? .null, t: $0["t"]!.string!) }
    }

    func testMerge() throws {
        for c in try load("merge.json")["cases"]!.array! {
            let name = c["name"]!.string!
            let r = RecordMerge.merge(local: fieldMap(c["local"]),
                                      localDirty: c["localDirty"]!.array!.map { $0.string! },
                                      remote: fieldMap(c["remote"])!)
            let e = c["expect"]!
            XCTAssertEqual(r.fields, fieldMap(e["fields"]), name)
            XCTAssertEqual(r.dirty, e["dirty"]!.array!.map { $0.string! }, name)
            XCTAssertEqual(r.changed, e["changed"]!.array!.map { $0.string! }, name)
            XCTAssertEqual(r.visible, e["visible"]?.bool, name)
        }
    }

    // MARK: ids.json

    func testIds() throws {
        let v = try load("ids.json")
        XCTAssertEqual(v["namespace"]!.string, PankoIds.namespace)
        for c in v["cases"]!.array! {
            let got: String
            switch c["fn"]!.string! {
            case "feedItemStateId": got = PankoIds.feedItemStateId(c["itemId"]!.string!)
            case "mealSectionId": got = MealSections.builtinId(c["key"]!.string!)
            default: got = PankoIds.feedItemId(sourceId: c["sourceId"]!.string!, guid: c["guid"]!.string!)
            }
            XCTAssertEqual(got, c["expect"]!.string)
        }
    }

    // MARK: meal-sections.json

    func testMealSections() throws {
        let v = try load("meal-sections.json")
        for (key, id) in v["builtinIds"]!.object! { XCTAssertEqual(MealSections.builtinId(key), id.string) }
        for c in v["cases"]!.array! {
            let name = c["name"]!.string!
            let records = c["records"]!.array!.map { r in
                MealSections.Record(id: r["id"]!.string!, title: r["title"]?.string, sortIndex: r["sortIndex"]?.int ?? 0,
                                    deleted: r["deleted"]?.bool == true, createdAt: Int64(r["createdAt"]?.number ?? 0))
            }
            let got = MealSections.resolve(records)
            let expect = c["expect"]!.array!
            XCTAssertEqual(got.map(\.id), expect.map { $0["id"]!.string! }, name)
            XCTAssertEqual(got.map(\.ref), expect.map { $0["ref"]!.string! }, name)
            XCTAssertEqual(got.map(\.title), expect.map { $0["title"]?.string }, name)
            for l in c["lookups"]?.array ?? [] {
                XCTAssertEqual(MealSections.effectiveMeal(l["meal"]?.string, in: got), l["expect"]?.string, "\(name): \(l["meal"]!)")
            }
        }
    }

    func testMealSectionReorder() {
        let sections = MealSections.resolve([])
        let moves = MealSections.reorder(sections, from: 4, to: 0)
        XCTAssertEqual(moves.map(\.section.ref), ["snack", "breakfast", "lunch", "dinner", "dessert"])
        XCTAssertEqual(moves.map(\.sortIndex), [0, 1, 2, 3, 4])
        XCTAssertEqual(MealSections.reorder(sections, from: 1, to: 2).map(\.section.ref), ["dinner", "lunch"])
        XCTAssertEqual(MealSections.nextIndex(sections), 5)
    }

    // MARK: sections.json

    func testSections() throws {
        for c in try load("sections.json")["cases"]!.array! {
            let name = c["name"]!.string!
            let kind = Sections.Kind(rawValue: c["kind"]!.string!)!
            let lines = c["lines"]!.array!.map { $0.string! }
            let got = Sections.toSections(lines, kind: kind)
            assertSubset(.array(got), c["expect"]!, name)
            let expectedLines = lines.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                .map { IngredientParser.isSection($0) ? IngredientParser.sectionTitle($0) + ":" : $0 }
            XCTAssertEqual(Sections.fromSections(c["expect"]!.array!), expectedLines, name)
        }
    }

    func testMergeEditedKeepsItems() {
        let previous: [JSONValue] = [["name": nil, "items": [["text": "2 huevos", "note": "camperos", "optional": true]]]]
        let got = Sections.mergeEdited(["2 huevos", "100 g de harina"], kind: .ingredients, previous: previous)
        XCTAssertEqual(got[0]["items"]?.array?[0]["note"], "camperos")
        XCTAssertEqual(got[0]["items"]?.array?[1]["unit"], "g")
    }

    // MARK: durations.json

    func testDurationsISO() throws {
        let v = try load("durations.json")
        for c in v["parseMinutes"]!.array! { XCTAssertEqual(Durations.parseMinutes(c["iso"]!.string), c["minutes"]?.int, c["iso"]!.string!) }
        for c in v["formatMinutes"]!.array! { XCTAssertEqual(Durations.formatMinutes(c["minutes"]!.int!), c["iso"]!.string) }
        for c in v["normalize"]!.array! { XCTAssertEqual(Durations.normalize(c["iso"]!.string), c["expect"]?.string) }
    }

    // MARK: units.json

    func testUnitsFormatQuantity() throws {
        defer { PankoLanguage.override = nil }
        for c in try load("units.json")["formatQuantity"]!.array! {
            PankoLanguage.override = c["locale"]?.string ?? "es"
            let value = c["value"]!.number!
            let style = QuantityStyle(rawValue: c["style"]!.string!)!
            XCTAssertEqual(QuantityFormatter.format(value, unit: c["unit"]?.string, style: style), c["expect"]!.string,
                           "\(value) \(c["unit"]?.string ?? "-") \(style) \(c["locale"]?.string ?? "es")")
        }
    }

    func testUnitsDisplayUnit() throws {
        defer { PankoLanguage.override = nil }
        for c in try load("units.json")["displayUnit"]!.array! {
            PankoLanguage.override = c["lang"]?.string ?? "es"
            let got = ParsedIngredient.displayUnit(c["unit"]?.string, quantity: c["quantity"]?.number)
            XCTAssertEqual(got, c["expect"]?.string, "\(c.canon)")
        }
    }

    func testUnitsPluralCategory() throws {
        for c in try load("units.json")["pluralCategory"]!.array! {
            let got = Lexicons.pluralCategory(c["quantity"]?.number, lang: c["lang"]!.string!)
            XCTAssertEqual(got.rawValue, c["expect"]!.string, "\(c.canon)")
        }
    }

    // MARK: url-normalize.json (not required in Swift; checks what RecordFormat uses)

    func testUrlNormalizeVideos() throws {
        let v = try load("url-normalize.json")
        for c in v["cases"]?.array ?? [] {
            guard let input = c["input"]?.string else { continue }
            let got = URLNormalizer.normalize(input)
            XCTAssertEqual(got?.platform, c["expect"]?["platform"]?.string, input)
            XCTAssertEqual(got?.url, c["expect"]?["url"]?.string, input)
        }
    }

    // MARK: Canonical JSON

    func testCanon() {
        let v: JSONValue = ["b": 1, "a": [true, nil, 1.5, "ñ\"\n"], "A": 1e-7, "c": 1764900000000]
        XCTAssertEqual(v.canon, #"{"A":1e-7,"a":[true,null,1.5,"ñ\"\n"],"b":1,"c":1764900000000}"#)
    }
}

/// shared/vectors/shopping-recipes.json: the recipes of a shopping item (AR §4.2).
final class ShoppingRecipesVectorTests: XCTestCase {
    private func refs(_ v: JSONValue?) -> [ShoppingRecipeRef] {
        (v?.array ?? []).map { ShoppingRecipeRef(id: $0["id"]?.string, title: $0["title"]?.string ?? "") }
    }

    func testEffectiveAndAdding() throws {
        let v = try JSONValue.parse(Data(contentsOf: SharedVectorTests.vectors.appendingPathComponent("shopping-recipes.json")))
        for c in v["effective"]?.array ?? [] {
            XCTAssertEqual(ShoppingRecipes.effective(refs(c["recipes"]), legacyID: c["recipeId"]?.string, legacyTitle: c["recipeTitle"]?.string),
                           refs(c["expected"]), c.canon)
        }
        for c in v["adding"]?.array ?? [] {
            let recipe = c["recipe"].flatMap { $0.isNull ? nil : refs(.array([$0])).first }
            XCTAssertEqual(ShoppingRecipes.adding(recipe, to: refs(c["list"])), refs(c["expected"]), c.canon)
        }
    }

    func testRecordValueAndLegacyPair() {
        let d: [String: JSONValue] = ["name": "eggs", "category": "dairy", "isChecked": false, "createdAt": 0,
                                      "recipes": [["id": "11111111-1111-4111-8111-111111111111", "title": "Cheesecake"], ["id": .null, "title": "Flan"]]]
        let w = RecordFormat.wireValues(.shoppingItem, data: d, updatedAt: 0, deleted: false)
        XCTAssertEqual(w["recipeId"], "11111111-1111-4111-8111-111111111111")
        XCTAssertEqual(w["recipeTitle"], "Cheesecake")
        XCTAssertEqual(w["recipes"]?.array?.count, 2)
        // A row from before `recipes`: the legacy pair passes through, `recipes` is empty.
        let old = RecordFormat.wireValues(.shoppingItem, data: ["name": "eggs", "recipeTitle": "Flan", "createdAt": 0], updatedAt: 0, deleted: false)
        XCTAssertEqual(old["recipes"], .array([]))
        XCTAssertEqual(old["recipeTitle"], "Flan")
        XCTAssertEqual(old["recipeId"], .null)
    }
}
