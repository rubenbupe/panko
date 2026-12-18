# Units and conversions

`shared/data/units.json` (schema `shared/schema/units.schema.json`) is the language-independent unit table shared by
web, server, iOS and Android. Words for units (aliases, display names) live in the lexicons
(`shared/data/lexicon/<lang>.json`, [I18N §7](I18N.md#7-text-detection-lexicons)).

## Canonical units

Each key of `units` is the canonical id stored in recipes (`g`, `kg`, `ml`, `l`, `cup`, `tbsp`, `tsp`, `oz`, `lb`,
`clove`, `pinch`, `can`, `slice`, `bunch`, `piece`).

| Field | Meaning |
|---|---|
| `dimension` | `mass`, `volume` or `count` (counts never convert). |
| `system` | `metric`, `us` or `none` (spoon measures belong to both systems and are never converted). |
| `toBase` | Grams or millilitres per unit (`cup` = 240 ml, `oz` = 28.3495 g, `lb` = 453.592 g). |
| `symbols` | Language-independent spellings recognized as this unit (`g`, `kg`, `oz`…), written without a space or plural. |
| `format` | Optional rounding when displayed: at most `maxFractionDigits` decimals, and whole numbers from `wholeFrom` on (`g`/`ml`: 1 decimal, whole from 10; `kg`/`l`: 2 decimals). |

## Conversion rules

`conversions.<system>.<sourceUnit>` is an ordered list of candidates `{ unit, multiply?, divide?, min?, below? }`.
The converted value is `quantity × multiply ÷ divide[0] ÷ divide[1]…`; the **first** candidate whose condition holds
(`min` inclusive, `below` exclusive, both tested on the converted value) wins. A range (`2-3 cups`) converts its
maximum with the candidate chosen for the minimum, so both ends keep the same unit. Units with no entry for the
target system are left as they are.

Examples: 2 cups → metric → `l` would give 0.48 (< 1) so `ml`: 480 ml; 50 ml → imperial → `tbsp` while below 4 tbsp,
otherwise `cup` (÷ 236.588).

The constants reproduce the previous hard-coded behaviour exactly; `shared/fixtures/conversion.json` and
`shared/fixtures/scaling.json` must keep passing unchanged on every platform.

## Durations

`durations` (`day`, `hour`, `minute`, `second`) gives each duration unit its length in `seconds`, language-free
`symbols` (`d`, `h`, `m`, `s`), `stepSymbols` (symbols also accepted inside recipe steps: only `h`, because `m`/`s`
are too ambiguous there) and `inSteps` (whether timers in steps detect it; days are only used by importers).
Duration *words* (`minutos`, `hours`…) come from each lexicon's `durations`.

## Display

Quantities are formatted with the display locale: the decimal separator comes from the UI locale (`1,5` in Spanish,
`1.5` in English) and unit names use the UI language's plural rules (`1 taza`, `2 tazas`, `½ taza`). Fixtures may set
`"locale"` to check another locale; without it the cases run in Spanish (`es`).

## Regenerating

The platform copies are generated together with the lexicons: `python3 shared/lexicon/build_lexicon.py`
(`--check` to verify). The import-time measurement converter (`core/src/recipe/units.ts`, temperatures and pan
lengths) has its own tables and is not driven by this file yet.
