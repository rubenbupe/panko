# The `.panko` file format

`.panko` is Panko's only file type for backups and for moving data between devices and platforms. iOS, Android, the
web and the server all **write exactly the same file**, and all of them read files written by any other. The UI never
calls it JSON. This document is the single source of truth for the format (ARCHITECTURE §15.4 only points here).

| | |
|---|---|
| Extension | `.panko` |
| iOS / macOS | UTType `app.panko.archive` (conforms to `public.data`, `public.archive`) |
| Android / web | no registered MIME type: `application/octet-stream` |
| Default name | `panko-YYYY-MM-DD.panko` (local date); a selection export uses a localized `panko-<n>-recipes-<date>.panko`; a single recipe export `<title>.panko` |
| Schemas | [`shared/schema/panko-export.schema.json`](../shared/schema/panko-export.schema.json), [`shared/schema/panko-archive-manifest.schema.json`](../shared/schema/panko-archive-manifest.schema.json), records in [`shared/schema/records/`](../shared/schema/records) |
| Conformance vector | [`shared/vectors/panko-export.json`](../shared/vectors/panko-export.json) |

A file is recognised **by its content, not by its extension**. There are two shapes.

## 1. Library archive (what every export writes)

A ZIP archive (it starts with `PK\x03\x04`) with exactly these entries, in this order:

```
manifest.json            archive header
panko.json               the export document
photos/<sha256>.<ext>    one entry per photo
```

Text entries may be deflated. Photos are stored uncompressed.

### `manifest.json`

```json
{ "format": "panko-archive", "version": 1, "createdAt": 1765000000000, "app": "panko", "platform": "ios" }
```

`platform` is whoever wrote the file: `ios`, `android`, `web` or `server` (`GET /v1/me/export`). It is informative
only; readers never branch on it.

### `panko.json` (`panko.export`, version 1)

```json
{
  "format": "panko.export",
  "version": 1,
  "exportedAt": 1765000000000,
  "spaceName": "Family cookbook",
  "records": {
    "recipe": [ { "id": "3f2a9c1e-…", "deleted": false, "createdAt": 1764000000000, "title": "Spanish omelette", "…": "…" } ],
    "collection": [], "tag": [], "mealPlanEntry": [], "shoppingItem": [], "feed": [], "cookLog": [], "mealSection": []
  }
}
```

- **Top level**: exactly `format`, `version`, `exportedAt`, `spaceName` and `records`, nothing else.
- **`spaceName`**: the exported space's name, or `""` without an account.
- **`records`**: always all eight keys, in this order: `recipe`, `collection`, `tag`, `mealPlanEntry`,
  `shoppingItem`, `feed`, `cookLog`, `mealSection`. A type with no records is `[]`. Readers also accept files
  written before `mealSection` existed (without that key).
