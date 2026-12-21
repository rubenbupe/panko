import * as React from "react";
import { flushSync } from "react-dom";
import { keepHeroFor, reducedMotion } from "./motion";

/**
 * a tiny hash router: #/recipes, #/recipe/<id>, #/edit/<id>, #/new… (works from any static folder). A query after
 * the path (#/recipe/<id>?space=<id>, the MCP's links) is kept in `query`.
 */
export type Route = { name: string; param?: string; rest?: string; query?: URLSearchParams };

/** the first, Spanish routes (bookmarks, old emails and invites) → the English ones */
const LEGACY_NAMES: Record<string, string> = {
	recetas: "recipes",
	receta: "recipe",
	editar: "edit",
	nueva: "new",
	etiqueta: "tag",
	compra: "shopping",
	descubrir: "discover",
	cuenta: "account",
	ajustes: "settings",
	entrar: "sign-in",
	invitacion: "invite",
	verificar: "verify-email",
	restablecer: "reset-password",
};
const LEGACY_PARAMS: Record<string, Record<string, string>> = {
	recipes: { "sin-carpeta": "unsorted" },
	"sign-in": { registro: "register", recuperar: "forgot" },
	account: { perfil: "profile", espacios: "spaces", dispositivos: "devices", conexiones: "connections" },
	settings: { ingredientes: "ingredients", cocina: "cooking", compra: "shopping", importacion: "import", sincronizacion: "sync", copia: "backup" },
};
const LEGACY_REST: Record<string, string> = { cocinar: "cook" };

/** an old Spanish address in English, or null when it already is */
function modernize(path: string): string | null {
	const [name = "", param, ...rest] = path.split("/");
	const n = LEGACY_NAMES[name] ?? name;
	const p = param !== undefined ? (LEGACY_PARAMS[n]?.[param] ?? param) : undefined;
	const r = rest.map((x) => LEGACY_REST[x] ?? x);
	const next = [n, ...(p !== undefined ? [p] : []), ...r].join("/");
	return next === path ? null : next;
}

function parse(hash: string): Route {
	const raw = hash.replace(/^#\/?/, "");
	const q = raw.indexOf("?");
	let path = q >= 0 ? raw.slice(0, q) : raw;
	const query = q >= 0 ? new URLSearchParams(raw.slice(q + 1)) : undefined;
	const modern = modernize(path);
	if (modern !== null) {
		path = modern;
		// the address bar shows the English one too (no new history entry)
		if (typeof window !== "undefined") window.history.replaceState(null, "", `#/${path}${q >= 0 ? raw.slice(q) : ""}`);
	}
	const [name = "recipes", param, ...rest] = path.split("/");
	return { name: name || "recipes", param: param ? decodeURIComponent(param) : undefined, rest: rest.length ? rest.join("/") : undefined, query };
}

/**
 * Server email links (AR §3.4): `/verify-email?token=…` and `/reset-password?token=…` are path routes;
 * they are mapped to the web app's hash routes before the first render.
 */
export function adoptPathLinks() {
	const { pathname, search } = window.location;
	const m = /\/(verify-email|reset-password)\/?$/.exec(pathname);
	if (!m) return;
	const token = new URLSearchParams(search).get("token") ?? "";
	const base = pathname.slice(0, m.index + 1);
	window.history.replaceState(null, "", `${base}#/${m[1]}/${encodeURIComponent(token)}`);
}

/**
 * The PWA share target (manifest `share_target`, GET): a page shared to Panko opens `./?url=…&text=…&title=…`.
 * Those become `#/import?url=…&text=…` (the same English route as `panko://import?url=`) before the first render,
 * and leave the address bar. Other query parameters (?mode=, ?lang=…) stay.
 */
export function adoptShareTarget() {
	const params = new URLSearchParams(window.location.search);
	const url = params.get("url")?.trim() ?? "";
	const text = params.get("text")?.trim() ?? "";
	if (!url && !text) return;
	const handoff = new URLSearchParams();
	if (url) handoff.set("url", url);
	if (text) handoff.set("text", text);
	for (const k of ["url", "text", "title"]) params.delete(k);
	const rest = params.toString();
	window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}#/import?${handoff.toString()}`);
}

