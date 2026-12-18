import { describe, expect, test } from "bun:test";
import {
	HandPoseGestureDetector,
	MouthOpenDetector,
	WINK,
	WinkGestureDetector,
	classifyHandPose,
	faceSignalsFromBlendshapes,
	jointsFromLandmarks,
	type HandJoints,
	type HandPose,
	type HandsFreeCommand,
} from "./gestures";

// same cases as iOS PankoKit and Android HandsFreeGesturesTest

const pt = (x: number, y: number) => ({ x, y });
/** closed fist held vertically: wrist at (0, 0), y up, x to the user's right, hand "size" 100 */
const fist = (): HandJoints => ({
	wrist: pt(0, 0),
	indexTip: pt(-15, 70),
	indexPIP: pt(-20, 115),
	indexMCP: pt(-20, 95),
	middleTip: pt(0, 70),
	middlePIP: pt(0, 118),
	middleMCP: pt(0, 100),
	ringTip: pt(15, 68),
	ringPIP: pt(18, 112),
	littleTip: pt(28, 62),
	littlePIP: pt(32, 100),
});

describe("hand poses", () => {
	test("thumb up", () => {
		expect(classifyHandPose({ ...fist(), thumbMP: pt(-40, 70), thumbIP: pt(-45, 110), thumbTip: pt(-48, 150) })).toBe("thumbUp");
	});
	test("thumb sideways points", () => {
		expect(classifyHandPose({ ...fist(), thumbMP: pt(-30, 70), thumbIP: pt(10, 75), thumbTip: pt(60, 78) })).toBe("pointRight");
		expect(classifyHandPose({ ...fist(), thumbMP: pt(-30, 70), thumbIP: pt(-70, 72), thumbTip: pt(-115, 74) })).toBe("pointLeft");
	});
	test("index pointing", () => {
		const j: HandJoints = {
			wrist: pt(0, 0),
			thumbTip: pt(40, 40),
			thumbIP: pt(30, 35),
			thumbMP: pt(20, 25),
			indexTip: pt(170, 60),
			indexPIP: pt(110, 58),
			indexMCP: pt(80, 55),
			middleTip: pt(70, 30),
			middlePIP: pt(110, 35),
			middleMCP: pt(100, 0),
			ringTip: pt(65, 10),
			ringPIP: pt(105, 10),
			littleTip: pt(60, -10),
			littlePIP: pt(95, -15),
		};
		expect(classifyHandPose(j)).toBe("pointRight");
	});
	test("open palm", () => {
		const j: HandJoints = {
			wrist: pt(0, 0),
			thumbTip: pt(-80, 90),
			thumbIP: pt(-60, 70),
			thumbMP: pt(-40, 50),
			indexTip: pt(-30, 190),
			indexPIP: pt(-25, 140),
			indexMCP: pt(-20, 95),
			middleTip: pt(0, 200),
			middlePIP: pt(0, 145),
			middleMCP: pt(0, 100),
			ringTip: pt(25, 190),
			ringPIP: pt(20, 140),
			littleTip: pt(50, 165),
			littlePIP: pt(40, 125),
		};
		expect(classifyHandPose(j)).toBe("openPalm");
	});
	test("a relaxed hand is nothing", () => {
		expect(classifyHandPose(fist())).toBeNull();
		expect(classifyHandPose({})).toBeNull();
	});
	test("landmarks are flipped to the user's side", () => {
		const points = Array.from({ length: 21 }, (_, i) => (i === 8 ? pt(0.1, 0.2) : pt(0.5, 0.5)));
		expect(jointsFromLandmarks(points, 200, 100)!.indexTip!.x).toBeCloseTo(180);
		expect(jointsFromLandmarks(points, 200, 100)!.indexTip!.y).toBeCloseTo(80);
		expect(jointsFromLandmarks(points, 200, 100, true)!.indexTip!.x).toBeCloseTo(20);
		expect(jointsFromLandmarks(points.slice(0, 5), 200, 100)).toBeNull();
	});
});

