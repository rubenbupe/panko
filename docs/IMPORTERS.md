# Panko — importers from other apps

Goal: anyone can bring their cookbook over from the app they use today without losing anything (photos, tags, favorites,
times, notes, source). Importers for **export formats** are deterministic: they use no AI, need no account
and work offline. Anything that is not a structured format (PDF, cookbook photos, loose text) goes through the server's AI
import (ARCHITECTURE §8), visible only if the user has permission.

Contents: §1 common rules · §2 Crouton · §3 plan and status · §4 common contract for the new importers (model,
detection, helper functions) · §5 Paprika · §6 Mela · §7 Recipe Keeper · §8 schema.org · §9 Mealie · §10 UI and
"open with" · §11 where each importer lives.

## 1. Common rules (every importer)

- **Nothing is ever overwritten or deleted.** Importing only adds. Each recipe read is resolved like this, in this order
  (vectors `import-common.json#dedupe`):
  1. A recipe with the same `id` exists: if it is not deleted → it is **skipped** ("already there"); if it is in the trash → it is
     **restored** with the imported data.
  2. Otherwise, if the recipe carries a `sourceURL`: a non-deleted one with the same `sourceURL` exists (trimmed, no trailing `/`) → skipped.
  3. Otherwise: a non-deleted one **from before this import** exists with the same normalized title (lowercase, without
     diacritics or symbols, collapsed spaces: `normalizeTitle`) and **either of the two has no `sourceURL`** → skipped.
     Two recipes with the same title and different URLs are different recipes.
  4. Otherwise → it is **imported**.

  Recipes created in the same import only count for rules 1 and 2 (two "Tortilla" without a URL in the same
  file are two recipes; the same URL twice, one). Crouton (§2) follows this order too.
- **Stable ids**: if the format carries a UUID per recipe, it is used as the Panko `id` (lowercase on Android/server/web,
  `UUID` on iOS). Re-importing the same file does not duplicate. Without a UUID: UUIDv5 with the namespace
  **`NS_IMPORT = b3a0ab17-c776-49fb-8bb2-d7cb8ce56d52`** (§4.4).
- **Tags**: matched by name (`normalizeTitle`) with existing ones; if missing, created with the closest Panko
  color (§1.1; formats without color → `blue`). Within a recipe duplicates are removed (same normalized form; the first
  spelling wins). Source **folders/categories** → tags, unless the format carries **named collections**
  (Recipe Keeper only) → Panko folders (matched by name like tags; created if missing).
- **Favorites**: only the source's native flag (Paprika `on_favorites`, Mela `favorite`, Recipe Keeper
  `recipeIsFavourite`, Mealie favorite of any user in the backup) → `isFavorite`. Tags are
  imported as is even if they are called "Favorite" (tags never become favorites).
- **Rating**: Panko has `rating` 0–5 (0 = not rated). The source's **personal** rating → `rating`
  (rounded to the nearest integer, .5 up, clamped to 0–5). Public ratings (schema.org
  `aggregateRating`) are ignored. It never becomes a tag.
- **Text**: one line per ingredient and per step (internal line breaks → space); sections as `# Name` (or the
  `Name:` line as is if the source already writes it that way: the Panko parser treats both as headers).
  Structured quantities are written as text the Panko parser understands (SPEC "Ingredient parser"): unicode fractions for
  ¼ ⅓ ½ ⅔ ¾ (with the integer part glued: `1½`), otherwise a decimal with a comma (`2,2`), ranges `a-b` (`quantityText`).
- **Photos**: the first → main photo, the rest → additional (max. **20** per recipe), as **JPEG with a longest side of at most
  1600 px** (quality 0.82, honoring EXIF). A JPEG that already fits and weighs ≤ 500 KB is stored as is. JPEG, PNG, WebP,
  HEIC and GIF (first frame) are accepted and re-encoded; this is the rule for every photo a client stores; the
  server checks it on upload and generates WebP thumbnails for the web. Bytes that are not an image (signature) or cannot
  be decoded → skipped without error. **Images are never downloaded by URL** when importing a file.
- **Dates**: the source's `createdAt` if present; otherwise, the time of the import. Everything ends up `dirty` (pending sync).
- **Progress and memory**: processed recipe by recipe (streaming the zip), saving every ~20; the UI shows "Importing
  123 of 463…" and at the end a summary: imported, already there, with errors (with names).

### 1.1 Closest tag color

