# Recipe PDF / print layout

One layout for the exported (iOS, Android) and printed (web) recipe, so a recipe looks the same on paper
whichever app made it.

| Platform | Implementation |
| --- | --- |
| iOS | `ios/Panko/Recipes/RecipePDF.swift` (`UIGraphicsPDFRenderer`), test `ios/PankoTests/RecipePDFTests.swift` |
| Android | `android/app/src/main/java/com/panko/data/RecipePdfExporter.kt` (`PdfDocument` + `StaticLayout`); debug builds render the sample with `adb shell am start -n com.panko.app/com.panko.MainActivity --ez pdfSample true` (written to the app's `cache/pdf`, nothing saved) |
| Web | `web/apps/web/src/parts/RecipePrint.tsx` (a print-only sheet rendered by the recipe page) + the `.recipe-sheet` rules in the `@media print` block of `web/apps/web/src/features.css`; the browser's print dialog makes the PDF |

All measures are in PostScript points (1/72 in). The web sheet uses the same values in `pt`.

## Page

- A4 portrait, 595.28 × 841.89 pt. Margins 48 pt on every side; content width 499.28 pt.
- Several recipes in one file (iOS multi-select): each one starts on a new page.
- Footer on every page, inside the bottom margin, vertically centred in it and right-aligned to the content edge:
  `Panko · <page>` (8 pt medium, secondary). On the web it is an `@page` margin box (browsers that don't support
  margin boxes simply omit it).

## Colours

| Token | Value | Use |
| --- | --- | --- |
| ink | `#1C1C1E` | title, body text, values |
| body | `#3A3A3C` | summary, notes |
| secondary | `#6E6E73` | labels, footer |
| hairline | `#E5E5EA` | nutrition row rules |
| accent ink | the app's accent-ink colour in light appearance (iOS `AccentContrast.deepInk`, Android `accentInk`, web `--color-accent-ink`) | section headings, highlighted quantities, bullets, source |
| accent | the app accent (light appearance) | step number discs (number in the accent's on-accent colour), heading rule at 35 % opacity |

No other fills: the page prints well in black and white and wastes no ink. The page background is white; the web
sheet drops dark mode while printing so the accent tokens take their light values.

## Typography

The platform's system sans: SF Pro on iOS, Roboto on Android, and on the web the `system-ui` stack
(`-apple-system, BlinkMacSystemFont, system-ui, Roboto, "Segoe UI", sans-serif`), so a Mac prints in SF Pro.
Text with fractional sizes is drawn with linear (subpixel) metrics on Android, or its spacing comes out cramped.

| Role | Size / line height | Weight | Colour |
| --- | --- | --- | --- |
| Title | 22 / 25.3 | bold | ink |
| Source | 10 / 13 | semibold | accent ink (linked to the source URL) |
| Summary | 10.5 / 14.7 | regular | body |
| Meta label | 7.5, uppercase, tracking 0.6 | semibold | secondary |
| Meta value | 12 / 15 | bold | ink |
| Section heading | 10, uppercase, tracking 0.8 | bold | accent ink |
| Group header (ingredient / step section) | 11 / 15 | semibold | ink |
| Ingredient, step, notes | 11 / 15.5 | regular | ink (notes: body) |
| Nutrition | 10.5 / 14 | label regular secondary, value semibold ink | |

## Content, top to bottom

1. **Header.** With a photo: the photo on the left, 190 × 142.5 pt (4:3, centre-cropped, 10 pt corners), and a text
   column 20 pt to its right; without one the text column takes the full width. The text column holds, in order:
   - the title;
   - 4 pt, the source: the source name, or the URL's host without `www.`;
   - 8 pt, the summary (if any);
   - 12 pt, the meta row: up to four cells side by side, 20 pt apart, each a label over its value: Servings
     (scaled), Prep time, Cook time, Total time. A cell is left out when its value is empty; Total only appears when
     it adds something (both prep and cook are set, or an explicit total differs from them).
   The header ends 22 pt below the taller of the photo and the text column.
2. **Ingredients** (heading `Ingredients`). Each line: a 4 pt accent-ink dot centred on the first line, text
   indented 14 pt, 5 pt after the line. The quantity and its unit are in accent ink (and semibold when the
   "bold quantity" setting is on), as on the recipe page; lines are scaled and converted as shown on screen, without
   the metric-equivalent hint. Group headers get 6 pt above (none right after the heading) and 4 pt below.
3. **Steps** (heading `Steps`). Each step: an 18 pt accent disc with its number (9 pt bold, on-accent colour)
   centred on the first line, text indented 28 pt, 9 pt after the step. Numbering runs across groups. Plain text:
   no ingredient / timer highlights.
4. **Notes** (heading `Notes`): the text as written, line breaks kept, body colour.
5. **Nutrition** (heading `Nutrition`), if present: one row per `Label: value` line, label on the left, value
   right-aligned, column 260 pt wide, 4 pt padding above and below, a hairline between rows.

Section heading: 16 pt above, the text, 4 pt, a 0.75 pt rule across the content width (accent at 35 %), 10 pt.

Not printed: rating, favourite, tags, folders, dates, additional photos, cook history, video links.

## Page breaks

- An ingredient line, a step, a nutrition row and the header are never split across pages.
- A section heading or a group header is never left at the bottom of a page: it moves to the next page with the
  first line that follows it.
- Only a block taller than a whole page (very long notes or step) is split, line by line.

## Strings

Localised with each platform's catalogue (Spanish and English): Servings / Raciones, Prep time / Preparación,
Cook time / Cocción, Total time / Total, Ingredients / Ingredientes, Steps / Pasos, Notes / Notas,
Nutrition / Información nutricional. The PDF uses the app's current language.

## Sample and checks

The same sample recipe (a Spanish omelette with two ingredient groups, two step groups, notes, nutrition, a source
URL and a photo) is rendered on each platform to compare page 1 side by side: `RecipePDFTests` on iOS (set
`TEST_RUNNER_RECIPE_PDF_OUT=<folder>` to keep `ios.pdf` / `ios.png`), the `pdfSample` debug extra on Android, and
the recipe page printed to PDF by headless Chrome on the web.
