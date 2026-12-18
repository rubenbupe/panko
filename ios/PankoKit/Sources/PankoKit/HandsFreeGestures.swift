import Foundation

/// Cook mode hands-free commands.
public enum HandsFreeCommand: Equatable, Sendable {
    case next
    case previous
    /// Pause / resume the nearest timer (still open palm).
    case toggleTimer
    /// Open / collapse the ingredients panel (mouth wide open).
    case toggleIngredients
}

/// **Mouth wide open** state machine → `.toggleIngredients` (face control).
///
/// Receives per frame how open the mouth is (0 = closed, 1 = fully open; ARKit's `jawOpen` or the
/// estimate from Vision's lips). It counts when the mouth exceeds `openThreshold` for `holdTime` in a row
/// (talking or chewing opens less and for less time). Afterwards it must close (below `closedThreshold`) to
/// re-arm, and at least `cooldown` seconds pass between two commands. With no face (`nil`) it's discarded.
public struct MouthOpenDetector: Sendable {
    public static let defaultOpenThreshold = 0.55
    public static let defaultClosedThreshold = 0.25
    public static let defaultHoldTime: TimeInterval = 0.3
    public static let defaultCooldown: TimeInterval = 1.0

    public var openThreshold: Double
    public var closedThreshold: Double
    public var holdTime: TimeInterval
    public var cooldown: TimeInterval

    private var armed = false
    private var openSince: TimeInterval?
    private var lastFire: TimeInterval = -.infinity

    public init(openThreshold: Double = Self.defaultOpenThreshold,
                closedThreshold: Double = Self.defaultClosedThreshold,
                holdTime: TimeInterval = Self.defaultHoldTime,
                cooldown: TimeInterval = Self.defaultCooldown) {
        self.openThreshold = openThreshold
        self.closedThreshold = closedThreshold
        self.holdTime = holdTime
        self.cooldown = cooldown
    }

    public mutating func feed(open: Double?, at time: TimeInterval) -> HandsFreeCommand? {
        guard let open, open.isFinite else {
            armed = false
            openSince = nil
            return nil
        }
        if open < closedThreshold {
            armed = true
            openSince = nil
            return nil
        }
        guard armed, open >= openThreshold else {
            openSince = nil
            return nil
        }
        let since = openSince ?? time
        openSince = since
        guard time - since >= holdTime, time - lastFire >= cooldown else { return nil }
        armed = false
        openSince = nil
        lastFire = time
        return .toggleIngredients
    }

    public mutating func reset() {
        armed = false
        openSince = nil
        lastFire = -.infinity
    }

    /// Openness (0…1) estimated from the aspect ratio of the inner lip contour
    /// (`EyeOpennessEstimator.aspectRatio`): ~0.03 with the mouth closed, ≥0.2 wide open.
    public static func openness(innerLipsAspectRatio r: Double) -> Double {
        min(1, max(0, (r - 0.05) / 0.17))
    }
}

/// The user's eye (their real left / right, not those of the mirrored image).
public enum Eye: Sendable, Equatable {
    case left, right
}

/// **Wink face control** state machine: right-eye wink → `.next`,
/// left-eye wink → `.previous`.
///
/// Receives, per frame, the closure of each of the user's eyes (0 = open, 1 = closed; ARKit's
/// `eyeBlinkLeft` / `eyeBlinkRight` coefficients or the `EyeOpennessEstimator` estimate).
///
/// Designed for **subtle** winks and for the fact that, when winking, **the other eye also closes a bit**:
/// - Values are measured over each eye's rest level (`baseline`, learned on the fly).
/// - Each eyelid movement is an "episode": it starts when one eye leaves rest and ends when both
///     return. During the episode each eye's peak is kept and it's classified **at the end, by the peaks**:
///     it's a wink if the dominant eye reached `closeDelta`, beat the other by at least `minAsymmetry` and the other
///     stayed below `maxOtherRatio` times the dominant one. A blink (similar peaks) doesn't count, even if at
///     first both eyes rise together.
/// - Duration between `minWinkDuration` and `maxWinkDuration`; between two commands, `cooldown`.
/// - With no face (`nil`) the episode is discarded.
public struct WinkGestureDetector: Sendable {
    /// Closure over rest that the winking eye must reach.
    public static let defaultCloseDelta = 0.16
    /// Minimum difference between the two eyes' peaks.
    public static let defaultMinAsymmetry = 0.12
    /// Closure over rest below which an eye is at rest (end of the episode).
    public static let defaultReopenDelta = 0.07
    /// The other eye may close up to this fraction of the winking eye's closure.
    public static let defaultMaxOtherRatio = 0.65
    /// Minimum wink duration (noise).
    public static let defaultMinWinkDuration: TimeInterval = 0.08
    /// Maximum wink duration (longer is a closed eye, not a gesture).
    public static let defaultMaxWinkDuration: TimeInterval = 1.3
    /// Minimum time between two commands.
    public static let defaultCooldown: TimeInterval = 0.7
    /// Maximum accepted rest level (with eyes squinting from the light, etc.).
    public static let maxBaseline = 0.45
    /// Speed at which the rest level rises.
    public static let baselineRise = 0.03