By hue (HSV), not by RGB distance (Crouton's blue `#3398EE` would come out "teal" in RGB). Invalid or missing hex → `blue`.
Saturation `(max-min)/max < 0.2` (or `max = 0`) → `gray`. Otherwise, the hue in degrees `[0, 360)` (normalized: negatives
get 360 added) is compared by circular distance with: red 4, orange 35, yellow 48, green 135, teal 190, blue 211, indigo 241,
purple 283, pink 349; on a tie the first in that list wins.

## 2. Crouton (`.zip` from "Export recipes" or loose `.crumb` files) — **implemented (iOS, Android)**

Export: a `.zip` with one `.crumb` per recipe; each `.crumb` is UTF-8 JSON:

| Crouton | Panko |
|---|---|
| `uuid` | `id` |
| `name` | `title` |
| `serves` | `servings` (missing → 0) |
| `duration` (min) | `prepMinutes` |
| `cookingDuration` (min) | `cookMinutes` |
| `webLink` | `sourceURL` |
| `sourceName` | `sourceName`; if missing and there is a `webLink`, its host without `www.` |
| `notes` | `notes` |
| `neutritionalInfo` (sic) | `nutrition` |
| `images[]` (base64 JPEG) | main photo + additional |
| `sourceImage` (base64 JPEG, photo of the source) | last additional photo |
| `tags[] {name, color}` | tags (§1), all as is; `isFavorite` always `false` |
| `folderIDs[]` | ignored (the export carries no folder names) |
| `ingredients[]` (sorted by `order`) | `ingredientsText` (below) |
| `steps[] {step, isSection}` (sorted by `order`) | `stepsText`; `isSection` → `# step` |
| `defaultScale`, `isPublicRecipe` | ignored |

Ingredient → line: `[quantity] [unit] name` with `quantity {amount, secondaryAmount?, quantityType}`:

| `quantityType` | unit written |
|---|---|
| `ITEM` | (none; the name usually carries it already: "cda Aceite") |
| `GRAMS` / `KGS` | `g` / `kg` |
| `MILLS` / `LITRES` | `ml` / `l` |
| `TEASPOON` / `TABLESPOON` | `cdta` / `cda` |
| `CUP` | `taza` (quantity ≤ 1) / `tazas` |
| `OUNCE` / `POUND` | `oz` / `lb` |
| `RECIPE` | reference to another recipe: name only |
| unknown | no unit |

`amount` 0 or no `quantity` → name only. `secondaryAmount` > `amount` → range `amount-secondaryAmount`.
Vectors: `shared/vectors/crouton.json`. `summary` = `""`, `rating` = 0, `folders` = `[]`.

**On the server** the same `@panko/core` importer runs as a background job on an upload with `kind: "archive"`, for
every format of §3: API, the optional `createdAt` map (set creation dates the export lacks) and `overwriteCreatedAt`
(fix them on already imported recipes without duplicating) are specified in ARCHITECTURE §6.8.1.

## 3. Plan and status

The most widespread recipe apps. **Implemented on iOS, Android and web** (built in parallel on all three against this
contract and the vectors; per-client status in [FEATURES.md](FEATURES.md) → Import). They all follow §1 and §4.

| # | App | Files | Section | Vectors | Status |
|---|---|---|---|---|---|
| 1 | **Paprika 3** | `.paprikarecipes` (zip of gzip) / `.paprikarecipe` (gzip) | §5 | `paprika.json` | iOS ✓ Android ✓ web ✓ |
| 2 | **Mela** | `.melarecipes` (zip of JSON) / `.melarecipe` (JSON) | §6 | `mela.json` | iOS ✓ Android ✓ web ✓ |
| 3 | **Recipe Keeper** | `.zip` with `recipes.html` + `images/` (or a loose `recipes.html`) | §7 | `recipekeeper.json` | iOS ✓ Android ✓ web ✓ |
| 4 | **Generic schema.org** | `.json` (Recipe, list or `@graph`), `.html` with JSON-LD/microdata, `.zip` of `.json` (Nextcloud Cookbook) | §8 | `schemaorg-archive.json` | iOS ✓ Android ✓ web ✓ |
| 5 | **Mealie** | recipe export `.zip`, single-recipe `.zip`, backup `.zip` (`database.json`), loose `.json` | §9 | `mealie.json` | iOS ✓ Android ✓ web ✓ |
| 6 | **Crouton** | `.zip` of `.crumb` / `.crumb` | §2 | `crouton.json` | iOS ✓ Android ✓ web ✓ |

Common to all: `import-detect.json` (detection, §4.2) and `import-common.json` (functions in §4.3–§4.6). The vectors' input
files live in `shared/vectors/import-fixtures/` and are generated by `shared/vectors/tools/build_import_vectors.py`
(Python 3 standard library only; everything synthetic).

Out of scope: Tandoor, Copy Me That, Cookmate, Plan to Eat, Chowdown, My Recipe Box, Cook'n, Mealie v0.x (the
old `recipes/<slug>.json` export without a folder is recognized by the zip-of-`.json` rule in §4.2 if it has the shape
of §9, but it is not tested), legacy formats. Apps without a usable export (AnyList, Samsung Food, Pestle…) → URL import
or AI import.

## 4. Common contract for the new importers (§5–§9)

### 4.1 Output: `ImportedRecipe`

Each importer produces, recipe by recipe and in source order, an `ImportedRecipe` (it is the `ArchiveRecipe` of
`@panko/core` and `PankoKit`, extended with `summary`, `rating` and `folders`) or an error per entry:

| Field | Type | Notes |
|---|---|---|
| `id` | uuid (lowercase) | §4.4 |
| `title` | string | `oneLine`; may end up `""` (on save → "Untitled") |
| `summary` | string | short description; trimmed; `""` if missing |
| `servings` | int 0–1000 | 0 = unknown |
| `prepMinutes`, `cookMinutes` | int ≥ 0 | §4.3 "Recipe times" |
| `sourceURL` | string \| null | only `http(s)://` (§4.3 "Source") |
| `sourceName` | string \| null | |
| `notes` | string | trimmed, `\r\n` → `\n`, keeps internal line breaks |
| `nutrition` | string | one line per fact (§4.3 "Nutrition") or the source's free text, trimmed |
| `rating` | int 0–5 | §1 |
| `isFavorite` | bool | §1 |
| `tags` | `[{name, color}]` | no duplicates (§1); color `blue` if the source has none |
| `folders` | `[string]` | Recipe Keeper only |
| `ingredientsText`, `stepsText` | string | lines joined with `\n`, no empty lines (§4.5) |
| `createdAt` | ms epoch \| null | null = time of the import |
| photos | list of bytes | in order; the vectors only check `photoCount` = number with a valid image signature (max. 20) |

