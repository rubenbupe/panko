# Panko — domain logic, local data model and UI (all clients)

> Source of truth for the **domain logic** (parser, scaling, conversion, shopping, text import, feeds, timers…) that
> every client implements and the shared fixtures pin, the **native apps' local data model** and the **UI structure**.
> The rest of the system (accounts, spaces, sync, server API, server import, MCP) is [`ARCHITECTURE.md`](ARCHITECTURE.md);
> the `.panko` file is [`PANKO-FORMAT.md`](PANKO-FORMAT.md). Index: [`README.md`](README.md).

Private recipe app. Native apps with the same features and UI structure, plus a web client (ARCHITECTURE §11.3):

- **iOS**: Swift 6 + SwiftUI + SwiftData (`ios/`). Domain logic in the `ios/PankoKit` package.
- **Android**: Kotlin + Jetpack Compose + Material 3 + Room (`android/`). Domain logic in `com.panko.core`.
- **Web and server**: the same logic in TypeScript, `@panko/core` (ARCHITECTURE §11.2).

The pure logic (ingredient parser, scaling, JSON-LD import, shopping categories, timer detection) is
implemented on every platform and validated against the same fixtures in `shared/fixtures/` and vectors in
`shared/vectors/`.

**Offline-first with its own sync backend** (no iCloud/Firebase): each app stores everything locally
(SwiftData / Room / IndexedDB) and works without a network or an account; when signed in it syncs with `server/`
(self-hosted, Docker). See ARCHITECTURE §5.

## Data model

The native apps' local model (SwiftData / Room). **Flat** records (no DB relations; references are UUIDs) so that sync
stays trivial. On the wire (sync, `.panko`) each record is converted to its schema (`shared/schema/records/`,
ARCHITECTURE §4.2) and back (below), and each entity also carries the sync columns of ARCHITECTURE §4.4. Every record
also carries these local fields:

```
  updatedAt: Date        // bumped on every local change (client clock, ms)
  deleted: Bool          // soft delete (tombstone). The UI never shows deleted=true. iOS names it `trashed` (Core Data trap, ARCHITECTURE §4.3 #4)
  dirty: Bool            // local only: change pending upload (never sent)
```

```
Recipe
  id: UUID (string)
  title: String
  summary: String              // short description
  sourceUrl: String?           // source URL
  sourceName: String?          // domain or author ("bbcgoodfood.com")
  image: bytes?                // local JPEG; iOS externalStorage, Android file at filesDir/images/<id>.jpg
  imageHash: String?           // sha256 hex of the JPEG; the image travels separately as a blob
  servings: Int                // 0 = unknown
  prepMinutes: Int             // 0 = unknown
  cookMinutes: Int
  ingredientsText: String      // one line per ingredient
  stepsText: String            // one step per line (blank lines ignored)
  notes: String
  nutrition: String            // free text, one line per fact ("Calorías: 320 kcal")
  rating: Int (0–5)
  isFavorite: Bool
  createdAt, updatedAt: Date
  extraImageHashes: [String]   // additional photos (sha256); the main one stays in image/imageHash
  lastViewedAt: Date?          // LOCAL ONLY (not synced, does not touch updatedAt) → "Recently viewed"

  collectionIds: [UUID]        // collection membership (list on the recipe, no join table)
  tagIds: [UUID]               // tags

Collection (folder)
  id, name, createdAt

Tag (colored label)
  id, name, color, createdAt   // color = palette key: red|orange|yellow|green|teal|blue|indigo|purple|pink|gray

MealPlanEntry
  id
  day: "yyyy-MM-dd"
  kind: recipe | note          // note = free text
  meal: breakfast | lunch | dinner | dessert | snack | null   // optional section of the day (null = no section)
  recipeId: UUID?              // only kind=recipe
  title: String                // copy of the recipe title or the note text
  servings: Int
  sortIndex: Int               // order within the day (and section)

Feed (Discover)
  id, url, title, createdAt    // RSS/Atom source. Without an account posts are NOT synced: they are downloaded and cached
                               // locally; hidden posts are a local list of hidden ids (not synced). Signed in: ARCHITECTURE §10.

ShoppingItem
  id
  name: String                 // "harina"
  quantity: Double?            // 200
  unit: String?                // "g" (canonical)
  category: String             // aisle id (see below)
  isChecked: Bool
  recipes: [{id, title}]       // the recipes it is for (id null = not saved); ARCHITECTURE §4.2
  recipeTitle: String?         // legacy: the first of `recipes` (older clients read only this)
  createdAt
```

