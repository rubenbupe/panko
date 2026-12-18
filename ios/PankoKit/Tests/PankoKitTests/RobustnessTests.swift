import XCTest
@testable import PankoKit

/// Extreme inputs (OCR, odd websites, per-ingredient scaling) that used to break `Int(...)`.
final class RobustnessTests: XCTestCase {
    func testFormatHugeAndNonFiniteValues() {
        XCTAssertEqual(QuantityFormatter.format(.infinity, unit: "g"), "")
        XCTAssertEqual(QuantityFormatter.format(.nan, unit: nil), "")
        XCTAssertEqual(QuantityFormatter.format(1e20, unit: "g"), "100000000000000000000")
        XCTAssertEqual(QuantityFormatter.format(1e20, unit: nil), "100000000000000000000")
        XCTAssertEqual(QuantityFormatter.format(250, unit: "g"), "250")
        XCTAssertEqual(QuantityFormatter.format(1.5, unit: nil), "1½")
    }

    func testScalingHugeQuantitiesDoesNotCrash() {
        XCTAssertEqual(Scaling.scaled("99999999999999999999 g de harina", factor: 2), "200000000000000000000 g de harina")
        XCTAssertTrue(Scaling.scaled("200 g de harina", factor: 1e30).hasSuffix(" g de harina"))
        _ = UnitConverter.convert("99999999999999999999 oz de queso", to: .metric)
        _ = UnitConverter.convert("99999999999999999999 g de queso", to: .imperial)
    }

    func testAbsurdTimersAreIgnored() {
        XCTAssertEqual(TimerDetector.detect("Dejar 99999999999999999999 horas"), [])
        XCTAssertEqual(TimerDetector.detect("Marinar 48 horas"), [48 * 3600])
        XCTAssertTrue(TimerDetector.matches("Hornear 123456789012345678901234 min").isEmpty)
    }

    func testAbsurdISODurationIsClamped() {
        XCTAssertEqual(ISODuration.minutes("P99999999999999999999D"), 366 * 24 * 60)
        XCTAssertEqual(ISODuration.minutes("PT1H30M"), 90)
    }
}

final class ImporterCleanupTests: XCTestCase {
    func testMarkdownBoldIsStripped() {
        XCTAssertEqual(HTMLText.clean("Hay que tener en cuenta **al principio** la potencia &amp; el tiempo"),
                       "Hay que tener en cuenta al principio la potencia & el tiempo")
        XCTAssertEqual(HTMLText.clean("2 * 3 = 6"), "2 * 3 = 6")
    }
}

final class FeedRepairTests: XCTestCase {
    func testDoubledAttributeQuotesAreRepaired() throws {
        let xml = """
        <?xml version="1.0"?><rss version="2.0"><channel><title>De Rechupete</title>
        <link>https://example.com</link>
        <item><title>Nécoras</title><link>https://example.com/a</link><guid>a</guid>
        <media:content url="https://example.com/a.jpg" width=""1200" height=""828" medium="image/webp" /></item>
        <item><title>Tortilla</title><link>https://example.com/b</link><guid>b</guid></item>
        </channel></rss>
        """
        let feed = try FeedParser.parse(xml)
        XCTAssertEqual(feed.items.map(\.title), ["Nécoras", "Tortilla"])
        XCTAssertEqual(feed.items.first?.imageUrl, "https://example.com/a.jpg")
    }
}