**Entry error** (counts as "with errors", does not abort): unreadable JSON/gzip, unsupported zip compression (only
*stored* 0 and *deflate* 8), entry > 100 MB uncompressed, or empty recipe (`not_a_recipe`: empty title **and** no
ingredients **and** no steps). Error name in the summary: the name of the zip entry (or of the file); for entries
that may carry several recipes (schema.org JSON, `recipes.html`, `database.json`) `"<entry>#<n>"` with `n` = 0-based index
of the recipe within that entry. If the whole container cannot be read → global error `unreadable_file`.

Zip entries that are always ignored (neither recipe nor error): directories, everything under `__MACOSX/`, base names
starting with `._`, `.DS_Store`, `Thumbs.db`.

### 4.2 Detection: `detectFormat(fileName, bytes)`

A single function on all three platforms (vectors `import-detect.json`). Returns
`{ format: crouton | paprika | mela | recipekeeper | schemaorg | mealie | unknown, container: zip | file }`. `bytes` is the
whole file (or, in streaming implementations, the header plus the zip entry list and the reads of the
entries requested by rule B6). Extensions and names are compared **case-insensitively**.

**A. By signature** (never by extension):

1. `50 4B 03 04`, `50 4B 05 06` (empty zip) or `50 4B 07 08` → **zip** → rules B.
2. `1F 8B` → **gzip** → `paprika` / `file` (only Paprika produces gzip; if there is no recipe inside it will be an entry error).
3. Otherwise: strip the UTF-8 BOM (`EF BB BF`) and leading whitespace and look at the first character:
   - `{` or `[` → **JSON** → rules C (if it cannot be parsed → `unknown`);
   - `<` → **HTML** → rules D;
   - anything else (or an empty file) → `unknown` / `file`.

**B. Zip** (`container: zip`). Every entry is listed (without the ones ignored in §4.1) and the **first rule that
holds** wins, in this order, looking at all entries (not the first one that appears):

1. any ends in `.crumb` → `crouton`;
2. any ends in `.paprikarecipe` → `paprika`;
3. any ends in `.melarecipe` → `mela`;
4. there is a `recipes.html` at the root or inside **one** folder (`X/recipes.html`) → `recipekeeper`;
5. there is a `database.json` at the root or inside a folder → `mealie` (backup);
6. there are `.json` entries: up to 5 of them are read, in central directory order, and classified with rules C;
   the first one that yields `mealie` or `schemaorg` decides;
7. otherwise → `unknown`.

**C. JSON** (`container: file`). Extension first: `.crumb` → `crouton`; `.melarecipe` → `mela`; `.paprikarecipe` →
`paprika` (uncompressed JSON). Otherwise, by content, on `v` = the root object or, if it is an array, its first
object element (array without objects → `unknown`); the first one wins:

1. `v` has `@context`, `@type` or `@graph` → `schemaorg`;
2. `v` has `recipe_ingredient` or `recipe_instructions`, or `recipeIngredient` is an array whose first element is an
   object → `mealie`;
3. `v` has `uid` and (`directions` or `ingredients`) → `paprika`;
4. `v` has `title` and (`ingredients` or `instructions`) and no `name` → `mela`;
5. `v` has `uuid` and (`ingredients` or `steps`) → `crouton`;
6. `v` has `name` and (`recipeIngredient` or `recipeInstructions`) → `schemaorg`;
7. otherwise → `unknown`.

**D. HTML** (`container: file`), on the full text:

1. `itemprop\s*=\s*["']?recipeId\b` → `recipekeeper` (a loose `recipes.html`: no photos);
2. `application/ld\+json` or `itemtype\s*=\s*["']?https?://schema\.org/Recipe` → `schemaorg`;
3. otherwise → `unknown`.

With `unknown`, the UI says "We don't recognize this file" and lists the supported formats (§10).

### 4.3 Helper functions (vectors `import-common.json`)

**`parseDurationText(text) → int | null`** (minutes). For every time in §5–§9.

1. `null`, empty or whitespace only → `null`.
2. `t` = trimmed text. If it matches ISO 8601 (`^P…`, case-insensitive) → `parseMinutes` from
   `durations.json` (`PT0H30M0S` → 30; `PT0S` → 0). If it starts with `P`/`p` and is not valid ISO, continue with step 3.
3. Number only `^\d+([.,]\d+)?$` → minutes, truncated (`"75"` → 75, `"75.9"` → 75).
4. `^(\d+):(\d{2})$` → `h*60 + m` (`"1:15"` → 75).
5. `^(\d+)\s*h\s*(\d{1,2})$` (after lowercasing) → `h*60 + m` (`"1h15"` → 75).
6. Otherwise: `f` = `fold(t)` (NFD without marks, lowercase: `días` → `dias`) and **all** matches of

   ```
   (?:NUM\s*(?:-|–|to|a)\s*)?(NUM)\s*(UNIT)(?!\p{L})      NUM = \d+(?:[.,]\d+)?   (decimal comma or point)
   ```

   are added up, with UNIT (alternatives in this order, longest first): days `dias|dia|days|day|d` (×1440), hours
   `horas|hora|hours|hour|hrs|hr|h` (×60), minutes `minutos|minuto|minutes|minute|mins|min|m` (×1), seconds
   `segundos|segundo|seconds|second|secs|sec|seg|s` (÷60). In a range (`10-15 mins`, `10 a 15 minutos`) the
   **second** number counts (15), like timers. Result = `floor(total)`, capped at 366 days. No match →
   `null` (`"overnight"`, `"4 horneado"`, `"1 medium"`).

