<img src="assets/icon.svg" width="64" height="64" alt="">

# Panko

Private, offline-first recipe app with its own sync (no iCloud).

| Folder | What it is |
|---|---|
| `ios/` | Native iOS app: SwiftUI + SwiftData. Domain logic in the `ios/PankoKit` package. |
| `android/` | Native Android app: Kotlin + Jetpack Compose + Material 3 + Room. |
| `server/` | Server (sync, accounts, import, MCP): Bun + Hono + SQLite, Docker-ready. See `server/README.md`. |
| `shared/fixtures/` | Shared test cases that both platforms must pass. |
| `shared/data/` | Shared data used by every platform: the shopping-aisle dictionary (`aisles.json`, see `shared/aisles/`), the per-language text-detection lexicons (`lexicon/`, docs/I18N.md §7), units (`units.json`, docs/UNITS.md) and the supported UI languages (`languages.json`). |
| `docs/` | Specifications (architecture, domain logic and UI, file formats, importers, i18n, feature status); start at `docs/README.md`. |

## Features

Recipe app with its own sync:

- **Plan** (initial tab): continuous list of days with optional sections (breakfast, lunch, dinner, dessert, snack),
  notes, random recipe, generate week, move/swap recipes, add a day or week to the shopping list, cook the day.
- **Recipes**: folders and colored tags, recently viewed, favorites, grid or list, sorting, search
  (title and ingredients), multiple selection, duplicate.
- **Recipe page**: scaling (servings, multiplier or per ingredient), metric/imperial conversion, highlighting of
  ingredients, times (tap for a timer) and temperatures, nutrition, several photos, two columns on tablets.
- **Cook mode**: step by step, ingredient panel with a checklist, timers, text size, several recipes at once.
- Row-based **editor** (reorder, sections, bulk editing). **Import** from a link, text, photo/scanner
  (OCR, iOS only), JSON file or by sharing a link (Android).
- **Shopping** by aisle (a ~7,400-term Spanish/English dictionary derived from the
  [Open Food Facts](https://world.openfoodfacts.org) ingredients taxonomy, ODbL; regenerate it with
  `python3 shared/aisles/build_aisles.py`, see `shared/aisles/README.md`), merges repeated ingredients, bought
  section, copy/share.
- **Discover**: RSS/Atom feeds from recipe blogs, built-in browser with "Save recipe".
- **Settings**: general, sync, app color, `.panko` export/import, feeds.
- iPhone/phone with 5 tabs; iPad/tablet with a sidebar. Liquid Glass on iOS 26+.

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
./gradlew testDebugUnitTest              # domain tests against shared/fixtures
./gradlew installDebug                   # installs on the connected emulator/device
```

On the emulator the local server is `http://10.0.2.2:8080` (the debug build's default).

## Server

Everything runs in Docker from the repo root (details in [`server/README.md`](server/README.md)):

```sh
docker compose run --rm install          # dependencies for core and server
docker compose up -d server              # http://localhost:8080, data in the dev_data volume
docker compose run --rm cli seed-dev     # test accounts admin@ / ana@ / luis@panko.test, password panko-dev-123
docker compose run --rm test             # core and server tests
```

In the apps: Settings → Account → server URL, then sign in or create an account (email and password). To deploy
your own server and apps (Docker, private network or public, TestFlight, push) see [`docs/DEPLOY.md`](docs/DEPLOY.md).

## License

Panko is free software under the [GNU Affero General Public License v3.0](LICENSE).