    public var closeDelta: Double
    public var minAsymmetry: Double
    public var reopenDelta: Double
    public var maxOtherRatio: Double
    public var minWinkDuration: TimeInterval
    public var maxWinkDuration: TimeInterval
    public var cooldown: TimeInterval

    private enum State: Sendable, Equatable {
        /// Waiting for both eyes to return to rest.
        case waitingForOpenEyes
        case ready
        /// Eyelids moving since `since`, with each eye's peak.
        case episode(since: TimeInterval, peakLeft: Double, peakRight: Double)
    }

    private var state: State = .waitingForOpenEyes
    private var lastFire: TimeInterval = -.infinity
    public private(set) var baselineLeft: Double?
    public private(set) var baselineRight: Double?

    public init(closeDelta: Double = Self.defaultCloseDelta,
                minAsymmetry: Double = Self.defaultMinAsymmetry,
                reopenDelta: Double = Self.defaultReopenDelta,
                maxOtherRatio: Double = Self.defaultMaxOtherRatio,
                minWinkDuration: TimeInterval = Self.defaultMinWinkDuration,
                maxWinkDuration: TimeInterval = Self.defaultMaxWinkDuration,
                cooldown: TimeInterval = Self.defaultCooldown) {
        self.closeDelta = closeDelta
        self.minAsymmetry = minAsymmetry
        self.reopenDelta = reopenDelta
        self.maxOtherRatio = maxOtherRatio
        self.minWinkDuration = minWinkDuration
        self.maxWinkDuration = maxWinkDuration
        self.cooldown = cooldown
    }

    /// Scales sensitivity: 1 = default, >1 = subtler gestures, <1 = more pronounced ones needed.
    /// With more sensitivity the other eye is also allowed to close more.
    public init(sensitivity: Double) {
        let s = min(max(sensitivity, 0.4), 2.5)
        let k = 1 / s
        self.init(closeDelta: Self.defaultCloseDelta * k, minAsymmetry: Self.defaultMinAsymmetry * k,
                  reopenDelta: Self.defaultReopenDelta * max(k, 0.7),
                  maxOtherRatio: min(0.8, Self.defaultMaxOtherRatio + (s - 1) * 0.12))
    }

    /// Closure of each eye relative to its rest level (0 = as at rest); useful to show a meter.
    public func relative(left: Double, right: Double) -> (left: Double, right: Double) {
        (max(0, left - (baselineLeft ?? 0)), max(0, right - (baselineRight ?? 0)))
    }