**Recipe times**: `prep = parse(prep) ?? 0`, `cook = parse(cook) ?? 0`, `total = parse(total) ?? 0`; if
`cook == 0` and `total > prep` → `cook = total − prep`. (Panko does not store the total separately: this way `prep + cook` reproduces it.)

**`parseServingsText(value) → int`**: JSON number → truncated if within 1–1000, otherwise 0. Text → the **first** group of
digits (`\d+`) whose value is within 1–1000 (`"Serves 4-6"` → 4, `"4 raciones"` → 4, `"makes 1½ cups"` → 1,
`"0 raciones, 3 personas"` → 3); none → 0. Array → the first element (text or number) containing a digit.
`null` → 0.

**`parseDate(text) → ms | null`**: accepts `YYYY-MM-DD` (UTC midnight) and `YYYY-MM-DD[T ]HH:MM[:SS[.fraction]]` optionally
followed by `Z`, `±HH:MM` or `±HHMM`; **no zone → UTC**. The fraction accepts 1–9 digits and is truncated to ms. Impossible
dates (`2023-13-01`) or other formats → `null`. **`melaDate(n)`**: number = seconds since 2001-01-01 UTC →
`floor((n + 978307200) * 1000)`; not a number → `null`.

**Source**: `source(urlCandidates[], nameCandidate)`: `sourceURL` = the first candidate that, trimmed, starts with
`http://` or `https://` (case-insensitive; stored trimmed, with no further normalization). `sourceName` =
`nameCandidate` trimmed if it is not empty and not an `http(s)` URL; otherwise, the host of `sourceURL` lowercased without `www.`; otherwise
`null`.

**Nutrition** (formats with structured data): one `Label: value` line per present, non-empty fact, in this order
(the labels are the literal Spanish strings written to the recipe):

| Label | schema.org | Mealie | Recipe Keeper (unit appended) |
|---|---|---|---|
| Ración | `servingSize` | — | `recipeNutServingSize` |
| Calorías | `calories` | `calories` | `recipeNutCalories` (none) |
| Grasas | `fatContent` | `fat_content` | `recipeNutTotalFat` (g) |
| Grasas saturadas | `saturatedFatContent` | `saturated_fat_content` | `recipeNutSaturatedFat` (g) |
| Hidratos | `carbohydrateContent` | `carbohydrate_content` | `recipeNutTotalCarbohydrate` (g) |
| Azúcares | `sugarContent` | `sugar_content` | `recipeNutSugars` (g) |
| Fibra | `fiberContent` | `fiber_content` | `recipeNutDietaryFiber` (g) |
| Proteínas | `proteinContent` | `protein_content` | `recipeNutProtein` (g) |
| Sal | `sodiumContent` | `sodium_content` | `recipeNutSodium` (mg) |
| Colesterol | `cholesterolContent` | `cholesterol_content` | `recipeNutCholesterol` (mg) |

Value: `oneLine` text (HTML cleaned in schema.org); JSON numbers as a decimal with a point and no trailing zeros (`41.5`,
`450`). The Recipe Keeper unit is appended with a space only if the value is a pure number (`20.5` → `20.5 g`). Mealie
and schema.org are written as is (units are not guessed). Other keys (`transFatContent`, `unsaturated_fat_content`…)
are ignored. The labels are the ones the iOS JSON-LD importer already uses (`Sal` = sodium, existing convention).

**`quantityText(x)`**: the one from §1/`rules.ts` (vectors in `import-common.json#quantityText`).

### 4.4 Ids

**`sourceUuid(value) → uuid | null`**: trims, strips a `urn:uuid:` prefix and `{…}` braces; accepts the hyphenated form
or 32 hex digits without hyphens (Mealie on SQLite) and returns the canonical lowercase hyphenated form. The nil UUID
(all zeros) and anything else → `null`.

Order for each recipe's `id`:

1. the format's native UUID (`sourceUuid`) if present;
2. if the format carries a non-empty native id that is not a UUID (Paprika `uid`, Mela `id`, Recipe Keeper `recipeId`):
   `uuidv5(NS_IMPORT, "<format>\n<trimmed native id>")`;
3. otherwise: `uuidv5(NS_IMPORT, "<format>\n<normalizeTitle(title)>\n<sourceURL or ''>")`, and if that same key already came
   up earlier **in the same file**, `"\n<n>"` is appended (n = 1, 2… by order of appearance).

`<format>` is the `detectFormat` value (`paprika`, `mela`, `recipekeeper`, `schemaorg`, `mealie`). `name` in UTF-8;
UUIDv5 per RFC 9562 (SHA-1), like `ids.json`. **`NS_IMPORT = b3a0ab17-c776-49fb-8bb2-d7cb8ce56d52`** (also in
`import-common.json#namespace`). `importArchive` in `@panko/core` follows this rule (it used to derive ids with
`uuidv5(NS_PANKO, "import:…")`).

### 4.5 Ingredient and step lines

For text formats (Paprika, Mela, Recipe Keeper, schema.org with text instructions) the block is split on
line breaks (`\r\n`, `\r`, `\n`) and each line goes through `cleanIngredientLine` / `cleanStepLine`; structured ones
(HowToStep, Mealie) pass each element's text through the same function. Steps, in order:

1. Markdown links `[text](url)` → `text`; `**` are removed;
2. `oneLine` (any whitespace, line breaks included, → one space; trimmed);
3. if it starts with `#`: all leading `#` and a trailing `:` are removed, it is trimmed and written as `# <text>`
   (`#Sofrito` → `# Sofrito`); if it ends up empty → discarded;