### Mapping to the record schemas

What the apps' record codec does (local → record; the reverse drops what the local model cannot hold, which the apps
keep alongside so nothing is lost):

- `recipe`: `title`, `summary`, `notes`, `rating`, `isFavorite`, `collectionIds`, `tagIds`, `createdAt` unchanged;
  `sourceUrl`/`sourceName` → `source` (`kind: "video"` and `platform` if `normalizeUrl` detects a platform; `web` if there
  is a URL; `manual` if there is only a name; `null` if there is nothing); `imageHash` + `extraImageHashes` →
  `images[{hash}]`; `servings` → `yield {servings, text: null}` (0 → `null`); `prepMinutes`/`cookMinutes` →
  `formatMinutes` (0 → `null`); `totalTime: null`; `ingredientsText`/`stepsText` → `toSections`; `nutrition` → object by
  label (`Calorías`→`calories`, `Grasas`→`fatContent`, `Grasas saturadas`→`saturatedFatContent`,
  `Hidratos`→`carbohydrateContent`, `Azúcares`→`sugarContent`, `Fibra`→`fiberContent`, `Proteínas`→`proteinContent`,
  `Sal`→`sodiumContent`; unrecognized lines joined with `\n` into `other`; empty text → `null`); `language`, `author`,
  `video` = `null`; `categories`, `cuisines` = `[]`.
- `mealPlanEntry`: `meal` `""` → `null`. `shoppingItem`: `recipes` as stored, `recipeId`/`recipeTitle` = its first entry (rows from
  before `recipes` keep the stored values). `collection`: `sortIndex = 0`. `feed`:
  unchanged (server fields are not touched). Ids are lowercased.

### Ingredient and step text convention

- One line = one ingredient / one step.
- A line that ends in `:` or starts with `#` is a **section header**
  (`Para la salsa:` / `# Masa`). It is shown as a subtitle, is not numbered and does not go to the shopping list.

## Domain logic (identical on every platform)

### Ingredient parser — `parseIngredient(line) -> ParsedIngredient`

```
ParsedIngredient { quantity: Double?, quantityMax: Double?, unit: String?, name: String, isSection: Bool, original: String }
```

- Leading quantity: integers, decimals with `.` or `,`, fractions `1/2`, mixed `1 1/2`,
  unicode `½ ⅓ ⅔ ¼ ¾ ⅛`, glued `1½`, ranges `1-2` / `1–2` / `1 a 2` / `1 to 2`.
  Words: `un`, `una`, `uno`, `a`, `an` = 1 (only when followed by more text).
- Unit (after the quantity, may be glued: `200g`). Normalized to canonical:
  - `g`: g, gr, grs, gramo(s), gram(s)
  - `kg`: kg, kilo(s), kilogramo(s)
  - `ml`: ml, mililitro(s), milliliter(s)
  - `l`: l, litro(s), liter(s), litre(s)
  - `cup`: taza(s), cup(s), c
  - `tbsp`: cucharada(s), cda, cdas, tbsp, tablespoon(s), tbs, T
  - `tsp`: cucharadita(s), cdta, cdtas, cdita, tsp, teaspoon(s), t
  - `oz`: oz, ounce(s), onza(s)
  - `lb`: lb, lbs, pound(s), libra(s)
  - `clove`: diente(s), clove(s)
  - `pinch`: pizca(s), pinch(es)
  - `can`: lata(s), can(s)
  - `slice`: rebanada(s), loncha(s), slice(s)
  - `bunch`: manojo(s), bunch(es)
  - `piece`: pieza(s), piece(s)
  - Case-insensitive match **except** `T` (tbsp) and `t` (tsp).
  - Optionally followed by `.` and/or `de`/`of` (`2 cdas. de aceite` → name `aceite`).
