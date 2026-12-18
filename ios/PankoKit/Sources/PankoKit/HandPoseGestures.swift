import Foundation

/// Static hand pose for the "hand" hands-free mode.
public enum HandPose: Equatable, Sendable {
    /// 👉 Index finger or thumb pointing to the user's right (other fingers curled).
    case pointRight
    /// 👈 Index finger or thumb pointing to the user's left.
    case pointLeft
    /// 👍 Thumb up with a closed fist.
    case thumbUp
    /// ✋ Open palm (all four fingers extended).
    case openPalm

    public var command: HandsFreeCommand {
        switch self {
        case .pointRight: .next
        case .pointLeft: .previous
        case .thumbUp: .toggleIngredients
        case .openPalm: .toggleTimer
        }
    }
}

/// Hand points in an isotropic space (e.g. pixels of the already-oriented image), with y going up and
/// x growing toward the **user's** right (mirrored image, like a selfie). `nil` = joint not seen.
public struct HandJoints: Sendable {
    public typealias Point = (x: Double, y: Double)
    public var wrist: Point?
    public var thumbTip: Point?, thumbIP: Point?, thumbMP: Point?
    public var indexTip: Point?, indexPIP: Point?, indexMCP: Point?
    public var middleTip: Point?, middlePIP: Point?, middleMCP: Point?
    public var ringTip: Point?, ringPIP: Point?
    public var littleTip: Point?, littlePIP: Point?

    public init(wrist: Point? = nil,
                thumbTip: Point? = nil, thumbIP: Point? = nil, thumbMP: Point? = nil,
                indexTip: Point? = nil, indexPIP: Point? = nil, indexMCP: Point? = nil,
                middleTip: Point? = nil, middlePIP: Point? = nil, middleMCP: Point? = nil,
                ringTip: Point? = nil, ringPIP: Point? = nil,
                littleTip: Point? = nil, littlePIP: Point? = nil) {
        self.wrist = wrist
        self.thumbTip = thumbTip; self.thumbIP = thumbIP; self.thumbMP = thumbMP
        self.indexTip = indexTip; self.indexPIP = indexPIP; self.indexMCP = indexMCP
        self.middleTip = middleTip; self.middlePIP = middlePIP; self.middleMCP = middleMCP
        self.ringTip = ringTip; self.ringPIP = ringPIP
        self.littleTip = littleTip; self.littlePIP = littlePIP
    }
}

/// Classifies a pose from the joints (stateless; see `HandPoseGestureDetector`).
public enum HandPoseClassifier {
    /// How much more dominant one axis must be than the other to count as horizontal or vertical.
    static let axisDominance = 1.3

    public static func classify(_ j: HandJoints) -> HandPose? {
        guard let wrist = j.wrist else { return nil }
        func d(_ a: HandJoints.Point, _ b: HandJoints.Point) -> Double { hypot(a.x - b.x, a.y - b.y) }
        guard let palmRef = j.middleMCP ?? j.indexMCP else { return nil }
        let size = d(wrist, palmRef)
        guard size > 0 else { return nil }

        /// `true` extended, `false` curled, `nil` no data.
        func extended(_ tip: HandJoints.Point?, _ pip: HandJoints.Point?) -> Bool? {
            guard let tip, let pip else { return nil }
            let ratio = d(tip, wrist) / max(d(pip, wrist), 1e-9)
            if ratio > 1.15 { return true }
            if ratio < 1.05 { return false }
            return nil
        }
        let index = extended(j.indexTip, j.indexPIP)
        let others = [extended(j.middleTip, j.middlePIP), extended(j.ringTip, j.ringPIP), extended(j.littleTip, j.littlePIP)]
        let othersCurled = others.filter { $0 == false }.count
        let othersExtended = others.contains(true)

        // ✋ Open palm: all four fingers extended.
        if index == true, others.allSatisfy({ $0 == true }) { return .openPalm }

        func horizontal(from base: HandJoints.Point, to tip: HandJoints.Point, minLength: Double) -> HandPose? {
            let dx = tip.x - base.x, dy = tip.y - base.y
            guard hypot(dx, dy) >= minLength, abs(dx) > abs(dy) * axisDominance else { return nil }
            return dx > 0 ? .pointRight : .pointLeft
        }

        // 👉 Index finger pointing with the rest curled.
        if index == true, !othersExtended, othersCurled >= 2,
           let tip = j.indexTip, let base = j.indexMCP ?? j.indexPIP,
           let pose = horizontal(from: base, to: tip, minLength: size * 0.45) {
            return pose
        }

        // Closed fist: the thumb decides (up = 👍, sideways = 👉/👈).
        guard index == false, !othersExtended, othersCurled >= 2,
              let tip = j.thumbTip, let base = j.thumbMP ?? j.thumbIP else { return nil }
        // The thumb must stick out of the fist.
        let knuckle = j.indexMCP ?? palmRef
        guard d(tip, knuckle) >= size * 0.55 else { return nil }
        let dx = tip.x - base.x, dy = tip.y - base.y
        guard hypot(dx, dy) >= size * 0.25 else { return nil }
        if dy > 0, dy > abs(dx) * axisDominance { return .thumbUp }
        if abs(dx) > abs(dy) * axisDominance { return dx > 0 ? .pointRight : .pointLeft }
        return nil
    }
}

/// Turns per-frame poses into commands: the pose must be held for a moment (avoids false positives while
/// moving the hand), fires only once per gesture and re-arms when the pose changes or the hand drops.
public struct HandPoseGestureDetector: Sendable {
    /// How long 👉 👈 👍 must be held.
    public var holdTime: TimeInterval
    /// Time for ✋ (longer: the palm shows up when moving the hand into or out of frame).
    public var palmHoldTime: TimeInterval
    /// Detection gaps tolerated without losing the pose (stray misclassified frames).
    public var dropoutTolerance: TimeInterval
    public var cooldown: TimeInterval

    private var current: HandPose?
    private var since: TimeInterval = 0
    private var lastSeen: TimeInterval = -.infinity
    private var fired = false
    private var lastFire: TimeInterval = -.infinity

    public init(holdTime: TimeInterval = 0.4, palmHoldTime: TimeInterval = 0.8,
                dropoutTolerance: TimeInterval = 0.2, cooldown: TimeInterval = 0.8) {
        self.holdTime = holdTime
        self.palmHoldTime = palmHoldTime
        self.dropoutTolerance = dropoutTolerance
        self.cooldown = cooldown
    }

    public mutating func feed(_ pose: HandPose?, at time: TimeInterval) -> HandsFreeCommand? {
        if pose == current, pose != nil {
            lastSeen = time
        } else if time - lastSeen > dropoutTolerance || current == nil {
            // Confirmed pose change (or hand gone): re-arm.
            current = pose
            since = time
            lastSeen = pose == nil ? -.infinity : time
            fired = false
            return nil
        } else {
            return nil // Stray different frame: ignored.
        }
        guard let current, !fired, time - lastFire >= cooldown else { return nil }
        let hold = current == .openPalm ? palmHoldTime : holdTime
        guard time - since >= hold else { return nil }
        fired = true
        lastFire = time
        return current.command
    }
}
