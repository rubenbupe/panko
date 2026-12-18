/**
 * PWA (B4): registers the service worker generated at build time (dist/sw.js) and announces when a new
 * version is waiting: "New version available" → Update reloads with the new SW.
 */
import { toast } from "@panko/ui/react";
import { t } from "./i18n";

export function registerServiceWorker() {
	if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
	let reloading = false;
	navigator.serviceWorker.addEventListener("controllerchange", () => {
		if (reloading) return;
		reloading = true;
		window.location.reload();
	});
	const announce = (worker: ServiceWorker) =>
		toast(t("library.pwa.update"), {
			description: t("library.pwa.updateHint"),
			duration: Infinity,
			action: { label: t("library.pwa.updateAction"), onClick: () => worker.postMessage("skip-waiting") },
		});
	window.addEventListener("load", () => {
		navigator.serviceWorker
			.register("./sw.js")
			.then((reg) => {
				if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
				reg.addEventListener("updatefound", () => {
					const w = reg.installing;
					w?.addEventListener("statechange", () => {
						if (w.state === "installed" && navigator.serviceWorker.controller) announce(w);
					});
				});
				// look for a new version when the app comes back to the foreground
				document.addEventListener("visibilitychange", () => {
					if (document.visibilityState === "visible") void reg.update().catch(() => undefined);
				});
			})
			.catch(() => undefined);
	});
}
