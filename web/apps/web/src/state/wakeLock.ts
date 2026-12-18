import * as React from "react";

type Lock = { release: () => Promise<void> };
type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: "screen") => Promise<Lock> } };

/** whether this browser can keep the screen on (Screen Wake Lock API) */
export const wakeLockSupported = () => typeof navigator !== "undefined" && "wakeLock" in navigator;

/**
 * Keeps the screen on while `on` (Screen Wake Lock): the browser drops the lock when the page is hidden, so it is
 * taken again when the page comes back; released when `on` turns false or the component leaves.
 */
export function useWakeLock(on: boolean) {
	React.useEffect(() => {
		const api = (navigator as WakeLockNavigator).wakeLock;
		if (!on || !api) return;
		let lock: Lock | undefined;
		let done = false;
		const take = () => {
			if (done || document.visibilityState !== "visible") return;
			api.request("screen")
				.then((l) => {
					if (done) void l.release().catch(() => undefined);
					else lock = l;
				})
				.catch(() => undefined);
		};
		take();
		document.addEventListener("visibilitychange", take);
		return () => {
			done = true;
			document.removeEventListener("visibilitychange", take);
			void lock?.release().catch(() => undefined);
		};
	}, [on]);
}
