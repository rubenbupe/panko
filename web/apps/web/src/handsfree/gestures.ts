/**
 * Camera hands-free gestures for cook mode: a port of iOS PankoKit (HandPoseGestures.swift, HandsFreeGestures.swift)
 * and Android core/HandsFreeGestures.kt, with the same thresholds. Pure state machines: the camera side (camera.ts)
 * feeds them per frame. Times in seconds.
 */

export type HandsFreeCommand = "next" | "previous" | "toggleTimer" | "toggleIngredients";

/** 👉 👈 👍 ✋ */
export type HandPose = "pointRight" | "pointLeft" | "thumbUp" | "openPalm";

export const POSE_COMMAND: Record<HandPose, HandsFreeCommand> = {
	pointRight: "next",
	pointLeft: "previous",
	thumbUp: "toggleIngredients",
	openPalm: "toggleTimer",
};

export type Pt = { x: number; y: number };

/**
 * Hand points in an isotropic space (pixels of the frame), with y going up and x growing toward the **user's** right
 * (as a selfie). Missing = joint not seen.
 */
export type HandJoints = {
	wrist?: Pt;
	thumbTip?: Pt;
	thumbIP?: Pt;
	thumbMP?: Pt;
	indexTip?: Pt;
	indexPIP?: Pt;
	indexMCP?: Pt;
	middleTip?: Pt;
	middlePIP?: Pt;
	middleMCP?: Pt;
	ringTip?: Pt;
	ringPIP?: Pt;
	littleTip?: Pt;
	littlePIP?: Pt;
};

/**
 * From the 21 landmarks of MediaPipe's hand landmarker (normalized 0…1, y down) on a `width`×`height` frame.
 * `mirrored` = the frame is already mirrored like a selfie; a raw camera frame isn't, so x is flipped to grow toward
 * the user's right.
 */
export function jointsFromLandmarks(points: readonly { x: number; y: number }[], width: number, height: number, mirrored = false): HandJoints | null {
	if (points.length < 21 || width <= 0 || height <= 0) return null;
	const p = (i: number): Pt => ({ x: (mirrored ? points[i]!.x : 1 - points[i]!.x) * width, y: (1 - points[i]!.y) * height });
	return {
		wrist: p(0),
		thumbTip: p(4),
		thumbIP: p(3),
		thumbMP: p(2),
		indexTip: p(8),
		indexPIP: p(6),
		indexMCP: p(5),
		middleTip: p(12),
		middlePIP: p(10),
		middleMCP: p(9),
		ringTip: p(16),
		ringPIP: p(14),
		littleTip: p(20),
		littlePIP: p(18),
	};
}

/** How much more dominant one axis must be than the other to count as horizontal or vertical. */
const AXIS_DOMINANCE = 1.3;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Classifies a pose from the joints (stateless; see HandPoseGestureDetector). */
export function classifyHandPose(j: HandJoints): HandPose | null {
	const wrist = j.wrist;
	const palmRef = j.middleMCP ?? j.indexMCP;
	if (!wrist || !palmRef) return null;
	const size = dist(wrist, palmRef);
	if (size <= 0) return null;

	/** true extended, false curled, null no data */
	const extended = (tip?: Pt, pip?: Pt): boolean | null => {
		if (!tip || !pip) return null;
		const ratio = dist(tip, wrist) / Math.max(dist(pip, wrist), 1e-9);
		if (ratio > 1.15) return true;
		if (ratio < 1.05) return false;
		return null;
	};
	const index = extended(j.indexTip, j.indexPIP);
	const others = [extended(j.middleTip, j.middlePIP), extended(j.ringTip, j.ringPIP), extended(j.littleTip, j.littlePIP)];
	const othersCurled = others.filter((o) => o === false).length;
	const othersExtended = others.includes(true);

	// ✋ open palm: all four fingers extended
	if (index === true && others.every((o) => o === true)) return "openPalm";

	const horizontal = (base: Pt, tip: Pt, minLength: number): HandPose | null => {
		const dx = tip.x - base.x;
		const dy = tip.y - base.y;
		if (Math.hypot(dx, dy) < minLength || Math.abs(dx) <= Math.abs(dy) * AXIS_DOMINANCE) return null;
		return dx > 0 ? "pointRight" : "pointLeft";
	};

	// 👉 index finger pointing with the rest curled
	if (index === true && !othersExtended && othersCurled >= 2) {
		const base = j.indexMCP ?? j.indexPIP;
		if (j.indexTip && base) {
			const pose = horizontal(base, j.indexTip, size * 0.45);
			if (pose) return pose;
		}
	}

	// closed fist: the thumb decides (up = 👍, sideways = 👉/👈)
	if (index !== false || othersExtended || othersCurled < 2) return null;
	const tip = j.thumbTip;
	const base = j.thumbMP ?? j.thumbIP;
	if (!tip || !base) return null;
	// the thumb must stick out of the fist
	if (dist(tip, j.indexMCP ?? palmRef) < size * 0.55) return null;
	const dx = tip.x - base.x;
	const dy = tip.y - base.y;
	if (Math.hypot(dx, dy) < size * 0.25) return null;
	if (dy > 0 && dy > Math.abs(dx) * AXIS_DOMINANCE) return "thumbUp";
	if (Math.abs(dx) > Math.abs(dy) * AXIS_DOMINANCE) return dx > 0 ? "pointRight" : "pointLeft";
	return null;
}