4. ingredients: a leading bullet `^[-*•·]\s+` is removed (`- 1/2 cebolla` → `1/2 cebolla`; numbering is **not** removed);
   steps: `^(?:paso|step)\s*\d{1,3}\s*[:.)\-–]?\s*` is removed (case-insensitive), or otherwise
   `^\d{1,3}\s*[.)]\s+`, or otherwise `^[-*•·]\s+` (`1. Pela` → `Pela`; `1.5 kg…` and `10.Hornea` do not change);
5. empty → discarded.

`Name:` lines are left as they are (they are already headers for Panko). The source's **structural** headers (HowToSection,
Recipe Keeper bold, Mealie `title`) are written as `# <title without trailing ":">`.

### 4.6 Duplicates

`import-common.json#dedupe` pins the §1 rules with `existing` / `incoming` lists → `import | skip | restore` per recipe.

## 5. Paprika 3 (`.paprikarecipes` / `.paprikarecipe`)

**Container**: `.paprikarecipes` = zip with one `<name>.paprikarecipe` entry per recipe; **each entry is UTF-8 JSON
compressed with gzip** (not a nested zip). A loose `.paprikarecipe` = the same gzip. Detection: §4.2 A2/B2 (and C for
uncompressed JSON). Photos travel inside the JSON as base64. Dates without a zone → UTC.

| Paprika | Panko |
|---|---|
| `uid` (uppercase UUID; sometimes another string) | `id` (§4.4: UUID → as is; another string → `uuidv5("paprika\n<uid>")`) |
| `name` | `title` (`oneLine`) |
| `description` | `summary` |
| `ingredients` (text, `\n`) | `ingredientsText` (§4.5) — "Para la salsa:" lines are already headers |
| `directions` (text, `\n`, often with blank lines between steps) | `stepsText` (§4.5) |
| `notes` | `notes` |
| `nutritional_info` (free text) | `nutrition` (trimmed, as is) |
| `servings` (text: "4 raciones") | `servings` (`parseServingsText`) |
| `prep_time` / `cook_time` / `total_time` (free text: "1 hr 15 mins") | `prepMinutes` / `cookMinutes` (§4.3 "Recipe times") |
| `source_url`, `source` | `source([source_url, source], source)`: `source` is usually the name of the website or book |
| `rating` (0–5) | `rating` |
| `categories[]` (names) | tags, in order |
| `on_favorites` (`true`/`1`/`"1"`/`"true"` = yes; missing = no) | `isFavorite` |
| `photo_data` (base64 JPEG) | main photo |
| `photos[] {name, filename, hash, data}` | additional photos, in order (those with `data`); a `data` identical to one already used is skipped |
| `created` (`"YYYY-MM-DD HH:MM:SS"`, local time of the source device, no zone) | `createdAt` (`parseDate`, as UTC) |
| `difficulty`, `image_url` (URL: not downloaded), `photo`, `photo_hash`, `photo_large`, `photo_url`, `hash`, `scale`, `in_trash`, `is_pinned`, `on_grocery_list` | ignored |

There are no folders. An entry that is not gzip or whose JSON cannot be read → error with the entry name.

## 6. Mela (`.melarecipes` / `.melarecipe`)