    /// - Parameters:
    ///     - left: closure of the user's left eye (0…1), or `nil` with no face.
    ///     - right: closure of the user's right eye (0…1), or `nil` with no face.
    public mutating func feed(left: Double?, right: Double?, at time: TimeInterval) -> HandsFreeCommand? {
        guard let left, let right, left.isFinite, right.isFinite else {
            state = .waitingForOpenEyes
            return nil
        }
        // The rest level drops instantly (the eye is never "more open than open") and rises slowly.
        let bl = min(baselineLeft ?? left, left, Self.maxBaseline)
        let br = min(baselineRight ?? right, right, Self.maxBaseline)
        baselineLeft = bl
        baselineRight = br
        let l = left - bl, r = right - br
        let atRest = l < reopenDelta && r < reopenDelta

        switch state {
        case .waitingForOpenEyes:
            if atRest { state = .ready }
            learn(left: left, right: right, l: l, r: r)
            return nil

        case .ready:
            if atRest {
                learn(left: left, right: right, l: l, r: r)
            } else {
                state = .episode(since: time, peakLeft: l, peakRight: r)
            }
            return nil

        case .episode(let since, let peakLeft, let peakRight):
            let pl = max(peakLeft, l), pr = max(peakRight, r)
            if time - since > maxWinkDuration {
                state = .waitingForOpenEyes // Eye closed for too long.
                return nil
            }
            // Ends when the dominant eye returns to rest (the other may lag a bit).
            let dominantRight = pr >= pl
            let dominantNow = dominantRight ? r : l
            guard dominantNow < reopenDelta else {
                state = .episode(since: since, peakLeft: pl, peakRight: pr)
                return nil
            }
            state = atRest ? .ready : .waitingForOpenEyes
            let (peak, other) = dominantRight ? (pr, pl) : (pl, pr)
            guard peak >= closeDelta, peak - other >= minAsymmetry, other <= peak * maxOtherRatio,
                  time - since >= minWinkDuration, time - lastFire >= cooldown else { return nil }
            lastFire = time
            return dominantRight ? .next : .previous
        }
    }

    /// Slowly raises the rest level when both eyes are calm and similar.
    private mutating func learn(left: Double, right: Double, l: Double, r: Double) {
        guard abs(l - r) < reopenDelta, l < reopenDelta, r < reopenDelta else { return }
        if let b = baselineLeft { baselineLeft = min(Self.maxBaseline, b + (left - b) * Self.baselineRise) }
        if let b = baselineRight { baselineRight = min(Self.maxBaseline, b + (right - b) * Self.baselineRise) }
    }

    public mutating func reset() {
        state = .waitingForOpenEyes
        lastFire = -.infinity
        baselineLeft = nil
        baselineRight = nil
    }
}

/// Estimate of an eye's closure (0 = open, 1 = closed) from Vision's eye contour, for
/// devices without a TrueDepth camera. Uses the eye's aspect ratio (mean height / width) compared with
/// that person's open eye, learned on the fly (`baseline`).
public struct EyeOpennessEstimator: Sendable {
    /// Fraction of the usual openness above which the eye is considered fully open.
    public static let openRatio = 0.85
    /// Fraction of the usual openness below which the eye is considered fully closed.
    public static let closedRatio = 0.35
    /// Weight of each "open" sample in the usual-openness average.
    public static let baselineSmoothing = 0.05

    public private(set) var baseline: Double?

    public init() {}

    /// Aspect ratio of an eye contour (polygon area / width², i.e. mean height / width),
    /// or `nil` if there aren't enough points. Coordinates must be in an isotropic scale (pixels).
    public static func aspectRatio(of points: [(x: Double, y: Double)]) -> Double? {
        guard points.count >= 4 else { return nil }
        var width = 0.0
        for i in points.indices {
            for j in points.indices where j > i {
                width = max(width, hypot(points[i].x - points[j].x, points[i].y - points[j].y))
            }
        }
        guard width > 0 else { return nil }
        var area = 0.0
        for i in points.indices {
            let a = points[i], b = points[(i + 1) % points.count]
            area += a.x * b.y - b.x * a.y
        }
        return abs(area) / 2 / (width * width)
    }

    /// Estimated closure (0…1) for a measured aspect ratio; updates the usual openness.
    public mutating func closure(aspectRatio ear: Double) -> Double {
        guard ear.isFinite, ear >= 0 else { return 0 }
        guard let base = baseline, base > 0 else {
            baseline = ear
            return 0
        }
        let ratio = ear / base
        // Only learns from samples with the eye open (and rises right away if the first was low).
        if ratio >= Self.openRatio {
            let weight = ratio > 1.2 ? 0.3 : Self.baselineSmoothing
            baseline = base + (ear - base) * weight
        }
        return min(1, max(0, (Self.openRatio - ratio) / (Self.openRatio - Self.closedRatio)))
    }

