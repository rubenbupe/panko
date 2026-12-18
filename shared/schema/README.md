# shared/schema — Panko JSON Schemas

Source of truth for Panko data formats (JSON Schema **draft 2020-12**). Used by:

- the **server**, to validate each record after merging a push (ajv, strict mode);
- the **TS core** (`@panko/core`), which generates its types from these files;
- **iOS and Android**, which do not validate at runtime but must produce data that matches these schemas
  (checked by the vectors in `shared/vectors/` and by the integration tests against the server);
- **MCP** and **AI**: `panko-recipe.schema.json` is the `inputSchema` of `create_recipe` and the base of the extraction's
  structured output schema.

Full architecture: [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).

## Files

| File | What it defines |
|---|---|
| `common.schema.json` | Shared `$defs`: `uuid`, `hlc`, `sha256`, `epochMs`, `day`, `isoDuration`, `unit`, `meal`, `tagColor`, `shoppingCategory`, `ingredient`, `ingredientSection`, `step`, `stepSection`, `timer`, `videoSpan`, `yield`, `nutrition`, `person`, `source`, `video`, `imageRef`, `storedImageRef`, `error`. |
| `panko-recipe.schema.json` | **Panko Recipe JSON**: standard recipe format (import/export, MCP, AI output). |
| `panko-export.schema.json` | `panko.json` of a `.panko` archive (`panko.export` v1; docs/PANKO-FORMAT.md). |
| `panko-archive-manifest.schema.json` | `manifest.json` of a `.panko` archive. |
| `records/recipe.schema.json` | Synced `recipe` record. |
| `records/collection.schema.json` | `collection` (folder). |
| `records/tag.schema.json` | `tag`. |
| `records/meal-plan-entry.schema.json` | `mealPlanEntry`. |
| `records/shopping-item.schema.json` | `shoppingItem`. |
| `records/feed.schema.json` | `feed` (Discover subscription; some fields are written only by the server). |
| `records/feed-item-state.schema.json` | `feedItemState` (read/saved/hidden per user; personal space only). |
| `records/cook-log.schema.json` | `cookLog` ("cooked by"). |
| `records/meal-section.schema.json` | `mealSection` (editable plan sections, §4.5). |
| `sync.schema.json` | Request/response of `POST /v1/spaces/{id}/sync` (`#/$defs/request`, `#/$defs/response`). |
| `import-job.schema.json` | Import job request and state (`#/$defs/request`, `#/$defs/job`). |
| `capabilities.schema.json` | User capabilities (AI allowed, import classes, quotas, MCP, push). |
| `lexicon.schema.json` | A text-detection lexicon `shared/data/lexicon/<lang>.json` (docs/I18N.md §7). |
| `units.schema.json` | `shared/data/units.json`: canonical units, conversions, duration units (docs/UNITS.md). |
| `languages.schema.json` | `shared/data/languages.json`: supported UI languages, default and fallback. |

Protocol type name ↔ file: `recipe`, `collection`, `tag`, `mealPlanEntry` → `meal-plan-entry`,
`shoppingItem` → `shopping-item`, `feed`, `feedItemState` → `feed-item-state`, `cookLog` → `cook-log`, `mealSection` → `meal-section`.

## Conventions

- **`$id`** base `https://panko.local/schema/v1/` (not a real URL; it is used to resolve relative `$ref`s).
  Load every file into the validator before compiling.
- **Field names** in camelCase. Lowercase **UUIDs**. **Date-times** in ms epoch (`epochMs`); **days** `yyyy-MM-dd`;
  ISO 8601 **durations** (canonical form `PT1H30M`, see `shared/vectors/durations.json`).
- **Synced records**: every top-level property is an **LWW field** with its own HLC; lists
  (`ingredients`, `steps`, `images`, `collectionIds`, `tagIds`…) are **a single field**. `id` is not a field: it is the key.
  Every record has `deleted` (LWW tombstone) and `createdAt`.
- **`required`** in record schemas = the full state the server stores. When creating a record, the server
  fills missing fields with their `default` and the zero HLC (`0000000000000-0000-0000000000000000`); fields without a `default`
  (e.g. `title`, `createdAt`, `day`) are required on the first push (`incomplete_record` if missing).
- **`x-panko-writer: "server"`**: a field written only by the server (e.g. `feed.status`). A client that sends it gets
  `read_only_field`.
- **Unknown fields**: the server rejects them on push (`unknown_field`). Clients ignore fields they do not know on pull
  (they neither store nor resend them; since merging is per field, they are not lost on the server).
- **`default`**: value a client uses when a record lacks a field (records from before the field existed).

## Panko Recipe JSON vs the `recipe` record

| | Panko Recipe JSON | `recipe` record |
|---|---|---|
| Tags | `tags: ["vegetariano"]` (names) | `tagIds` (ids of `tag` records) |
| Folders | — (MCP tools accept `folder_ids` separately) | `collectionIds` |
| Images | `images[].url` (http/https/data:) or `hash` | `images[].hash` required (space blob) |
| Library | optional `rating`, `isFavorite` | required `rating`, `isFavorite` |
| Sync | — | `deleted`, `createdAt` + per-field HLC |

The conversion between both, and with schema.org, is in `docs/ARCHITECTURE.md §9`.

## Local app models vs records

The iOS and Android local models still keep some fields flat (ingredient and step text, minutes, nutrition as text,
`imageHash` + `extraImageHashes`, `sourceUrl`/`sourceName`); they are converted to and from these schemas on every sync.
See `docs/SPEC.md` → "Mapping to the record schemas" and `docs/ARCHITECTURE.md §4.3`.

## Schema changes

Adding an optional field with a `default` is compatible. Any other change (rename, change type, remove) requires
bumping `schemaVersion` in `GET /v1/meta` and a migration note in `docs/ARCHITECTURE.md`. Every change comes with
vectors in `shared/vectors/`.
