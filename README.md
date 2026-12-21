<p align="center">
  <img src="docs/images/icon.png" width="96" height="96" alt="Panko icon">
</p>

<h1 align="center">Panko</h1>

<p align="center">
  <b>Your recipe book, beautifully kept. On iPhone, iPad, Mac, Android and the web, synced through your own server.</b><br>
  Private, offline-first, no ads, no lock-in.
</p>

<p align="center">
  <img src="docs/images/hero.jpg" alt="Panko on a Mac, an iPhone and an Android phone">
</p>

### iPhone and iPad

<p align="center">
  <img src="docs/images/screen-1-library.jpg" width="32%" alt="Recipe library on iPhone">
  <img src="docs/images/screen-2-recipe.jpg" width="32%" alt="Recipe page on iPhone">
  <img src="docs/images/screen-3-cook.jpg" width="32%" alt="Cook mode on iPhone">
</p>
<p align="center">
  <img src="docs/images/screen-4-plan.jpg" width="32%" alt="Meal plan on iPhone">
  <img src="docs/images/screen-5-shopping.jpg" width="32%" alt="Shopping list on iPhone">
  <img src="docs/images/screen-6-everywhere.jpg" width="32%" alt="Panko on iPhone and Android">
</p>

### Android

<p align="center">
  <img src="docs/images/android-02-recipes.webp" width="19%" alt="Recipes on Android">
  <img src="docs/images/android-03-recipe.webp" width="19%" alt="Recipe page on Android">
  <img src="docs/images/android-04-cook.webp" width="19%" alt="Cook mode on Android">
  <img src="docs/images/android-05-plan.webp" width="19%" alt="Meal plan on Android">
  <img src="docs/images/android-06-shopping.webp" width="19%" alt="Shopping list on Android">
</p>

### Web

<p align="center">
  <img src="docs/images/web-02-recipe.webp" width="49%" alt="Recipe page on the web">
  <img src="docs/images/web-04-plan.webp" width="49%" alt="Weekly meal plan on the web">
</p>
<p align="center">
  <img src="docs/images/web-05-shopping.webp" width="49%" alt="Shopping list on the web">
  <img src="docs/images/web-01-library-dark.webp" width="49%" alt="Recipe library on the web, dark theme">
</p>

## Why Panko

- **Just the recipe.** Save from any website and keep only the ingredients, steps and times: no ads, no life story.
- **Yours, on your hardware.** Everything works on the device without an account. Sync is optional and runs on a
  small server you host yourself (Docker, a NAS, a VPS), so your recipes never live in someone else's cloud.
- **Native everywhere.** SwiftUI on iPhone, iPad and Mac, Jetpack Compose on Android, and an installable web app
  (PWA). Same features on every platform.
- **Made for sharing a kitchen.** Shared spaces for family or friends, with the same recipes, meal plan and shopping
  list, updated live.

## Features