- **`mealSection`** holds only the plan sections that have a record: custom ones and built-ins someone renamed, moved
  or deleted (a deleted one isn't exported, like any tombstone). Untouched built-ins have no record and need none
  (ARCHITECTURE §4.5). Plan entries reference a built-in by key and a custom section by id; an entry whose section
  isn't in the file shows under no section.
- **What gets exported**:
  - Only live records of the exported space go in.
  - Deleted records (tombstones) never do.
  - `feedItemState` is per user and is never exported.
  - Recipe revision history (the server's `record_revisions`) is never exported, not even by the server: a `.panko`
    holds the current state of each record only.
- **Each record** is `{"id": "<lowercase uuid>"}` plus its field values, exactly as defined by
  `shared/schema/records/<type>.schema.json`, with `deleted: false` included.
  - The fields the server writes on a `feed` (status and the like) go in as well.
  - Nothing else goes in: no HLC clocks, `meta`, `spaceId`, `updatedAt` or dirty flags.
- **Photos are never inlined.** Recipes reference them by hash, in `images[].hash` and in the steps' `imageHash`.

Every field of the record schema is written, even when the local model of a platform doesn't represent it, so nothing
is lost. That covers structured ingredients and steps, language, author, video and step images.
- The apps read the values from their sync state: iOS `SyncEngine.exportValues`, Android `SyncEngine.exportRows`.
- They stamp pending local edits first, so the file reflects the latest edit.

### `photos/<sha256>.<ext>`

- **Name**: the lowercase SHA-256 of the bytes, plus an extension from the content (`jpg`, `png`, `webp`, `heic`,
  `gif`, or `bin` if unknown).
- **Which photos**: every photo referenced by an exported recipe that the writer has: `images[].hash`, the steps'
  `imageHash` and the cutout PNGs of `cutouts[]` (`hash` and `raw`). A missing photo is not an error; it arrives
  later through sync.

### Selection and single recipe exports

Exporting some recipes, or just one, writes this same archive with only those recipes plus the folders
(`collection`), tags and cook logs they reference, and their photos. `mealPlanEntry`, `shoppingItem` and `feed` are
`[]`. A single recipe export is a one-recipe archive named `<title>.panko`. Reading it follows the normal archive
rules below: its records are added to the library.

## 2. Single recipe document (import only)

A plain JSON (not zipped) [Panko Recipe](../shared/schema/panko-recipe.schema.json) document. No platform writes it
(a single recipe export is a one-recipe archive, §1); every platform reads it. It carries no photos: image references
without a `hash` are dropped, and no photo bytes are read from it.

```json
{ "format": "panko.recipe", "recipe": { "title": "…", "ingredients": [ … ], "steps": [ … ] } }
```

Importing it opens the editor for review. It is not added straight to the library.

## Reading rules (all platforms)

1. If the file is a ZIP, it must contain `panko.json` with `format: "panko.export"` and `version: 1`. Otherwise it
   is "not a Panko file".
2. If it isn't a ZIP, it must be a `panko.recipe` document. On the web, a schema.org recipe is also accepted.
   Anything else is "not a Panko file". A `panko.export` document outside an archive is rejected.
3. Records are added, never overwritten:
   - An id that already exists and isn't deleted is skipped.
   - A deleted (tombstoned) record with that id is restored with the file's values.
   - Unknown types, `feedItemState`, ids that aren't UUIDs and repeated ids are ignored.
   - Unknown fields are dropped.
4. Imported records get the file's **full** values, a fresh HLC for every client field and are marked dirty, so they
   upload on the next sync. They go into the active space, or no space without an account. Server-written fields
   are kept but never uploaded.
5. A photo is stored only if its bytes match its hash.

Shapes from the earlier unreleased design (a `version: 1` document, inline base64 photos) are not supported.

## Implementations

| Platform | Write | Read |
|---|---|---|
| Core (TS, used by web and server) | `buildPankoExport` + `writePankoArchive` (`core/src/importers/panko-export.ts`, `panko-archive.ts`) | `readPankoFile` + `readPankoExport` |
| Web | `exportBackup` (`web/apps/web/src/data/backup.ts`; `exportRecipe` in `parts/RecipeActions.tsx` for one recipe) | `importBackup` |
| Server | `GET /v1/me/export` (`server/src/routes/auth.ts`) | — |
| iOS / macOS | `PankoArchive.pack` + `SyncEngine.exportValues` (`BackupService` in `ios/Panko/Models/Services.swift`; `exportRecipe` for one recipe) | `importData` + `SyncEngine.importRecord` |
| Android | `BackupManager.export` / `exportRecipe` + `PankoExport.writeArchive` (`android/.../sync/PankoExport.kt`) | `BackupManager` import + `SyncEngine.importRows` |

## Keeping it identical: the tests

The format is guarded by one shared vector, [`shared/vectors/panko-export.json`](../shared/vectors/panko-export.json),
which every platform must round-trip.

| Where | Test | What it checks |
|---|---|---|
| Core | `core/test/panko-format.test.ts` | The vector validates against the document schema, and every record against its record schema. The vector **uses every field of every exported record schema** (and of ingredients, steps, timers, yield, source, author, video, nutrition). read → build returns the same document. The archive layout and the manifest are valid. A one-recipe archive is valid and reads back with its photo. |
| Server | `server/test/api.test.ts` (`/v1/me/export`) | The server's export is a valid archive and document. |
| iOS | `ios/PankoTests/PankoExportTests.swift` (scheme `PankoTests`) | import vector → export gives the same records. The exact top-level keys, record keys and manifest. Lossless import. A single recipe export is a one-recipe archive that imports back with its photo. |
| Android | `android/app/src/test/java/com/panko/sync/PankoExportTest.kt`, `PankoSelectionExportTest.kt` | The same as iOS. |

`scripts/check-panko-format.sh` runs all of them.

**When you change a record schema** (`shared/schema/records/*.schema.json`):
1. Run `bun run core:types`.
2. Add the new field to the vector. The core coverage test fails until you do.
3. Run `scripts/check-panko-format.sh`. If a platform drops or renames the field, its round trip fails.