- `name`: the rest, with extra whitespace and a leading comma removed.
- No quantity: quantity = nil, unit = nil, name = whole line.

### Scaling and formatting — `formatQuantity(q, unit)` / `scaled(line, factor)`

- `factor = chosenServings / originalServings` (if servings = 0, factor 1).
- Format: for `g`, `ml`: round to an integer (≥10) or to 1 decimal. `kg`, `l`: up to 2 decimals.
  Other units or no unit: "nice" fractions if the value is within ±0.05 of x + {0, 1/4, 1/3, 1/2, 2/3, 3/4}
  (`1½`, `¾`, `2⅓`); otherwise up to 2 decimals without trailing zeros. Decimal separator `,` (es-ES).
- Scaled line = `"<formatted quantity>[–<max>] <original unit as the user wrote it> <rest>"`.
  That is, only the number is replaced; the rest of the text is kept as is.

### Import from URL — `RecipeImporter`

The on-device importer (always available, also without an account; ARCHITECTURE §8.9). It fills the local model above;
the mapping to Panko Recipe JSON (`fromSchemaOrg`, with microdata too) is ARCHITECTURE §9.1, and the server-side
import is ARCHITECTURE §8.

1. Download the HTML (generic mobile browser User-Agent).
2. Extract every `<script type="application/ld+json">`.
3. Look for an object with `@type` = `Recipe` (or an array containing `Recipe`), walking arrays and `@graph`.
4. Map:
   - `name` → title; `description` → summary (HTML-decoded).
   - `image`: string | [string] | {url} | [{url}] → first URL; it is downloaded.
   - `recipeYield`: number | "4" | "4 raciones" | ["4", "4 servings"] → first integer.
   - `prepTime`, `cookTime`, `totalTime`: ISO 8601 (`PT1H30M`, `PT45M`, `P0DT1H`) → minutes.
     If there is only totalTime, it goes to cookMinutes.
   - `recipeIngredient` (or `ingredients`) → ingredientsText.
   - `recipeInstructions`: string | [string] | [HowToStep{text}] | [HowToSection{name, itemListElement[...]}]
     → stepsText; sections become `Name:` headers.
   - `sourceUrl` = URL; `sourceName` = host without `www.`.
   - `nutrition` (NutritionInformation) → `nutrition`, one line per present field in this order and with these labels:
     `Calorías` (calories), `Grasas` (fatContent), `Grasas saturadas` (saturatedFatContent), `Hidratos` (carbohydrateContent),
     `Azúcares` (sugarContent), `Fibra` (fiberContent), `Proteínas` (proteinContent), `Sal` (sodiumContent) → `"Calorías: 320 kcal"`.
   - `image`: besides the main one, up to 4 more URLs are stored as additional photos (optional).
   - HTML entities (`&amp; &quot; &#39; &nbsp; &#x27;` ...) decoded and tags stripped.
5. No JSON-LD Recipe → error "No se encontró ninguna receta en esta página" (localized "no recipe found on this page").

### Shopping categories — `categorize(name) -> categoryId`

Aisles (display order): `produce` Fruit & vegetables, `meat` Meat & fish,
`dairy` Dairy & eggs, `bakery` Bakery, `pantry` Pantry, `spices` Spices,
`frozen` Frozen, `drinks` Drinks, `other` Other. Keyword match
(ES+EN), lowercase and accent-insensitive; see `shared/fixtures/categories.json`.

