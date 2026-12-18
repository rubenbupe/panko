# Panko web

The Panko web app: works fully offline and without an account (data lives in the browser's IndexedDB),
and syncs with a Panko server once signed in.

Stack:
Bun workspaces · React 19 · Vite 7 · TypeScript · Tailwind 4 (`@tailwindcss/vite`) · the system's shadcn/Radix components.

```
web/
├─ packages/ui/   @panko/ui — the design system, with the `panko` theme (see its README and AGENTS.md)
├─ apps/web/      the app (Vite + React), <html data-theme="panko">, hash router
└─ docker-compose.yml
```

## Commands (all in Docker; nothing is installed on the host)

```sh
cd web
docker compose run --rm install     # bun install (node_modules in Docker volumes)
docker compose up -d web            # dev server → http://localhost:5173
docker compose run --rm build       # typecheck + vite build → apps/web/dist (static, relative paths)
docker compose run --rm check       # ds-check on apps/web/src
docker compose run --rm test        # bun test on apps/web/src
docker compose logs -f web          # follow the server
docker compose down                 # stop it
```

Routes: `#/entrar`, `#/recetas`, `#/recetas/<folder|sin-carpeta>`, `#/etiqueta/<tag>`, `#/receta/<id>`, `#/plan`, `#/compra`, `#/descubrir`, `#/cuenta`, `#/ajustes[/<section>]`.
`?mode=dark` (or `light`) forces the mode and `?accent=blue` (or any other Settings color) the accent, without remembering them: handy for screenshots.
Settings are stored in `localStorage` (`panko-settings`); the mode in `panko-mode`.

The illustrations in `apps/web/public/img/` come from `apps/web/scripts/illustrations.py` (dependency-free Python).

## Languages

Strings live in `apps/web/src/i18n/messages/<area>.ts` (`es` + `en`, same keys; checked by `i18n.test.ts`). Use `t("key", { count })` while rendering, `tr()` for sentences with JSX, `i18n/ds.ts` for @panko/ui's `labels`, and `formatDate`/`formatNumber`/`compareText` instead of `"es-ES"`. Conventions and glossary: `docs/I18N.md`. `?lang=en|es` forces a language without saving it.

## Deployment

Nothing to deploy separately: the server's Docker image builds this app and serves it at the server's `PUBLIC_URL`
(see [`server/README.md`](../server/README.md#deployment)). The build self-hosts MediaPipe (hands-free) and the
tesseract.js OCR data under `mediapipe/<version>/` and `tesseract/<version>/`, downloaded and checksum-verified at
build time (`shared/models/README.md`). People can install it as an app from the browser (PWA); a toast offers
reloading when a new version is deployed.