**Container** ([official format](https://mela.recipes/fileformat/)): `.melarecipes` = zip with one `.melarecipe` per recipe;
`.melarecipe` = uncompressed UTF-8 JSON. Text fields accept Markdown (links, `#`, `*`, `**`).

| Mela | Panko |
|---|---|
| `id` (UUID; those imported from the web use the URL without the scheme) | `id` (§4.4: UUID → as is; anything else → `uuidv5("mela\n<id>")`) |
| `title` | `title` |
| `text` (summary, Markdown) | `summary` (links → text, no `**`, trimmed) |
| `ingredients` (text; `#` = group) | `ingredientsText` (§4.5: `#Sofrito` → `# Sofrito`, `* 1 chorizo` → `1 chorizo`) |
| `instructions` (text; Markdown) | `stepsText` (§4.5) |
| `notes` | `notes` (links → text, no `**`) |
| `nutrition` (free text) | `nutrition` (same) |
| `yield` (text or number) | `servings` (`parseServingsText`) |
| `prepTime` / `cookTime` / `totalTime` (free text) | §4.3 "Recipe times" |
| `link` (any text) | `source([link], link)` |
| `categories[]` | tags, in order |
| `favorite` | `isFavorite` |
| `wantToCook` = `true` | tag **"Por probar"** (literal Spanish name, "To try"; color `blue`), after the categories |
| `date` (seconds since **2001-01-01** UTC, not 1970) | `createdAt` (`melaDate`) |
| `images[]` (base64) | main photo + additional |

No rating (`rating` 0) and no folders.

## 7. Recipe Keeper (`RecipeKeeper_<date>.zip`)

**Container**: zip with `recipes.html` (every recipe) and `images/<recipeId>_<n>.jpg`; it may come inside a
wrapper folder. A loose `recipes.html` is also accepted (no photos). The HTML is **not strict** (unquoted
attributes, unclosed `<meta>`, `itemprop=photo0/>`): a tolerant reader is needed; it is read **only by `itemprop`** (the
visible labels are translated: "Courses", "Platos", "Portate"…). The generic `extractMicrodata` does not work: one block
does not declare an `itemtype` and the properties are not schema.org's.

Each recipe is a `div` whose class contains `recipe-details`, in document order:

| Recipe Keeper (`itemprop`) | How it is read | Panko |
|---|---|---|
| `recipeId` | `<meta content>` | `id` (§4.4: UUID → as is; anything else → `uuidv5("recipekeeper\n<id>")`) |
| `recipeIsFavourite` | `<meta content>` `True`/`False` | `isFavorite` (`True`, case-insensitive) |
| `recipeRating` | `<meta content>` 0–5 | `rating` |
| `name` | element text (`<h2>`) | `title` |
| `recipeCourse` | the first is usually a `<span>` (text) and the following ones `<meta content>`; all in order | tags |
| `recipeCategory` | `<meta content>` each (the visible `<span>` without `itemprop` does not count) | tags, after the courses |
| `recipeCollection` | `<meta content>` or text | **folders** (`folders`) |
| `recipeSource` | text | `source([v], v)` (text that is not a URL, e.g. "Recipe Keeper", → `sourceName`) |
| `recipeYield` | text | `servings` (`parseServingsText`) |
| `prepTime` / `cookTime` | `<meta content>` ISO 8601 (`PT0S` = no data) | §4.3 "Recipe times" (there is no total) |
| `recipeIngredients` | each child `<p>` = one line | `ingredientsText` |
| `recipeDirections` | each `<p>` = one step | `stepsText` |
| `recipeNotes` | non-empty `<p>` joined with `\n` (or the `div` text if it has no `<p>`) | `notes` |
| `recipeNut*` | `<meta content>` | `nutrition` (§4.3) |
| `photo0`, `photo1`, … (`<img src>`) | by number | photos in that order; if there is no `photoN`, the `<img class="recipe-photo">` |
| `recipeShareId` | — | ignored |

Text of a `<p>`: entities decoded, `oneLine`; empty `<p>` are discarded. A `<p>` whose whole text is inside
`<b>`/`<strong>` (even with an `<i>` inside) is a **header** → `# <text without trailing ":">`; the rest goes through §4.5
(`1. Tritura…` → `Tritura…`). Photo paths are relative to the `recipes.html` folder, without leaving it (`..` → skipped);
one that does not exist in the zip is skipped. No summary and no creation date (`createdAt` null).

## 8. Generic schema.org (`.json`, `.html`, `.zip` of `.json`)

Covers JSON-LD exports (RecipeSage, Nextcloud Cookbook, website copies, other apps). Containers:

- **`.json`**: a `Recipe` object, an array, an object with `@graph`, or nested (`mainEntity`, `itemListElement`,
  `hasPart`). **All** recipes are imported: depth-first walk, in order; an object whose `@type` (string or
  array, with or without a `https?://schema.org/` prefix) includes `Recipe` is a recipe and the walk does not descend into it. Objects of
  another type are ignored without error.
- **`.html`**: JSON-LD from every `<script type="application/ld+json">` (with the same walk) and, if there is none, microdata
  `itemtype=…schema.org/Recipe` (the extractors that already exist on each platform).
- **`.zip` of `.json`** (Nextcloud Cookbook: `<Recipe>/recipe.json` + `full.jpg`, `thumb.jpg`, `thumb16.jpg`): each
  `.json` entry is processed like a loose `.json`; the main photo is `full.jpg` / `full.jpeg` / `full.png` /
  `full.webp` from the **same folder** (thumbnails are ignored), and it goes before the `image` ones.

| schema.org | Panko |
|---|---|
| `@id` or `identifier` (string or `PropertyValue.value`) | `id` if `sourceUuid` yields a UUID (e.g. `urn:uuid:…`); otherwise §4.4 step 3. The Nextcloud `id` (a number) is ignored |
| `name` (or `headline`) | `title` (HTML cleaned) |
| `description` | `summary` (HTML cleaned: `cleanHtml`) |
| `recipeYield` (number, text or array) | `servings` (`parseServingsText`) |
| `prepTime` / `cookTime` / `totalTime` (ISO 8601; free text tolerated) | §4.3 "Recipe times" (`parseDurationText` covers both) |
| `recipeIngredient` (or `ingredients`) | each string, HTML cleaned and split on line breaks, → §4.5 |
| `recipeInstructions` | string → split into lines; `HowToStep` → its `text` (or `name` if there is no `text`); `HowToSection` → `# <name>` and then its `itemListElement`; `ItemList` → its elements; all through §4.5 |
| `url`, `mainEntityOfPage` (string or `@id`) | `source([url, mainEntityOfPage], publisher.name)` |
| `publisher.name` (string or object) | `sourceName` (otherwise, host) |
| `recipeCategory`, `recipeCuisine`, `keywords` (comma-separated text or array) | tags, in that order, no duplicates |
| `nutrition` (`NutritionInformation`) | `nutrition` (§4.3) |
| `image` (string, `ImageObject`, array) | **only** `data:image/…;base64,` URIs → photos, in order. `http(s)` URLs **are not downloaded** and are discarded (decision: importing a file makes no network requests) |
| `dateCreated` | `createdAt` (`parseDate`); `datePublished`/`dateModified` are ignored |
| `aggregateRating`, `author`, `video`, `tool`, `supply`, `suitableForDiet` | ignored |

No favorite, rating, notes or folders. A recipe with an empty title and no ingredients or steps → error
`"<file>#<n>"`.

## 9. Mealie (v1.x, v2.x and v3.x)

Mealie stores data in snake_case. There are four file shapes; they all end in the same per-recipe mapping.

| File | How you get it | Structure |
|---|---|---|
| **Recipe export** | Data management / bulk actions → Export | zip with `recipes/<slug>/<slug>.json` and `recipes/<slug>/images/original.webp` (+ `min-original.webp`, `tiny-original.webp`) |
| **Single recipe download** | recipe menu → Download | zip with `<slug>.json` at the root (the photo next to it or in `images/`) |
| **Backup** | Admin → Backups | zip with `database.json` (table dump) and `data/recipes/<id>/images/original.webp` |
| **Loose JSON** | API (`GET /api/recipes/<slug>`) | a recipe object; may come in camelCase |

**Photo** (one per recipe): the first that exists of `original`, `min-original`, `tiny-original`, with extension `webp`,
`jpg`, `jpeg` or `png`, looking in `<json folder>/images/` and then in `<json folder>/`; in the backup,
in `data/recipes/<id>/images/` with the hyphenated id and, otherwise, without hyphens. WebP is re-encoded to JPEG (§1).

### 9.1 Recipe (export / download / API JSON)

The API camelCase aliases in parentheses are accepted.

| Mealie | Panko |
|---|---|
| `id` (UUID) | `id` (`sourceUuid`) |
| `name` | `title` |
| `description` | `summary` |
| `recipe_servings` (v2+, number) → otherwise `recipe_yield_quantity` (v2+) → otherwise `recipe_yield` (`recipeServings`, `recipeYieldQuantity`, `recipeYield`) | `servings`: number > 0 → **rounded** (.5 up, max. 1000); otherwise `parseServingsText(recipe_yield)` |
| `prep_time` (`prepTime`) | `prepMinutes` |
| `perform_time` (`performTime`; it is the UI's "Cook time") → if empty `cook_time` (`cookTime`) | `cookMinutes` |
| `total_time` (`totalTime`) | §4.3 "Recipe times". All are free text ("1 hour 15 minutes"). If `prep_time_seconds` / `perform_time_seconds` / `total_time_seconds` (> 0) exist, they win over the text: `floor(s/60)` |
| `org_url` (`orgURL`) | `source([org_url], null)` |
| `recipe_category[].name` (`recipeCategory`) and then `tags[].name` | tags, no duplicates |
| `recipe_ingredient[]` (`recipeIngredient`) | `ingredientsText` (§9.3) |
| `recipe_instructions[] {title, text}` (`recipeInstructions`) | `stepsText`: non-empty `title` → `# title`; `text` → §4.5 (`oneLine` + numbering); empty ones are skipped |
| `notes[] {title, text}` | `notes`: per note, trimmed non-empty `title` and `text` joined with `\n`; notes joined with `\n\n` |
| `nutrition {…}` | `nutrition` (§4.3) |
| `rating` (0–5, may be a decimal) | `rating` (rounded) |
| `created_at` (`createdAt`; ISO, usually without a zone and with microseconds) → otherwise `date_added` (`dateAdded`, `YYYY-MM-DD`) | `createdAt` (`parseDate`, no zone = UTC) |
| `slug`, `image`, `tools`, `settings`, `assets`, `extras`, `comments`, `last_made`, `date_updated`, `user_id`, `group_id`, `household_id`, `ingredient_references`, step `summary` | ignored (tools are **not** tags) |

Export JSONs carry no favorites (they are per user): `isFavorite` = false.

### 9.2 Backup (`database.json`)

Object `{ "<table>": [rows] }`. Ids may come hyphenated or as 32 hex (SQLite): **they are always compared by
`idKey` = without hyphens and lowercase**. Tables that are read (the rest — `users`, `groups`, `households`, tokens… —
are ignored and **stored nowhere**):

| Table | Fields | Use |
|---|---|---|
| `recipes` | those in §9.1 (without nested lists) | one recipe per row, in order. Every recipe in the backup is imported (from every group) |
| `recipes_ingredients` | `recipe_id, position, title, note, quantity, unit_id, food_id, original_text, referenced_recipe_id` | ingredients, sorted by `position` |
| `ingredient_units` | `id, name, abbreviation, use_abbreviation, plural_name, plural_abbreviation` | unit by `unit_id` |
| `ingredient_foods` | `id, name, plural_name` | food by `food_id` |
| `recipe_instructions` | `recipe_id, position, title, text` | steps, sorted by `position` |
| `tags` + `recipes_to_tags (recipe_id, tag_id)` | | tags |
| `categories` + `recipes_to_categories (recipe_id, category_id)` | | tags (before the `tags` ones) |
| `notes` | `recipe_id, title, text` | notes |
| `recipe_nutrition` | `recipe_id` + §4.3 keys | nutrition |
| `recipe_settings` (v1) | `recipe_id, disable_amount` | §9.3 |
| `users_to_recipes` (v2+) | `recipe_id, rating, is_favorite` | `isFavorite` = any row with `is_favorite`; `rating` if `recipes.rating` is 0/null: average of the `rating` > 0, rounded |
| `users_to_favorites` (v1) | `recipe_id` | any row → `isFavorite` |

`referenced_recipe_id` → the `name` of that recipe in `recipes` (for the §9.3 case with nothing else).

### 9.3 Ingredient → line

A row/object `{title, quantity, unit, food, note, display, original_text, referenced_recipe, disable_amount}`:

1. Non-empty `title` → first, the line `# <title>` (section header carried by the first ingredient of the section).
2. It is **unstructured** if `disable_amount` is `true` (on the ingredient or in `settings`/`recipe_settings`, v1) **or** it
   has neither `food` nor `unit`. Then the line is the first non-empty text of: `note`, `display`, `original_text`,
   name of the referenced recipe; and **`quantity` is ignored** (before Mealie 3.1 an unparsed line was stored
   with quantity 1 and the whole text in the note). No text → no line.
3. Otherwise: `[quantity] [unit] [food]` joined by spaces, plus the note:
   - quantity = `quantityText(quantity)` if `quantity > 0`;
   - unit = if `use_abbreviation` (`useAbbreviation`) and `abbreviation` is not empty → `plural_abbreviation` if
     `quantity > 1` and not empty, otherwise `abbreviation`; otherwise → `plural_name` if `quantity > 1` and not empty, otherwise `name`;
   - food = `plural_name` if `quantity > 1` and not empty, otherwise `name`;
   - non-empty note → `, note` if there is a food, ` note` otherwise.

   E.g.: `1.5 kg pollo, en trozos` → `1½ kg pollo, en trozos`; `3` + `patata`/`patatas` → `3 patatas`.
4. The resulting line goes through `cleanIngredientLine` (§4.5).

## 10. UI and "open with" (all three platforms)

**A single entry point**: Settings → Import / Export → **"Import from another app"** (subtitle: "Paprika,
Mela, Recipe Keeper, Mealie, Crouton or a schema.org file").

1. The file picker accepts **any file** (no filtering by type: `.paprikarecipes`/`.melarecipes` do not
   have a type the system knows and would show up greyed out).
2. `detectFormat` (§4.2). `unknown` → "We don't recognize this file" notice with the list of supported formats and their
   extensions; nothing else.
3. If recognized, it is imported straight away with progress "Importing 12 of 80…" (name of the detected format in the
   title: "Importing from Paprika") and, at the end, the §1 summary (imported, already there, with errors with names).
   While importing, another import cannot be started.

**Opening / sharing a file with Panko** launches exactly the same flow (from step 2):

- **iOS** (`Panko-Info.plist`): `UTImportedTypeDeclarations` (besides `com.panko.crouton-recipe` → `crumb`):
  `com.panko.paprika-recipes` → `paprikarecipes` (conforms to `public.data`), `com.panko.paprika-recipe` → `paprikarecipe`
  (`public.data`), `com.panko.mela-recipes` → `melarecipes` (`public.data`), `com.panko.mela-recipe` → `melarecipe`
  (`public.json`, `public.data`). `CFBundleDocumentTypes`: a "Recipes from another app" type (`Viewer`, `LSHandlerRank`
  `Alternate`) with those four UTIs + `public.json`; "Crouton recipe" and `public.zip-archive`
  (both `Alternate`) are kept. If the source app is installed and exports its own UTI for the extension, the system uses its own:
  that is why the internal picker asks for `UTType.data` and detection is by content. `onOpenURL` / opened document →
  copy to a temporary file with security-scoped access → flow.
- **Android** (`AndroidManifest.xml`): `VIEW` with `scheme` `content` and `file`, `host="*"`, `mimeType="*/*"` and
  `pathPattern` for `.crumb`, `.paprikarecipes`, `.paprikarecipe`, `.melarecipes`, `.melarecipe` (each with the
  `.*\\..*\\.ext` variants `.crumb` already uses; uppercase is not needed: detection is by content). `VIEW` and
  `SEND`/`SEND_MULTIPLE` with `mimeType`: `application/zip`, `application/x-zip-compressed`, `application/json`,
  `application/gzip`, `application/x-gzip`, `text/html`, `application/octet-stream` (in addition to the existing images/PDF;
  images/PDF still go to the editor draft). The real file name is obtained with
  `OpenableColumns.DISPLAY_NAME`; if a `SEND` of `application/octet-stream`/zip/json is not recognized, the same notice as
  in step 2 is shown. Internal picker: `OpenDocument` with `*/*`.
- **Web**: `<input type="file">` without `accept` (or with `.zip,.crumb,.paprikarecipes,.paprikarecipe,.melarecipes,.melarecipe,.json,.html`
  plus `*/*`) and drag and drop onto the Settings page; processed in a Worker with `@panko/core/importers`, with no
  network. Optional: `file_handlers` in the PWA manifest with those extensions.

Per-format help texts (i18n, ES/EN): only which file is expected ("Paprika export (.paprikarecipes)",
"Mela export (.melarecipes)", "Recipe Keeper backup (.zip)", "Mealie export or backup (.zip)",
"schema.org/JSON-LD file (.json)").

## 11. Where each importer lives

- **iOS and Android**: every format **native**, with no new dependencies (do not add libraries without confirmation):
  iOS with its own zip reader in `PankoKit/ZipReader` (add gzip/inflate with the system zlib or its own inflate) and its
  tolerant HTML reader; Android with `java.util.zip` (`ZipInputStream`/`GZIPInputStream`) and its own HTML/microdata
  reader. No account and no network. Tests: the §3 vectors in `SharedVectorTests` (Swift) and in the JVM tests (Kotlin).
- **Web and server**: `@panko/core/importers` (TS, pure, no DOM): `detectFormat(fileName, bytes)` and
  `importArchive(fileName, bytes) → AsyncIterable<{ entry, recipe, error }>`. They run:
  - on the **web**, locally in a worker (no account, no network);
  - on the **server**, as a `POST /v1/spaces/{id}/archive-imports` job (ARCHITECTURE §6.8.1; `format` becomes
    any of §3); it requires no AI permission and uses no quota.
- The `ArchiveFormat` type in `core/src/importers/types.ts` uses the `detectFormat` values (it was renamed to them:
  `recipekeeper`, `schemaorg`, + `mealie`).