When adding a recipe to the shopping list: each ingredient is parsed (scaled to the chosen servings),
sections are ignored, and if an unchecked item with the same (normalized) `name` and the same `unit`
already exists, the quantities are added up and the recipe is appended to that item's `recipes` unless it is already
there (same id, else same folded title); ARCHITECTURE §4.2 and `shared/vectors/shopping-recipes.json`.

### Unit conversion — `convert(line, system) -> String` (fixture `conversion.json`)

`system` ∈ `original | metric | imperial`. `original` returns the line unchanged. If the line has no quantity,
is a section, or its unit is not convertible or already in the target system, it is returned unchanged.
- **metric**: `oz`→g (×28.3495), `lb`→g (×453.592), `cup`→ml (×240). If the result in g/ml ≥ 1000 → kg/l (÷1000).
- **imperial**: `g`→oz (÷28.3495; if ≥ 16 oz → lb ÷16), `kg`→lb (×2.20462), `ml`→cup (÷236.588, US cup; if < 60 ml → tbsp ÷15),
  `l`→cup (×4.22675).
- `tbsp`, `tsp` and the remaining units are not converted ("spoon volumes are kept").
- Rebuilt output: `"<quantity>[–<max>] <displayUnit> <name>"` using `formatQuantity` with the target unit.
  The range uses the same target unit (decided by the minimum). `displayUnit` = Spanish unit name
  (taza/tazas, cda/cdas, cdta/cdtas…; plural if quantity > 1; g, kg, ml, l, oz, lb unchanged).
- Applied after scaling.

### Temperatures — `detectTemperatures(text) -> [{value, unit: C|F, match}]` (fixture `temperatures.json`)

`<number> [space] (º|°) [space] (C|F)`, `<number> [space] (C|F)` as a whole word, and `<number> grados` (= C).
Used to highlight temperatures in steps (along with durations and ingredients).

### Import from text — `TextRecipeParser.parse(text)` (fixture `text-import.json`)

- Trimmed lines. Title = first non-empty line.
- Headers (accent- and case-insensitive, optional trailing `:`):
  ingredients = `ingredientes|ingredients`; steps = `preparacion|elaboracion|instrucciones|pasos|modo de preparacion|method|instructions|directions|steps`;
  notes = `notas|notes`.
- Between the title and the first header: a line with `<n> (raciones|personas|porciones|servings)` or
  `(serves|para) <n>` gives `servings`; the other non-empty lines form `summary` (joined with a space).
- Ingredients: leading bullets are stripped (`-`, `•`, `*`, `·`). Steps: numbering is stripped as well
  (`1.`, `2)`, `Paso 3:`, `Step 3:`). Empty lines are ignored. Lines ending in `:` are kept (sections).
- With no header at all, every line after the title (and its summary/servings block) goes to `stepsText`;
  without headers there is no summary: everything that is not servings goes to steps.
- On iOS it is also used for "Scan" (OCR with Vision → text → this parser).

### RSS/Atom feeds — `FeedParser.parse(xml) -> {title, siteUrl, items}` (fixtures `feed-*.xml`, `feeds.expected.json`)

- RSS 2.0: `channel/title`, `channel/link`; per `item`: `id` = `guid` or `link`; `title` without HTML (CDATA allowed);
  `imageUrl` = `media:content@url` (medium image or no medium) → `media:thumbnail@url` → `enclosure@url` with type `image/*`
  → first `<img src>` in `content:encoded` or `description`; `publishedAt` = `pubDate` (RFC 822) in ms or null.
- Atom: `feed/title`, `link[rel=alternate or no rel]@href`; per `entry`: `id`, `title`, alternate `link`,
  `publishedAt` = `published` or `updated` (ISO 8601), image = `media:thumbnail` → `media:content` → `<img>` in `content`/`summary`.
- Discover shows every post from every feed sorted by date (desc), excluding hidden ones.

### Shopping text to copy

One line per unchecked item: `"<formatted quantity> <displayUnit> <name>"` (or just `name`), grouped by aisle
with the aisle title as header.

### Timers in steps — `detectTimers(step) -> [Int seconds]`