/**
 * Per-frame poses → commands: the pose must be held for a moment (no false positives while moving the hand), fires
 * once per gesture and re-arms when the pose changes or the hand drops.
 */
export class HandPoseGestureDetector {
	private current: HandPose | null = null;
	private since = 0;
	private lastSeen = -Infinity;
	private fired = false;
	private lastFire = -Infinity;

	constructor(
		/** how long 👉 👈 👍 must be held */
		private readonly holdTime = 0.4,
		/** time for ✋ (longer: the palm shows up when moving the hand into or out of frame) */
		private readonly palmHoldTime = 0.8,
		/** detection gaps tolerated without losing the pose */
		private readonly dropoutTolerance = 0.2,
		private readonly cooldown = 0.8,
	) {}

	feed(pose: HandPose | null, time: number): HandsFreeCommand | null {
		if (pose !== null && pose === this.current) {
			this.lastSeen = time;
		} else if (time - this.lastSeen > this.dropoutTolerance || this.current === null) {
			// confirmed pose change (or hand gone): re-arm
			this.current = pose;
			this.since = time;
			this.lastSeen = pose === null ? -Infinity : time;
			this.fired = false;
			return null;
		} else {
			return null; // a stray different frame: ignored
		}
		const current = this.current;
		if (current === null || this.fired || time - this.lastFire < this.cooldown) return null;
		const hold = current === "openPalm" ? this.palmHoldTime : this.holdTime;
		if (time - this.since < hold) return null;
		this.fired = true;
		this.lastFire = time;
		return POSE_COMMAND[current];
	}
}

/**
 * **Mouth wide open** → toggleIngredients (face control). How open the mouth is per frame (0…1, MediaPipe's
 * `jawOpen`): counts when it stays over the threshold for a moment (talking opens less and for less time); it must
 * close again to re-arm.
 */
export class MouthOpenDetector {
	static readonly OPEN_THRESHOLD = 0.55;
	private armed = false;
	private openSince: number | null = null;
	private lastFire = -Infinity;

	constructor(
		readonly openThreshold = MouthOpenDetector.OPEN_THRESHOLD,
		private readonly closedThreshold = 0.25,
		private readonly holdTime = 0.3,
		private readonly cooldown = 1,
	) {}

	feed(open: number | null, time: number): HandsFreeCommand | null {
		if (open === null || !Number.isFinite(open)) {
			this.armed = false;
			this.openSince = null;
			return null;
		}
		if (open < this.closedThreshold) {
			this.armed = true;
			this.openSince = null;
			return null;
		}
		if (!this.armed || open < this.openThreshold) {
			this.openSince = null;
			return null;
		}
		const since = this.openSince ?? time;
		this.openSince = since;
		if (time - since < this.holdTime || time - this.lastFire < this.cooldown) return null;
		this.armed = false;
		this.openSince = null;
		this.lastFire = time;
		return "toggleIngredients";
	}
}

type WinkState = { kind: "waiting" } | { kind: "ready" } | { kind: "episode"; since: number; peakLeft: number; peakRight: number };

export const WINK = {
	closeDelta: 0.2,
	minAsymmetry: 0.12,
	reopenDelta: 0.1,
	maxOtherRatio: 0.65,
	maxBaseline: 0.45,
	/** seconds of calm frames whose median is each eye's rest level */
	restWindow: 2.5,
} as const;

const median = (xs: number[]): number => {
	const a = [...xs].sort((x, y) => x - y);
	const m = a.length >> 1;
	return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
};

/**
 * **Wink face control**: right-eye wink → next, left-eye wink → previous. Per frame, the closure (0 open … 1 closed)
 * of each of the **user's** eyes. Values are measured over each eye's rest level (the median of the last calm
 * seconds: webcam rest readings are noisy and often well above 0, so neither the minimum nor 0 works); each eyelid
 * movement is an episode classified when it ends by its peaks (the dominant eye over `closeDelta`, beating the other
 * by `minAsymmetry`, the other under `maxOtherRatio` of it). A blink doesn't count; nor does an eye closed too long.
 */
export class WinkGestureDetector {
	private state: WinkState = { kind: "waiting" };
	private lastFire = -Infinity;
	baselineLeft: number | null = null;
	baselineRight: number | null = null;
	private rest: { t: number; l: number; r: number }[] = [];

