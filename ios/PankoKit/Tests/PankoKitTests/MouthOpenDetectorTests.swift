import Testing
@testable import PankoKit

struct MouthOpenDetectorTests {
    private func run(_ d: inout MouthOpenDetector, _ samples: [(Double?, Double)]) -> [HandsFreeCommand] {
        samples.compactMap { d.feed(open: $0.0, at: $0.1) }
    }

    @Test func heldWideOpenToggles() {
        var d = MouthOpenDetector()
        #expect(run(&d, [(0.0, 0), (0.8, 0.1), (0.8, 0.3), (0.8, 0.45)]) == [.toggleIngredients])
    }

    @Test func briefOpeningLikeTalkingIsIgnored() {
        var d = MouthOpenDetector()
        #expect(run(&d, [(0.0, 0), (0.7, 0.1), (0.1, 0.2), (0.7, 0.3), (0.1, 0.4)]).isEmpty)
    }

    @Test func moderateOpeningIsIgnored() {
        var d = MouthOpenDetector()
        #expect(run(&d, [(0.0, 0), (0.4, 0.1), (0.4, 1.0)]).isEmpty)
    }

    @Test func mustCloseBeforeFiringAgain() {
        var d = MouthOpenDetector()
        #expect(run(&d, [(0.0, 0), (0.8, 0.1), (0.8, 0.5), (0.8, 2.0), (0.8, 3.0)]) == [.toggleIngredients])
        #expect(run(&d, [(0.0, 3.1), (0.8, 3.2), (0.8, 3.6)]) == [.toggleIngredients])
    }

    @Test func startsDisarmedAndCooldownApplies() {
        var d = MouthOpenDetector()
        #expect(run(&d, [(0.8, 0), (0.8, 0.5)]).isEmpty) // Already open at start.
        #expect(run(&d, [(0.0, 0.6), (0.8, 0.7), (0.8, 1.0)]) == [.toggleIngredients])
        #expect(run(&d, [(0.0, 1.1), (0.8, 1.2), (0.8, 1.6)]).isEmpty) // 1 s cooldown.
    }

    @Test func losingFaceCancels() {
        var d = MouthOpenDetector()
        #expect(run(&d, [(0.0, 0), (0.8, 0.1), (nil, 0.2), (0.8, 0.5)]).isEmpty)
    }

    @Test func lipsOpenness() {
        #expect(MouthOpenDetector.openness(innerLipsAspectRatio: 0.03) == 0)
        #expect(MouthOpenDetector.openness(innerLipsAspectRatio: 0.3) == 1)
    }
}
