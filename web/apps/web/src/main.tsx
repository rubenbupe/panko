import * as React from "react";
import { createRoot } from "react-dom/client";
import { ModeProvider, Toaster, TooltipProvider, useIsMobile } from "@panko/ui/react";
import "./styles.css";
import "./features.css";
import { App } from "./App";
import { applyAccent } from "./state/settings";
import { boot } from "./data/store";
import { loadSession } from "./data/session";
import { electLeader } from "./data/tabs";
import { installSync } from "./data/sync";
import { installCutouts } from "./data/cutouts";
import { installCardDesignSync } from "./data/cardDesignSync";
import { registerServiceWorker } from "./pwa";
import { adoptPathLinks, adoptShareTarget } from "./router";
import { getLang, loadLanguage, setShippedLanguages, subscribeLang, t } from "./i18n";

// only the languages whose catalogs this build ships (./i18n/locales/<lang>/) can be picked or detected
setShippedLanguages(Object.keys(import.meta.glob("./i18n/locales/*/common.json")).map((p) => p.split("/")[3]!));

adoptPathLinks();
adoptShareTarget();

// the saved accent (Settings → App color) before the first paint
applyAccent();

// ?mode=dark|light previews a mode without remembering it (screenshots, links)
const forced = new URLSearchParams(window.location.search).get("mode");
const modeOptions = forced === "dark" || forced === "light" ? { defaultMode: forced as "dark" | "light", persist: false } : {};

const root = createRoot(document.getElementById("root")!);

/** the whole app again when the language changes (rare): screens only call t() while rendering */
function LanguageRoot({ children }: { children: React.ReactNode }) {
	const lang = React.useSyncExternalStore(subscribeLang, getLang, getLang);
	return <React.Fragment key={lang}>{children}</React.Fragment>;
}

/** on mobile, toasts appear above the bottom tabs */
function Notices() {
	const mobile = useIsMobile();
	const above = mobile ? { bottom: "calc(4.75rem + env(safe-area-inset-bottom))" } : undefined;
	return <Toaster offset={above} mobileOffset={above} />;
}

function render(node: () => React.ReactNode) {
	const Node = () => <>{node()}</>;
	root.render(
		<React.StrictMode>
			<ModeProvider storageKey="panko-mode" {...modeOptions}>
				<TooltipProvider>
					<LanguageRoot>
						<Node />
					</LanguageRoot>
					<Notices />
				</TooltipProvider>
			</ModeProvider>
		</React.StrictMode>,
	);
}

// everything lives in IndexedDB: load it before the first screen (no login, ever)
Promise.all([loadLanguage(), boot(), loadSession()])
	.then(() => {
		installSync();
		installCutouts();
		installCardDesignSync();
		electLeader();
		render(() => <App />);
	})
	.catch((e: unknown) => {
		console.error(e);
		render(() => (
			<main className="grid min-h-dvh place-items-center bg-background p-page text-center">
				<div className="grid max-w-md gap-2">
					<h1 className="font-display text-2xl font-extrabold text-navy">{t("common.boot.title")}</h1>
					<p className="text-body">{t("common.boot.body")}</p>
					<p className="text-sm text-muted">{e instanceof Error ? e.message : String(e)}</p>
				</div>
			</main>
		));
	});

registerServiceWorker();