	constructor(
		readonly closeDelta: number = WINK.closeDelta,
		private readonly minAsymmetry: number = WINK.minAsymmetry,
		private readonly reopenDelta: number = WINK.reopenDelta,
		private readonly maxOtherRatio: number = WINK.maxOtherRatio,
		private readonly minWinkDuration = 0.08,
		private readonly maxWinkDuration = 1.3,
		private readonly cooldown = 0.7,
	) {}

	/** scales sensitivity: 1 = default, >1 = subtler gestures, <1 = more pronounced ones needed */
	static withSensitivity(sensitivity: number): WinkGestureDetector {
		const s = Math.min(Math.max(sensitivity, 0.4), 2.5);
		const k = 1 / s;
		return new WinkGestureDetector(
			WINK.closeDelta * k,
			WINK.minAsymmetry * k,
			WINK.reopenDelta * Math.max(k, 0.7),
			Math.min(0.8, WINK.maxOtherRatio + (s - 1) * 0.12),
		);
	}

	feed(left: number | null, right: number | null, time: number): HandsFreeCommand | null {
		if (left === null || right === null || !Number.isFinite(left) || !Number.isFinite(right)) {
			this.state = { kind: "waiting" };
			return null;
		}
		const bl = Math.min(this.baselineLeft ?? left, WINK.maxBaseline);
		const br = Math.min(this.baselineRight ?? right, WINK.maxBaseline);
		this.baselineLeft = bl;
		this.baselineRight = br;
		const l = left - bl;
		const r = right - br;
		const atRest = l < this.reopenDelta && r < this.reopenDelta;
		const s = this.state;
		if (s.kind === "waiting") {
			if (atRest) this.state = { kind: "ready" };
			this.learn(left, right, time);
			return null;
		}
		if (s.kind === "ready") {
			if (atRest) this.learn(left, right, time);
			else this.state = { kind: "episode", since: time, peakLeft: l, peakRight: r };
			return null;
		}
		const pl = Math.max(s.peakLeft, l);
		const pr = Math.max(s.peakRight, r);
		if (time - s.since > this.maxWinkDuration) {
			this.state = { kind: "waiting" }; // an eye closed for too long
			return null;
		}
		// ends when the dominant eye returns to rest (the other may lag a bit)
		const dominantRight = pr >= pl;
		if ((dominantRight ? r : l) >= this.reopenDelta) {
			this.state = { kind: "episode", since: s.since, peakLeft: pl, peakRight: pr };
			return null;
		}
		this.state = atRest ? { kind: "ready" } : { kind: "waiting" };
		const peak = dominantRight ? pr : pl;
		const other = dominantRight ? pl : pr;
		if (
			peak < this.closeDelta ||
			peak - other < this.minAsymmetry ||
			other > peak * this.maxOtherRatio ||
			time - s.since < this.minWinkDuration ||
			time - this.lastFire < this.cooldown
		)
			return null;
		this.lastFire = time;
		return dominantRight ? "next" : "previous";
	}

	/** rest level = median of the calm frames of the last `restWindow` seconds (not during an eyelid episode) */
	private learn(left: number, right: number, time: number) {
		this.rest.push({ t: time, l: left, r: right });
		while (this.rest.length && this.rest[0]!.t < time - WINK.restWindow) this.rest.shift();
		this.baselineLeft = Math.min(WINK.maxBaseline, median(this.rest.map((x) => x.l)));
		this.baselineRight = Math.min(WINK.maxBaseline, median(this.rest.map((x) => x.r)));
	}
}

export type FaceSignals = { leftEye: number; rightEye: number; mouth: number };

/**
 * On the web, MediaPipe's blendshape eye sides follow the face: `eyeBlinkLeft` is the **user's left** eye on a raw,
 * unmirrored webcam frame (checked on a real webcam; set to true if a build reports image-sided values).
 */
export const BLENDSHAPES_ARE_IMAGE_SIDED = false;

/** face-control signals from MediaPipe face landmarker blendshapes (`eyeBlinkLeft`, `eyeBlinkRight`, `jawOpen`) */
export function faceSignalsFromBlendshapes(categories: readonly { categoryName: string; score: number }[], mirrored = false): FaceSignals | null {
	const score = (name: string) => categories.find((c) => c.categoryName === name)?.score;
	const blinkLeft = score("eyeBlinkLeft");
	const blinkRight = score("eyeBlinkRight");
	if (blinkLeft === undefined || blinkRight === undefined) return null;
	const mouth = score("jawOpen") ?? 0;
	const swap = BLENDSHAPES_ARE_IMAGE_SIDED !== mirrored;
	return swap ? { leftEye: blinkRight, rightEye: blinkLeft, mouth } : { leftEye: blinkLeft, rightEye: blinkRight, mouth };
}