    public mutating func reset() { baseline = nil }
}

/// **Hand control** state machine: receives the hand's normalized position (0…1, in the
/// user's view: x grows toward their right) and whether the palm is open.
///
/// - Right-to-left swipe (like turning a page) → `.next`; left-to-right → `.previous`.
///     It must travel `minTravel` horizontally in under `window` seconds without drifting much vertically.
/// - Vertical swipe (up or down), with the same rules → `.toggleIngredients`.
/// - Open palm held still for `holdTime` seconds → `.toggleTimer`.
/// - After each command: `cooldown` and the hand must be withdrawn or held still to re-arm
///     (so the return movement doesn't fire the opposite command).
public struct HandSwipeDetector: Sendable {
    public var window: TimeInterval
    public var minTravel: Double
    public var maxVerticalDrift: Double
    public var holdTime: TimeInterval
    public var holdTolerance: Double
    public var cooldown: TimeInterval

    private struct Sample: Sendable { let t: TimeInterval; let x: Double; let y: Double }
    private var samples: [Sample] = []
    private var armed = true
    private var lastFire: TimeInterval = -.infinity
    private var palmSince: Sample?

    public init(window: TimeInterval = 0.6, minTravel: Double = 0.3, maxVerticalDrift: Double = 0.25,
                holdTime: TimeInterval = 1.0, holdTolerance: Double = 0.06, cooldown: TimeInterval = 1.0) {
        self.window = window
        self.minTravel = minTravel
        self.maxVerticalDrift = maxVerticalDrift
        self.holdTime = holdTime
        self.holdTolerance = holdTolerance
        self.cooldown = cooldown
    }

    public mutating func feed(x: Double?, y: Double?, openPalm: Bool = false, at time: TimeInterval) -> HandsFreeCommand? {
        guard let x, let y, x.isFinite, y.isFinite else {
            // Hand out of frame: re-arm.
            samples.removeAll()
            palmSince = nil
            armed = true
            return nil
        }
        let sample = Sample(t: time, x: x, y: y)
        samples.append(sample)
        samples.removeAll { time - $0.t > window }

        if !armed {
            // Re-arm: the hand stays almost still for a moment.
            let recent = samples.filter { time - $0.t <= 0.25 }
            func spread(_ v: [Double]) -> Double { (v.max() ?? 0) - (v.min() ?? 0) }
            if recent.count >= 2, spread(recent.map(\.x)) < 0.08, spread(recent.map(\.y)) < 0.08,
               time - lastFire >= 0.25 {
                armed = true
                samples = recent
            }
            palmSince = nil
            return nil
        }
        guard time - lastFire >= cooldown else { return nil }

        // Horizontal and vertical swipes.
        if let first = samples.first {
            let dx = x - first.x, dy = y - first.y
            let xs = samples.map(\.x), ys = samples.map(\.y)
            let driftY = (ys.max() ?? y) - (ys.min() ?? y)
            let driftX = (xs.max() ?? x) - (xs.min() ?? x)
            if abs(dx) >= minTravel, driftY <= maxVerticalDrift {
                return fire(dx < 0 ? .next : .previous, at: time)
            }
            if abs(dy) >= minTravel, driftX <= min(maxVerticalDrift, abs(dy) / 2) { // Clearly vertical.
                return fire(.toggleIngredients, at: time)
            }
        }

        // Open, still palm.
        if openPalm {
            if let start = palmSince, abs(x - start.x) <= holdTolerance, abs(y - start.y) <= holdTolerance {
                if time - start.t >= holdTime { return fire(.toggleTimer, at: time) }
            } else {
                palmSince = sample
            }
        } else {
            palmSince = nil
        }
        return nil
    }

    private mutating func fire(_ command: HandsFreeCommand, at time: TimeInterval) -> HandsFreeCommand {
        armed = false
        lastFire = time
        samples.removeAll()
        palmSince = nil
        return command
    }

    public mutating func reset() {
        samples.removeAll()
        palmSince = nil
        armed = true
        lastFire = -.infinity
    }
}
