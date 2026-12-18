# Agent instructions

Panko is a recipe app with its own sync server. The repo holds:

- `ios/`: SwiftUI app, also built for Mac Catalyst, with widgets and a share extension.
- `android/`: Jetpack Compose app.
- `web/`: React web app (local-first PWA). The app is in `web/apps/web` and the design system in `web/packages/ui`.
- `server/`: Bun sync server.
- `core/`: shared TypeScript code.
- `shared/`: JSON schemas and test vectors shared by every platform.

## Feature parity register (mandatory)

[`docs/FEATURES.md`](docs/FEATURES.md) records every user-facing feature and its status on iOS, Mac, Android and web.

- **Keep it current in the same change.** Whenever you add, change, remove or fix a user-facing feature on any platform, update its row (status, notes) and the Gaps section before you finish. Add a row if the feature isn't listed.
- **Bump its snapshot date** when you touch it.
- **Report it.** A task that changes user-facing behaviour isn't done until the register matches the code. Say so in your final report.

## Parity

Every new feature or behaviour change ships to iOS, Android and web together. Mac follows iOS unless it can't. If a platform can't have it, say why in the register's Notes.

## Conventions

- **English in the repo.** Code, identifiers, comments, docs, tests, test data, and file and folder names are all in English. Spanish appears only in translations (the localisation files).
- **English URLs.** Web routes, deep links (`panko://…`) and server paths are in English.
- **No "JSON" in the UI.** Backups and single-recipe files are `.panko`; never call them JSON in user-facing text.
- **Formats.** The `.panko` format is specified in [`docs/PANKO-FORMAT.md`](docs/PANKO-FORMAT.md) and guarded by `scripts/check-panko-format.sh`. The recipe PDF layout is specified in [`docs/RECIPE-PDF.md`](docs/RECIPE-PDF.md); keep all platforms matching it.
- **No API keys in the apps.** AI and other third-party calls go through the server.

## Safety

- **The user's recipe book is personal data.** Never delete or edit recipes, plan entries or shopping items you didn't create. To test edit or delete flows, create your own items and remove them afterwards.
- **Dependencies.** Don't install them without explicit approval.
- **Git.** Don't commit unless asked.
