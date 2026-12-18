# Shopping-aisle dictionary

`shared/data/aisles.json` classifies shopping-list items into aisles (`produce`, `meat`, `dairy`, `bakery`,
`pantry`, `spices`, `frozen`, `drinks`; anything else is `other`). Web, server, iOS and Android use the same data
and the same algorithm, checked by `shared/fixtures/categories.json`. The file only holds ids and terms: aisle titles
are UI strings in each app's catalog (and `server/src/i18n.ts` for MCP).

## Data

- **Source**: the [Open Food Facts](https://world.openfoodfacts.org) ingredients taxonomy
  (`taxonomies/food/ingredients.txt` in `openfoodfacts/openfoodfacts-server`), ODbL 1.0 — see
  `shared/data/AISLES-LICENSE.md`. The revision is pinned in `build_aisles.py` (`PINNED_REF`) and recorded in the
  `source` field of the output.
- **Mapping**: `NODE_AISLES` maps taxonomy nodes to aisles (or skips them). Each entry inherits the aisle of its
  nearest mapped ancestor, so specific nodes override their family (dried herbs → spices, pulses → pantry...).
- **Terms**: the names of each entry in every language of `--languages` (default: all ten lexicon languages, `es,en,ca,de,eu,fr,gl,it,nl,pt`), normalized like `words()`
  (Unicode NFD, combining marks removed, lowercase, split into words of Unicode letters/digits). Label noise (flavourings, extracts, additives, origins, long names...) is dropped;
  stocks go to pantry; produce in powder/dried/canned/... forms move to spices or pantry.
- **Vocabulary**: `vocabulary/<lang>.json` holds each language's hand-curated `overrides` (win over the taxonomy),
  `forced` terms (`congelado`, `frozen`, `en lata`, `canned`...) that decide the aisle whatever else the name says,
  and the stock/noise/generic/drop/edge word lists (keys explained above `load_vocabulary()` in `build_aisles.py`).
  Plural suffixes come from the lexicons (`shared/data/lexicon/<lang>.json`).
- **Groups**: `es` and `en` are built together (they share filters and term votes, as when they were curated).
  Every other language is built on its own, so adding or tuning one never changes another language's terms. A core
  test also checks that the other languages' terms don't change how any Spanish or English term or fixture is
  categorized.

Shape of `aisles.json`:

```json
{ "source": "...", "license": "ODbL-1.0", "languages": ["es", "en", "ca", ...],
  "aisles": { "es": { "produce": ["tomate", ...], ... }, "en": { ... } },
  "forced": { "es": { "frozen": ["congelado", ...], ... }, "en": { ... } } }
```

## Matching (every platform)

Every platform merges the terms of all languages, so a Spanish item is classified the same whatever the UI language.

1. Normalize the name with `words()`.
2. A term matches as consecutive whole words; each word may carry a plural suffix from the
   lexicons (`tomates` matches `tomate`, `sal` does not match `salsa`). For a language whose lexicon declares
   `compounds` (de, nl) or `inflectionSuffixes` (eu), its one-word terms also match at the start or end of a longer
   word (`Knoblauchzehen` ⊃ `knoblauch`) or before a suffix (`tipularekin` ⊃ `tipula`); see I18N §7.
3. If a `forced` term matches, the longest forced match decides; otherwise the longest `aisles` term (in
   characters) wins. Ties go to the match that starts first. No match → `other`.

Terms are indexed by their first word once, so a lookup only checks the terms that start with a word of the name.

## Regenerating

```sh
python3 shared/aisles/build_aisles.py                     # pinned revision (reproducible)
python3 shared/aisles/build_aisles.py --ref main          # latest taxonomy; then update PINNED_REF
python3 shared/aisles/build_aisles.py --explain "tofu"    # why a name gets its aisle (writes nothing)
python3 shared/aisles/build_aisles.py --conflicts         # terms claimed by several aisles
python3 shared/aisles/build_aisles.py --languages es,en    # only some languages
```

To add a language: write `vocabulary/<lang>.json` (copy the shape of `es.json`), make sure it has a lexicon, add it to
`ALL_LANGUAGES` in `build_aisles.py`, regenerate, and add `shared/fixtures/lang/<lang>/categories.json` cases
([I18N §8](../../docs/I18N.md#8-adding-a-language)).

Python 3.9+ with the standard library only. It writes:

| File | Used by |
|---|---|
| `shared/data/aisles.json` | canonical file; Android packages it as a Java resource (`android/app/build.gradle.kts`) |
| `core/src/domain/aisles.generated.ts` | `@panko/core` (web, server) |
| `ios/PankoKit/Sources/PankoKit/AisleData.generated.swift` | PankoKit |

The core, PankoKit and Android tests fail if a copy differs from `shared/data/aisles.json`. After regenerating,
review the cases in `shared/fixtures/categories.json` and run the three test suites.
