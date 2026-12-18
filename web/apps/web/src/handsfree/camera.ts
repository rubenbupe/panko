/**
 * Camera hands-free engine (as iOS HandsFree.swift and Android ui/cook/HandsFreeCamera.kt): the front camera at low
 * resolution, ~15 analysed frames per second, MediaPipe's hand or face landmarker running in the page. Frames never
 * leave the device and nothing is recorded.
 *
 * MediaPipe isn't part of the app's bundle: its ESM build, its WASM and the two models are self-hosted next to the
 * app under `mediapipe/<version>/` (mediapipe-plugin.ts copies them at build time) and only fetched the first time
 * hands-free is turned on; the service worker then keeps them for offline use (sw-plugin.ts).
 */
import { HandPoseGestureDetector, MouthOpenDetector, WinkGestureDetector, classifyHandPose, faceSignalsFromBlendshapes, jointsFromLandmarks, type HandsFreeCommand } from "./gestures";

/** `mediapipe/<version>/`, or null when the build couldn't include MediaPipe (vite.config.ts) */
declare const __PANKO_MEDIAPIPE_DIR__: string | null;

export type CameraMode = "face" | "hand";

export class HandsFreeError extends Error {
	constructor(readonly kind: "denied" | "unavailable", cause?: unknown) {
		super(kind, { cause });
	}
}

/* the little of @mediapipe/tasks-vision this uses (the module is loaded at runtime from the self-hosted copy) */
type Landmark = { x: number; y: number };
type Category = { categoryName: string; score: number };
type Result = { landmarks?: Landmark[][]; faceBlendshapes?: { categories: Category[] }[] };
interface Landmarker {
	detectForVideo(video: HTMLVideoElement, timestamp: number): Result;
	close(): void;
}
type Fileset = { wasmLoaderPath: string; wasmBinaryPath: string };
type Factory = { createFromOptions(fileset: Fileset, options: Record<string, unknown>): Promise<Landmarker> };
type Vision = { HandLandmarker: Factory; FaceLandmarker: Factory };

const FRAME_INTERVAL_MS = 66;

const assetUrl = (file: string) => {
	const dir = typeof __PANKO_MEDIAPIPE_DIR__ === "string" ? __PANKO_MEDIAPIPE_DIR__ : null;
	if (!dir) throw new HandsFreeError("unavailable");
	return new URL(dir + file, document.baseURI).href;
};

let vision: Promise<Vision> | null = null;
const loadVision = () => (vision ??= import(/* @vite-ignore */ assetUrl("vision_bundle.mjs")) as Promise<Vision>);

async function createLandmarker(mode: CameraMode): Promise<Landmarker> {
	const v = await loadVision();
	const fileset: Fileset = { wasmLoaderPath: assetUrl("vision_wasm_internal.js"), wasmBinaryPath: assetUrl("vision_wasm_internal.wasm") };
	const create = (delegate: "GPU" | "CPU") =>
		mode === "hand"
			? v.HandLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: assetUrl("hand_landmarker.task"), delegate }, runningMode: "VIDEO", numHands: 1 })
			: v.FaceLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: assetUrl("face_landmarker.task"), delegate }, runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true });
	// the GPU is faster where WebGL works; the CPU everywhere else
	return create("GPU").catch(() => create("CPU"));
}

export type CameraCallbacks = {
	onCommand: (command: HandsFreeCommand) => void;
	onTracking: (seen: boolean) => void;
	/** read on every frame: changing it doesn't restart the camera */
	sensitivity: () => number;
};

const cameraSupported = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;

/**
 * Starts the front camera and the landmarker for `mode`; resolves to a stop function. Rejects with a HandsFreeError
 * ("denied" when the camera permission is refused, "unavailable" otherwise). `signal` aborts a start in progress.
 */
export async function startCamera(mode: CameraMode, cb: CameraCallbacks, signal: AbortSignal): Promise<() => void> {
	if (!cameraSupported()) throw new HandsFreeError("unavailable");
	let stream: MediaStream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({
			audio: false,
			video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 30 } },
		});
	} catch (e) {
		const name = (e as { name?: string }).name;
		throw new HandsFreeError(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable", e);
	}
	const stopStream = () => stream.getTracks().forEach((t) => t.stop());
	if (signal.aborted) {
		stopStream();
		throw new DOMException("aborted", "AbortError");
	}
	let landmarker: Landmarker;
	try {
		landmarker = await createLandmarker(mode);
	} catch (e) {
		stopStream();
		throw e instanceof HandsFreeError ? e : new HandsFreeError("unavailable", e);
	}
	if (signal.aborted) {
		stopStream();
		landmarker.close();
		throw new DOMException("aborted", "AbortError");
	}

	// never shown: the frames only feed the landmarker
	const video = document.createElement("video");
	video.muted = true;
	video.playsInline = true;
	video.srcObject = stream;
	await video.play().catch(() => undefined);

	const pose = new HandPoseGestureDetector();
	const mouth = new MouthOpenDetector();
	let sensitivity = cb.sensitivity();
	let wink = WinkGestureDetector.withSensitivity(sensitivity);
	let lastTracking: boolean | null = null;
	let lastFrame = 0;
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const tick = () => {
		if (stopped) return;
		const now = performance.now();
		if (now - lastFrame >= FRAME_INTERVAL_MS && video.readyState >= 2 && video.videoWidth > 0) {
			lastFrame = now;
			const time = now / 1000;
			let seen = false;
			let command: HandsFreeCommand | null = null;
			try {
				const result = landmarker.detectForVideo(video, now);
				if (mode === "hand") {
					const hand = result.landmarks?.[0];
					const joints = hand ? jointsFromLandmarks(hand, video.videoWidth, video.videoHeight) : null;
					seen = !!joints;
					command = pose.feed(joints ? classifyHandPose(joints) : null, time);
				} else {
					const s = cb.sensitivity();
					if (s !== sensitivity) {
						sensitivity = s;
						wink = WinkGestureDetector.withSensitivity(s);
					}
					const shapes = result.faceBlendshapes?.[0]?.categories;
					const face = shapes ? faceSignalsFromBlendshapes(shapes) : null;
					seen = !!face;
					// both detectors see every frame
					const winked = wink.feed(face?.leftEye ?? null, face?.rightEye ?? null, time);
					const jaw = mouth.feed(face?.mouth ?? null, time);
					command = winked ?? jaw;
				}
			} catch {
				/* a bad frame: the next one */
			}
			if (seen !== lastTracking) {
				lastTracking = seen;
				cb.onTracking(seen);
			}
			if (command) cb.onCommand(command);
		}
		timer = setTimeout(tick, FRAME_INTERVAL_MS / 2);
	};
	tick();

	return () => {
		stopped = true;
		clearTimeout(timer);
		stopStream();
		video.srcObject = null;
		landmarker.close();
	};
}