Detects `10 minutos`, `10 min`, `1 hora`, `1 h`, `2 horas`, `30 segundos`, `1-2 horas` (uses the maximum),
`10 minutes`, `1 hour`, `1 hr`.

## UI (same structure on every client)

> The current version of the structure is:

- **Phone**: 5 tabs in this order: **Plan** (initial tab), **Recipes**, **Shopping**, **Discover**, **Settings**.
- **Tablet** (iPad / Android ≥ 600 dp): sidebar (iOS `NavigationSplitView` / Android `NavigationRail`
  or panel) with Library (Plan, Recipes, Shopping, Discover) + Folders, and Settings.
- **iOS 26+**: Liquid Glass (TabView with `Tab`, `.glassEffect`, `.buttonStyle(.glass)`/`.glassProminent`, translucent
  bars). On iOS 17–25 it falls back to the standard material (`#available`).
- Accent color selectable in Settings → App color (local per device). Default toasted amber
  `#E08A1E` (light) / `#F2A43A` (dark). Palette: Amber (default), Blue `#009BF4`, Green `#34C759`,
  Red `#FF3B30`, Pink `#FF2D55`, Purple `#AF52DE`, Indigo `#5856D6`, Teal `#30B0C7`, Brown `#A2845E`, Graphite `#8E8E93`.

The numbered sections below describe the first design; the current UI differs in places (overlapping cards,
Collections root, plan as a continuous list of days, etc.). The per-feature, per-client status is
[`FEATURES.md`](FEATURES.md).

1. **Recipes**
   - Large title "Recipes", search field.
   - Horizontal row of chips: "All", "Favorites", and each collection; last chip "+ Collection".
   - 2-column grid: card with a rounded 4:3 image (placeholder with an icon if missing)
     and the title (2 lines) below, plus the total time, small and grey.
   - `+` button at the top right → menu: "Import from web", "Create recipe".
   - Illustrated empty state: "You have no recipes yet".
2. **Recipe detail**
   - Full-width hero image; large title; source (link) in the accent color; summary.
   - Metadata row in boxes: Servings · Prep · Cook · Total.
   - "Ingredients" section with a servings stepper (– 4 +) that scales; section headers in the accent color.
   - "Steps" section with "Step 1", "Step 2" (accent, small, uppercase) and text.
   - "Notes" if present.
   - Floating/primary "Cook" button. Bar: favorite, menu (Edit, Add to plan,
     Add to shopping list, Collections, Share, Delete).
3. **Cook mode** (full screen, screen always on)
   - Horizontal paging by step, "Step 2 of 7", large text.
   - Recipe ingredients mentioned in that step (matched by name) listed below.
   - Timer buttons for each detected time (countdown + alert).
   - Button to see all ingredients (sheet).
4. **Editor**: image (gallery), title, summary, servings, prep/cook (min), source,
   ingredients textarea (one per line), steps textarea, notes.
5. **Import**: URL field (pastes from the clipboard), Import button, progress; opens the editor
   with the imported data to review and save.
6. **Plan**: current week (Mon–Sun) with ‹ › arrows; per day, a list of entries with their meal
   (Breakfast/Lunch/Dinner/Snack). `+` per day → pick a recipe or free text. Entry menu:
   open recipe, add to shopping list, delete. "Add week to shopping list" button.
7. **Shopping**: items grouped by aisle in the defined order; under each item, the recipes it is for as one
   comma-separated list of up to two lines (no "·" separators); tap toggles checked (strikethrough);
   field to add a manual item (parsed); menu: "Clear checked", "Empty list".
8. **Settings**: sync (URL + token, sync now, status), export/import a `.panko` file, version. The URL + token
   setting has since become Settings → Account (sign in with the server URL, ARCHITECTURE §11.4).

## Export format and sync

Not here: the `.panko` file is [`PANKO-FORMAT.md`](PANKO-FORMAT.md); sync is [ARCHITECTURE §5](ARCHITECTURE.md#5-sync).