/** what a share or an `#/import` link brings: a web address to import, or text to read as a recipe */
export function importHandoff(query: URLSearchParams | undefined): { kind: "url"; value: string } | { kind: "text"; value: string } | { kind: "files" } | null {
	// files shared to the app wait in the service worker's cache (data/sharedFiles.ts)
	if (query?.get("shared") === "1") return { kind: "files" };
	const url = query?.get("url")?.trim() ?? "";
	const text = query?.get("text")?.trim() ?? "";
	if (/^https?:\/\//i.test(url)) return { kind: "url", value: url };
	// many apps share a page as text with its address inside: a short text that is mostly the link is the link
	const found = /https?:\/\/\S+/i.exec(text)?.[0];
	if (found && text.replace(found, "").trim().length < 200) return { kind: "url", value: found };
	if (text) return { kind: "text", value: text };
	if (url) return { kind: "url", value: url };
	return null;
}

/** how deep a route is: the library and the tabs, a recipe, its editor (going up a level reads as going back) */
const depth = (r: Route) =>
	r.name === "recipe" ? (r.rest?.startsWith("history/") ? 3 : r.rest === "history" ? 2 : 1) : r.name === "edit" || r.name === "new" ? 2 : 0;

type ViewTransitionDoc = Document & { startViewTransition?: (update: () => void) => { finished: Promise<void> } };

export function useRoute(): Route {
	const [route, setRoute] = React.useState(() => parse(window.location.hash));
	const current = React.useRef(route);
	React.useEffect(() => {
		// the hashes visited in this tab, so the browser's back reads as going back (and gets its scroll back)
		const trail: { hash: string; scroll: number }[] = [{ hash: window.location.hash, scroll: 0 }];
		const on = () => {
			const next = parse(window.location.hash);
			// read after parsing: an old Spanish address has just been replaced by its English one
			const hash = window.location.hash;
			const prev = current.current;
			trail[trail.length - 1]!.scroll = window.scrollY;
			const back = trail.length > 1 && trail[trail.length - 2]!.hash === hash;
			if (back) trail.pop();
			else trail.push({ hash, scroll: 0 });
			const scroll = back ? trail[trail.length - 1]!.scroll : 0;
			const dir = depth(next) > depth(prev) ? "forward" : depth(next) < depth(prev) || back ? "back" : "fade";
			current.current = next;
			keepHeroFor(next);
			const apply = () => {
				flushSync(() => setRoute(next));
				// inside the transition the page is a snapshot, so the jump to the top isn't seen
				window.scrollTo(0, scroll);
			};
			const doc = document as ViewTransitionDoc;
			if (!doc.startViewTransition || reducedMotion() || document.visibilityState !== "visible") return apply();
			const root = document.documentElement;
			root.dataset.nav = dir;
			doc.startViewTransition(apply).finished.finally(() => {
				if (root.dataset.nav === dir) delete root.dataset.nav;
			});
		};
		// replace() (a search page's text): the address changes in place, without a transition or a history entry
		const onReplace = () => {
			const next = parse(window.location.hash);
			trail[trail.length - 1]!.hash = window.location.hash;
			current.current = next;
			setRoute(next);
		};
		window.addEventListener("hashchange", on);
		window.addEventListener(REPLACE_EVENT, onReplace);
		return () => {
			window.removeEventListener("hashchange", on);
			window.removeEventListener(REPLACE_EVENT, onReplace);
		};
	}, []);
	return route;
}

export const href = (path: string) => `#/${path}`;
export const go = (path: string) => {
	window.location.hash = `/${path}`;
};

const REPLACE_EVENT = "panko:replace-route";
/** changes the address in place (no history entry, no page transition): a page's own state, like the search text */
export const replace = (path: string) => {
	if (window.location.hash === `#/${path}`) return;
	window.history.replaceState(window.history.state, "", `#/${path}`);
	window.dispatchEvent(new Event(REPLACE_EVENT));
};