- **Import from anywhere**: a link, shared text, a photo or a scanned page (on-device OCR), a PDF, and short videos
  from social networks (the phone captures them, the server only sees what's needed). Brings in backups from popular
  recipe apps too. Optional AI import through your server (Gemini or Claude), never with keys in the apps.
- **Recipes**: folders, coloured tags, favourites, recently viewed and cooked, search by title or ingredient, scaling
  by servings or per ingredient, metric/imperial conversion, nutrition, several photos, version history.
- **Cook mode**: one step at a time with the ingredients at hand, timers started from the text that keep running in
  the background (system alarms on iOS 26, Live Activities, ongoing notifications on Android), several recipes at
  once, and **hands-free control** with face or hand gestures, analysed on the device.
- **Meal plan**: a continuous list of days with breakfast, lunch, dinner and more; generate a week, move and swap
  meals, send a day or a week to the shopping list.
- **Shopping list** that sorts itself by aisle (a ~7,400-term dictionary in several languages), merges repeated
  ingredients and keeps what you've bought out of the way.
- **Discover**: follow recipe blogs through their feeds and save recipes with one tap.
- **Everywhere you are**: widgets, share extension, Shortcuts and App Actions, Control Center controls and
  quick-settings tiles, light and dark themes, app colours and alternate icons, 11 languages.
- **For tinkerers**: a remote MCP server so AI assistants can search your recipes, plan meals and fill your shopping
  list; open `.panko` format for backups and single recipes.

The full, per-platform list is in [`docs/FEATURES.md`](docs/FEATURES.md).

## Self-hosting

One Docker image serves the API and the web app; the apps point at it. Each part has its own guide:

| Part | Guide |
|---|---|
| Server and web app | [`server/README.md`](server/README.md#deployment): Docker Compose, HTTPS, AI keys, push, updates, backups, published image. |
| iOS and Mac | [`ios/README.md`](ios/README.md): signing, TestFlight by hand or automatically from GitHub Actions. |
| Android | [`android/README.md`](android/README.md): release build and signing. |
| Web | [`web/README.md`](web/README.md): built and served by the server image. |

## Built with AI

Panko is a personal project developed with heavy use of AI coding assistants. Most of the code, tests and docs were
written by AI agents (mainly Claude) under the author's direction, then reviewed, tested on real devices and iterated
on by hand. Expect the occasional rough edge, and please report anything that looks wrong.

## Repository

| Folder | What it is |
|---|---|
| `ios/` | Native iOS, iPadOS and Mac (Catalyst) app: SwiftUI + SwiftData, with widgets and a share extension. Domain logic in the `ios/PankoKit` package. |
| `android/` | Native Android app: Kotlin + Jetpack Compose + Material 3 + Room. |
| `web/` | Local-first web app (React + Vite, PWA) in `web/apps/web`, design system in `web/packages/ui`. |
| `server/` | Sync server (sync, accounts, import, MCP): Bun + Hono + SQLite, Docker-ready. See `server/README.md`. |
| `core/` | Shared TypeScript domain code (server and web). |
| `shared/` | Test vectors every platform must pass, shared data (aisle dictionary, lexicons, units, languages) and JSON schemas. |
| `docs/` | Specifications (architecture, domain logic and UI, file formats, importers, i18n, feature status); start at `docs/README.md`. |

## iOS

Requires Xcode 16 or later (project with synchronized folders); minimum target iOS 17.

```sh
open ios/Panko.xcodeproj                 # and run the "Panko" scheme
cd ios/PankoKit && swift test            # domain tests against shared/fixtures
```

Development launch arguments: `-seedSampleData`, `-startTab plan|shopping|settings`, `-openRecipe <n>`.

Signing (bundle ID, team, App Group, Universal Links) is set in `ios/Config/Local.xcconfig`; see
[`ios/README.md`](ios/README.md).

## Android

Requires JDK 17+ and the Android SDK (compileSdk 37). Gradle 9 / AGP 9 with built-in Kotlin.

```sh
cd android
./gradlew testFullDebugUnitTest          # domain tests against shared/fixtures
./gradlew installFullDebug               # installs on the connected emulator/device
```

Two flavors: `full` (the published APK, with Google ML Kit and MediaPipe) and `foss` (free software only, for
F-Droid). See [`android/README.md`](android/README.md).

On the emulator the local server is `http://10.0.2.2:8080` (the debug build's default).

## Server

Everything runs in Docker from the repo root (details in [`server/README.md`](server/README.md)):

```sh
docker compose run --rm install          # dependencies for core and server
docker compose up -d server              # http://localhost:8080, data in the dev_data volume
docker compose run --rm cli seed-dev     # test accounts admin@ / ana@ / luis@panko.test, password panko-dev-123
docker compose run --rm test             # core and server tests
```

In the apps: Settings → Account → server URL, then sign in or create an account (email and password). To run your
own, see [Self-hosting](#self-hosting).

## License

Panko is free software under the [GNU Affero General Public License v3.0](LICENSE).
