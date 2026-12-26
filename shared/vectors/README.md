# shared/vectors — conformance vectors

Test cases that **every** implementation must pass with the same result:

- **TS** — `@panko/core` (server, MCP and web);
- **Swift** — `ios/PankoKit`;
- **Kotlin** — `android/.../com/panko/core` (and `com/panko/sync` for HLC and merge).

The v1 fixtures in `shared/fixtures/` remain valid and are part of the suite (they are not moved, so as not to break the
current tests). The table below is the full index.

## Index

| File | Function under test | TS | Swift | Kotlin |
|---|---|:-:|:-:|:-:|
| `../fixtures/ingredients.json` | `parseIngredient(line)` | ✓ | ✓ | ✓ |
| `../fixtures/scaling.json` | `scaled(line, factor)` | ✓ | ✓ | ✓ |
| `../fixtures/conversion.json` | `convert(line, system)` | ✓ | ✓ | ✓ |
| `../fixtures/durations.json` | v1 `minutes(iso)` (0 if invalid) — superseded by `durations.json` | ✓ | ✓ | ✓ |
| `../fixtures/timers.json` | `detectTimers(step)` | ✓ | ✓ | ✓ |
| `../fixtures/temperatures.json` | `detectTemperatures(text)` | ✓ | ✓ | ✓ |
| `../fixtures/highlights.json` | `StepHighlighter` (ingredient highlighting) | ✓ | ✓ | ✓ |
| `../fixtures/categories.json` | `categorize(name)` | ✓ | ✓ | ✓ |
| `../fixtures/text-import.json` | `TextRecipeParser.parse(text)` | ✓ | ✓ | ✓ |
| `../fixtures/feed-*.xml` + `feeds.expected.json` | `FeedParser.parse(xml)` | ✓ | ✓ | ✓ |
| `../fixtures/recipe-page.html` + `.expected.json` | v1 JSON-LD importer | ✓ | ✓ | ✓ |
| `durations.json` | `parseMinutes`, `formatMinutes`, `normalizeDuration` | ✓ | ✓ | ✓ |
| `units.json` | `formatQuantity`, `displayUnit` | ✓ | ✓ | ✓ |
| `sections.json` | `toSections(lines, kind)` / `fromSections` | ✓ | ✓ | ✓ |
| `tabular.json` | `TabularRecipe.build` | ✓ | ✓ | ✓ |
| `hlc.json` | HLC: `now`, `observe`, `compare`, `parse`, `fromMs` | ✓ | ✓ | ✓ |
| `merge.json` | per-field merge (`mergeRecord`) | ✓ | ✓ | ✓ |
| `ids.json` | deterministic UUIDv5 ids | ✓ | ✓ | ✓ |
| `url-normalize.json` | `normalizeUrl` | ✓ | — | — |
| `schemaorg-to-panko.json` | `fromSchemaOrg` (JSON-LD/HTML → Panko) | ✓ | ✓ | ✓ |
| `panko-to-schemaorg.json` | `toSchemaOrg` | ✓ | — | — |
| `unit-convert.json` | `kitchenRound`, `convertText`, `convertDraftUnits`, `defaultUnitsForLocale` (measurement system on import, AR §8.7) | ✓ | ✓ | ✓ |
| `sync-server.json` | sync server (push/pull, validation, pagination, epoch) | ✓ (server) | — | — |
| `shopping-recipes.json` | recipes of a shopping item: `effective` (legacy fallback) and `adding` (dedupe) | ✓ | ✓ | ✓ |
| `cutouts.json` | cutout cards: `coverCutout`, `needsDeviceCutout` / `needsAiCutout` (with `aiBatchDevice`: the device+ai batch after the on-device pass), `splitBatch` (batch cut to the month's images left), `putCutout` (prune), `judgeMask` (border rule), `floodFillBackground`, `cutoutTint`, `alphaBounds`, `mixHex` | ✓ | ✓ | ✓ |
| `crouton.json` | Crouton importer (`croutonRecipe`, IMPORTERS §2) | ✓ | ✓ | ✓ |
| `import-detect.json` | `detectFormat(fileName, bytes)` (IMPORTERS §4.2) | ✓ | ✓ | ✓ |
| `import-common.json` | `parseDurationText`, `parseServingsText`, `parseDate`, `melaDate`, `cleanIngredientLine`, `cleanStepLine`, `sourceUuid`, `NS_IMPORT` ids, `source`, `quantityText`, duplicates (IMPORTERS §1, §4.3–§4.6) | ✓ | ✓ | ✓ |
| `panko-export.json` | `.panko` backup (docs/PANKO-FORMAT.md): import the `panko.export` v1 document, export again → same document (ignoring key order, `exportedAt` and `$comment`); valid against `schema/panko-export.schema.json` and `schema/records`; uses every field of every exported record schema | ✓ (`core/test/panko-format.test.ts`) | ✓ (`ios/PankoTests`) | ✓ (`PankoExportTest`) |
| `paprika.json`, `mela.json`, `recipekeeper.json`, `schemaorg-archive.json`, `mealie.json` | importers from other apps on files from `import-fixtures/` (IMPORTERS §5–§9) | ✓ | ✓ | ✓ |

"—" = does not apply to that platform (the logic lives only on the server). The apps still import JSON-LD locally
offline, so `schemaorg-to-panko.json` is mandatory on all three.

## Common rules

- UTF-8 JSON files. Every file has a `$comment` with the function signature.
- **Numbers**: compared with a `1e-9` tolerance unless the case says otherwise. The quantities in `ingredients.json` are
  compared rounded to 3 decimals (as today).
- **`null`** in `expect` means "the value must be null/absent"; in object outputs, a key with `null` and a missing
  key are equivalent **only** when the field's schema allows `null`.
- **Subset comparison** (when the `$comment` says so): every key present in `expect` must exist in the output and
  be equal; output keys that do not appear in `expect` are not checked. **Arrays** are compared in full (same
  length and order) and their object elements, in turn, by subset. `exact: true` on a case disables subset matching.
- Relative-path files (`htmlFile`) are resolved relative to the vectors file itself.

## Formats

### `hlc.json`

```json
{ "constants": { "T": 1764900000000, "nodes": { "A": "aaaa…", "B": "bbbb…", "S": "5e5e…" } },
  "clock": [ { "name", "node", "initial": "<hlc>|null",
               "steps": [ { "op": "now", "pt": <ms>, "expect": "<hlc>", "state": "<hlc>" },
                          { "op": "observe", "hlc": "<hlc>", "state": "<hlc>" } ] } ],
  "compare": [ { "a", "b", "expect": -1|0|1 } ],
  "parse":   { "valid": [..], "invalid": [..] },
  "fromMs":  [ { "ms", "node", "expect" } ],
  "zero": "0000000000000-0000-0000000000000000" }
```

Create a clock with `node` and `initial` state (`null` = `wall` 0 and counter 0), run the steps in order and check the HLC
returned by `now` (`expect`) and the state after each step (`state`, formatted with the **local node**). Algorithm in
`docs/ARCHITECTURE.md §5.2`.

### `merge.json`

```json
{ "cases": [ { "name", "type": "recipe",
  "local": { "<field>": { "v": <value>, "t": "<hlc>" } } | null, "localDirty": ["<field>"],
  "remote": { "<field>": { "v", "t" } },
  "expect": { "fields": {..}, "dirty": [..], "changed": [..], "visible": true|false|null } } ] }
```

`mergeRecord(local, localDirty, remote)` → final field state, fields that stay dirty (sorted), fields that took the
remote value (sorted) and visibility (`deleted.v == false`; `null` if there is no `deleted` field). The merge is generic: it does not
depend on the type.

### `sync-server.json` (TS server only)

Each scenario starts from an empty space with a new epoch and an `editor` user. `serverNow` and `maxSkewMs` are fixed. Each step
sends `request` (body of `POST /v1/spaces/{id}/sync`); `"$epoch"` is replaced with the epoch returned by the previous step.
`expect` is compared by subset; `changes[].fieldsInclude` checks only those fields; `changeIds` checks the ids of
`changes` in order; `expectError` checks the HTTP status and `error.code`.

### `durations.json`, `units.json`, `ids.json`, `url-normalize.json`

Lists of `{ input…, expect }` described in their `$comment`.

### `sections.json`

`{ name, kind: "ingredients"|"steps", lines: [..], expect: [IngredientSection|StepSection] }`. The inverse is also
checked: `fromSections(expect)` must give the non-empty trimmed lines, with headers as `"<name>:"`
(`"# Relleno"` comes back as `"Relleno:"`).

### `tabular.json`

`{ name, ingredients: [lines], steps: [lines], expect }` with: `rows` (ingredient indexes in table order),
`leaderEnd`, `columnCount`, `blocks` (complete, inclusive `{step, rows:[a,b], columns:[a,b]}`), `blocksInclude` (only those
steps), `leaderEndOf` (`{"ingredientIndex": leaderEnd}`), `unused`, `unanchoredSteps`, `mentioned`
(`{"stepIndex": [indexes]}`), `stepCount`, `sections` (section of each numbered step).

### `schemaorg-to-panko.json` / `panko-to-schemaorg.json`

`input` is `{ jsonld, pageUrl }` or `{ htmlFile, pageUrl }`; `expect` is Panko Recipe JSON (subset) or `null` if there is no
recipe. In the reverse direction, `input` is Panko Recipe JSON and `expect` the JSON-LD.

### Importers from other apps (`import-*.json`, `paprika.json`, `mela.json`, `recipekeeper.json`, `schemaorg-archive.json`, `mealie.json`)

The input files (zip, gzip, JSON, HTML) are in `import-fixtures/` and are generated by
`tools/build_import_vectors.py` (Python 3, standard library only; 100 % synthetic content):
`python3 shared/vectors/tools/build_import_vectors.py` regenerates fixtures and vectors deterministically. The expected
outputs are hand-written in the script; the generated `.json` files are not edited by hand.

- `import-detect.json`: `{ fileName, file, expect: { format, container } }`.
- Per format: `{ name, file, contents?, expected: { format, container, recipes: [ImportedRecipe], errors: [entry] } }`.
  `contents` is informative (the inner JSON). Recipes are matched by `id` and compared in full; `photoCount` = photos
  with a valid image signature; `errors` unordered.
- `import-common.json`: one list per function, `{ input…, expect }`.

## How they run

- **TS**: `bun test` in `core/` walks every file in the table (and `sync-server.json` in `server/`).
- **Swift**: `SharedFixtureTests` + new `SharedVectorTests` in `ios/PankoKit/Tests` (same lookup via `#filePath`).
- **Kotlin**: `com.panko.core.Fixtures` + new JVM tests in `android/app/src/test` (they read `../shared/...`).

A new or changed vector comes with the change in all three implementations in the same PR (or the platform is marked as
pending in the PR and in `docs/PLAN.md`).
