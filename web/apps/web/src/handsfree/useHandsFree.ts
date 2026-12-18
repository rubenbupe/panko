import * as React from "react";
import type { HandsFree } from "../state/settings";
import type { HandsFreeCommand } from "./gestures";

/** a secure context with a camera API (camera.ts, MediaPipe and the gesture logic load only once it's turned on) */
const cameraSupported = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;

/**
 * - `consent`: waiting for the user to read why the camera is needed (then the browser asks)
 * - `loading`: starting the camera and downloading MediaPipe (first time only)
 * - `running`, `denied` (permission refused), `unavailable` (no camera, no WebAssembly, no MediaPipe files)
 */
export type HandsFreeStatus = "off" | "consent" | "loading" | "running" | "denied" | "unavailable";

/** the explanation is shown once per page load; a browser that already granted the camera skips it */
let explained = false;

async function cameraGranted(): Promise<boolean> {
	try {
		const p = await navigator.permissions?.query({ name: "camera" as PermissionName });
		return p?.state === "granted";
	} catch {
		return false;
	}
}

function usePageVisible() {
	const [visible, setVisible] = React.useState(() => typeof document === "undefined" || document.visibilityState === "visible");
	React.useEffect(() => {
		const on = () => setVisible(document.visibilityState === "visible");
		document.addEventListener("visibilitychange", on);
		return () => document.removeEventListener("visibilitychange", on);
	}, []);
	return visible;
}

/**
 * Camera hands-free in cook mode: runs only while cook mode is open, the mode is face or hand and the tab is visible;
 * the camera stops as soon as any of those changes. `onCommand` gets each recognised gesture.
 */
export function useHandsFreeCamera(mode: HandsFree, open: boolean, sensitivity: number, onCommand: (c: HandsFreeCommand) => void) {
	const visible = usePageVisible();
	const [status, setStatus] = React.useState<HandsFreeStatus>("off");
	const [tracking, setTracking] = React.useState(false);
	const [pulse, setPulse] = React.useState(0);
	const [consented, setConsented] = React.useState(explained);
	const commandRef = React.useRef(onCommand);
	commandRef.current = onCommand;
	const sensitivityRef = React.useRef(sensitivity);
	sensitivityRef.current = sensitivity;
	const camera = mode !== "off" && open;

	// a new mode (or reopening cook mode) tries again after a refusal or a failure
	React.useEffect(() => {
		setStatus("off");
	}, [mode, open]);

	React.useEffect(() => {
		if (!camera || consented) return;
		if (!cameraSupported()) return setStatus("unavailable");
		let live = true;
		void cameraGranted().then((granted) => {
			if (!live) return;
			if (granted) {
				explained = true;
				setConsented(true);
			} else setStatus("consent");
		});
		return () => {
			live = false;
		};
	}, [camera, consented]);

	const failed = status === "denied" || status === "unavailable";
	React.useEffect(() => {
		if (mode === "off" || !camera || !consented || !visible || failed) return;
		const abort = new AbortController();
		let stop: (() => void) | undefined;
		setStatus("loading");
		import("./camera").then(({ startCamera }) =>
			startCamera(
			mode,
			{
				onCommand: (c) => {
					setPulse((n) => n + 1);
					commandRef.current(c);
				},
				onTracking: setTracking,
				sensitivity: () => sensitivityRef.current,
			},
			abort.signal,
		)).then(
			(s) => {
				if (abort.signal.aborted) return s();
				stop = s;
				setStatus("running");
			},
			(e) => {
				if (abort.signal.aborted) return;
				const kind = (e as { kind?: unknown })?.kind;
				setStatus(kind === "denied" ? "denied" : "unavailable");
			},
		);
		return () => {
			abort.abort();
			stop?.();
			setTracking(false);
		};
	}, [camera, consented, visible, failed, mode]);

	return {
		status: camera ? status : ("off" as const),
		tracking,
		pulse,
		/** the user read the explanation: ask the browser */
		consent: () => {
			explained = true;
			setConsented(true);
		},
	};
}