const runPoses = (d: HandPoseGestureDetector, poses: (HandPose | null)[], start = 0) =>
	poses.flatMap((p, i) => d.feed(p, start + i / 15) ?? []);
const rep = <T,>(v: T, n: number): T[] => Array.from({ length: n }, () => v);

describe("hand pose detector", () => {
	test("a held pose fires once", () => {
		expect(runPoses(new HandPoseGestureDetector(), rep<HandPose>("pointRight", 15))).toEqual(["next"]);
	});
	test("a brief pose is ignored", () => {
		expect(runPoses(new HandPoseGestureDetector(), [...rep<HandPose>("thumbUp", 3), ...rep(null, 10)])).toEqual([]);
	});
	test("a one-frame dropout keeps the pose", () => {
		const l: HandPose = "pointLeft";
		expect(runPoses(new HandPoseGestureDetector(), [l, l, l, null, l, l, l, l])).toEqual(["previous"]);
	});
	test("the palm needs a longer hold", () => {
		expect(runPoses(new HandPoseGestureDetector(), [...rep<HandPose>("openPalm", 9), ...rep(null, 6)])).toEqual([]);
		expect(runPoses(new HandPoseGestureDetector(), rep<HandPose>("openPalm", 16))).toEqual(["toggleTimer"]);
	});
	test("thumb up toggles the ingredients", () => {
		expect(runPoses(new HandPoseGestureDetector(), rep<HandPose>("thumbUp", 10))).toEqual(["toggleIngredients"]);
	});
	test("repeats after lowering the hand", () => {
		const one = [...rep<HandPose>("pointRight", 9), ...rep(null, 8)];
		expect(runPoses(new HandPoseGestureDetector(), [...one, ...one])).toEqual(["next", "next"]);
	});
});

type Eyes = [number, number] | null;
const ft = 1 / 30;
const open: Eyes = [0.05, 0.05];
const frames = (e: Eyes, n: number): Eyes[] => rep(e, n);
const wink = (right: boolean, n = 9) => frames(right ? [0.2, 0.9] : [0.9, 0.2], n);
const runEyes = (d: WinkGestureDetector, s: Eyes[], start = 0): HandsFreeCommand[] =>
	s.flatMap((e, i) => d.feed(e?.[0] ?? null, e?.[1] ?? null, start + i * ft) ?? []);

describe("winks", () => {
	test("right wink is next, left is previous", () => {
		expect(runEyes(new WinkGestureDetector(), [...frames(open, 5), ...wink(true), ...frames(open, 5)])).toEqual(["next"]);
		expect(runEyes(new WinkGestureDetector(), [...frames(open, 5), ...wink(false), ...frames(open, 5)])).toEqual(["previous"]);
	});
	test("subtle and squinting winks count", () => {
		const relaxed = frames([0.2, 0.2], 5);
		expect(runEyes(new WinkGestureDetector(), [...relaxed, ...frames([0.28, 0.55], 8), ...relaxed])).toEqual(["next"]);
		const rest = frames([0.1, 0.1], 10);
		expect(runEyes(new WinkGestureDetector(), [...rest, ...frames([0.15, 0.32], 6), ...rest])).toEqual(["next"]);
		const squint = frames([0.3, 0.3], 10);
		expect(runEyes(new WinkGestureDetector(), [...squint, ...frames([0.62, 0.35], 6), ...squint])).toEqual(["previous"]);
	});
	test("the other eye closing along is still a wink", () => {
		const rest = frames([0.05, 0.05], 10);
		const w: Eyes[] = [[0.15, 0.15], [0.25, 0.3], [0.35, 0.6], [0.4, 0.85], [0.4, 0.9], [0.35, 0.8], [0.25, 0.4], [0.12, 0.1]];
		expect(runEyes(new WinkGestureDetector(), [...rest, ...w, ...rest])).toEqual(["next"]);
	});
	test("blinks, long and too-short closures are ignored", () => {
		const together = [...frames(open, 5), ...frames([0.9, 0.9], 6), ...frames(open, 5)];
		const staggered = [...frames([0.1, 0.7], 1), ...frames([0.9, 0.9], 6), ...frames(open, 5)];
		expect(runEyes(new WinkGestureDetector(), [...together, ...staggered])).toEqual([]);
		expect(runEyes(new WinkGestureDetector(), [...frames(open, 5), ...wink(true, 45), ...frames(open, 5)])).toEqual([]);
		expect(runEyes(new WinkGestureDetector(), [...frames(open, 5), ...wink(true, 2), ...frames(open, 5)])).toEqual([]);
		expect(runEyes(new WinkGestureDetector(), [...frames(open, 5), ...wink(true)])).toEqual([]);
	});
	test("cooldown between winks", () => {
		const d = new WinkGestureDetector();
		expect(runEyes(d, [...frames(open, 3), ...wink(true), ...frames(open, 3), ...wink(false), ...frames(open, 3)])).toEqual(["next"]);
		expect(runEyes(d, [...frames(open, 3), ...wink(false), ...frames(open, 3)], 3)).toEqual(["previous"]);
	});
	test("losing the face cancels a wink", () => {
		expect(runEyes(new WinkGestureDetector(), [...frames(open, 3), ...wink(true, 4), null, ...frames(open, 3)])).toEqual([]);
	});
	test("sensitivity scales the threshold", () => {
		expect(WinkGestureDetector.withSensitivity(2).closeDelta).toBeCloseTo(WINK.closeDelta / 2);
		expect(WinkGestureDetector.withSensitivity(0.1).closeDelta).toBeCloseTo(WINK.closeDelta / 0.4);
	});
});

describe("mouth", () => {
	const run = (d: MouthOpenDetector, s: [number | null, number][]) => s.flatMap(([o, t]) => d.feed(o, t) ?? []);
	test("held wide open toggles", () => {
		expect(run(new MouthOpenDetector(), [[0, 0], [0.8, 0.1], [0.8, 0.3], [0.8, 0.45]])).toEqual(["toggleIngredients"]);
	});
	test("talking, moderate opening and a lost face are ignored", () => {
		expect(run(new MouthOpenDetector(), [[0, 0], [0.7, 0.1], [0.1, 0.2], [0.7, 0.3], [0.1, 0.4]])).toEqual([]);
		expect(run(new MouthOpenDetector(), [[0, 0], [0.4, 0.1], [0.4, 1]])).toEqual([]);
		expect(run(new MouthOpenDetector(), [[0, 0], [0.8, 0.1], [null, 0.2], [0.8, 0.5]])).toEqual([]);
	});
	test("must close again, and the cooldown applies", () => {
		const d = new MouthOpenDetector();
		expect(run(d, [[0.8, 0], [0.8, 0.5]])).toEqual([]);
		expect(run(d, [[0, 0.6], [0.8, 0.7], [0.8, 1]])).toEqual(["toggleIngredients"]);
		expect(run(d, [[0, 1.1], [0.8, 1.2], [0.8, 1.6]])).toEqual([]);
	});
});

test("blendshape sides follow the face (web)", () => {
	const shapes = [
		{ categoryName: "eyeBlinkLeft", score: 0.9 },
		{ categoryName: "eyeBlinkRight", score: 0.1 },
		{ categoryName: "jawOpen", score: 0.3 },
	];
	expect(faceSignalsFromBlendshapes(shapes)).toEqual({ leftEye: 0.9, rightEye: 0.1, mouth: 0.3 });
	expect(faceSignalsFromBlendshapes(shapes, true)).toEqual({ leftEye: 0.1, rightEye: 0.9, mouth: 0.3 });
	expect(faceSignalsFromBlendshapes([{ categoryName: "jawOpen", score: 0.3 }])).toBeNull();
});
