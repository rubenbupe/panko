# Feature parity register

This register lists every user-facing feature of Panko and its status on each client. It was built by reading the code (screens, menus, actions and manifests), not from `docs/PLAN.md`.

**Keep it current.** Whenever a feature is added, changed or removed on any platform, update its row in the same change. Panko aims for parity: every new feature ships to iOS, Android and web together (Mac follows iOS unless it can't).

Legend: ✅ done · 🟡 partial (Notes say what is missing) · ❌ missing · — not applicable

- **Mac** is the Mac Catalyst build of the iOS app. It shares the iOS code, so a Mac cell differs from iOS only where the code hides, compiles out or doesn't ship something.
- **Web** is local-first: IndexedDB plus a PWA. It works signed out except where Notes say an account is needed. It only talks to a server on its own origin.

_Snapshot: 2026-12-22 (web search page; shopping rows: tap edits, the checkbox checks; Android `full` / `foss` flavors; shopping items for several recipes), read from the working tree (uncommitted changes included)._

## Recipes / library

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| List / grid toggle | ✅ | ✅ | ✅ | ✅ | Mac: list / grid picker in the browser column's toolbar, remembered. |
| Sort | ✅ | ✅ | ✅ | ✅ | iOS/Mac/Android: name or date, ascending or descending. Web: recent, title or time. |
| Folders (create, rename, delete) | ✅ | ✅ | ✅ | ✅ | iOS/Mac: folder previews are composed off the main thread as a single image. The library indexes visible folders, tags and recipe membership between saves. On iPhone, the app prepares recipe counts and preview metadata in the background during launch and uses the live context if the result is late or data has changed. Offscreen sections load on demand. Mac: "+" on the sidebar's Folders header creates one; rename and delete from the sidebar context menu. |
| "Unsorted" (no folder) entry, toggleable | ✅ | ✅ | ✅ | ✅ | |
| Tags (create, colour, delete, filter) | ✅ | ✅ | ✅ | ✅ | Mac: tags are sidebar filters; their context menu renames, recolours and deletes them; the browser column has a multi-tag filter (recipes with all the chosen tags). |
| Multi-select / bulk actions | ✅ | ❌ | ✅ | ✅ | Web: organize, export `.panko`, add to plan, add to shopping, Print / PDF (one recipe per page), delete. iOS: folders & tags, add to plan (same day and section, each recipe with its own servings), add to shopping, PDF, `.panko`, delete. Android: folders & tags (half-checked for some; check adds to all, uncheck removes from all), add to plan (same day and meal, each recipe with its own servings), add to shopping (ingredient picker), PDF (one recipe per page), `.panko`, move/copy to another space, delete. Mac: ⌘/⇧-click in the list or «Select» (clicks toggle, in list or grid), with folders & tags, add to plan, add to shopping, PDF, `.panko`, delete. |
| Recent recipes | ✅ | ✅ | ✅ | ✅ | Android and iOS: recently cooked, falling back to recently viewed (iOS: a row on the Recipes page; Mac: a "Recent" sidebar item). Web: recently cooked on the library, plus recently opened in ⌘K. On iOS and Mac, recipe cards use progressive blur behind the caption. |
| Random recipe | ✅ | ✅ | ✅ | ✅ | iOS: «Random recipe» in the library's toolbar menu, from what the page shows (folder, tag or all, with the tag filter; disabled when empty). Mac: same button in the browser column's toolbar and Recipe menu → Random recipe (⇧⌘R). Siri intent on iOS/Mac. Android: «Random recipe» in the library's and a folder's overflow menu, from what the page shows (folder, tag filter or all; disabled when empty), plus the plan slot filler. Web: «Random recipe» in the library's «···» menu and in ⌘K, from the current folder or tag (or all; disabled or hidden when it's empty). |
| Create recipe manually | ✅ | ✅ | ✅ | ✅ | Mac: ⌘N. |
| Recipe editor (sections, photos, times, notes, nutrition, source) | ✅ | ✅ | ✅ | ✅ | Mac hides the camera button. Web edits ingredients and steps as text with section lines (no per-ingredient fields) and adds rating, yield and video URL. |
| Duplicate recipe | ✅ | ✅ | ✅ | ✅ | Mac: ⌘D. Web: recipe menu and card context menu. |
| Delete recipe | ✅ | ✅ | ✅ | ✅ | Web offers undo. |
| Revision history (diff, restore) | ✅ | ✅ | ✅ | ✅ | Synced recipes only, so it needs an account. |
| Recipe activity (planned / cooked / created / edited) | ✅ | ✅ | ✅ | ✅ | iOS/Mac: "Activity" sheet. Android: history sheet. Web: activity timeline on the page. |
| Organize sheet (folders & tags for one recipe) | ✅ | ✅ | ✅ | ✅ | Mac: ⇧⌘T. |
| Recipe context menu (long press / right click) | ✅ | ✅ | ✅ | ✅ | Web cards and rows: open, open in new tab, cook, edit, history, folders & tags, plan, shopping, share submenu (text, copy, link, Print / PDF), delete. |
| Unsaved-changes / discard prompt | ✅ | ✅ | ✅ | ✅ | |
| Draft autosave | ✅ | ✅ | ✅ | ✅ | iOS and Mac: the editor saves unsaved changes on the device (debounced, and when the app goes to the background; new photos are already on disk, kept by hash); reopening offers «Restore unsaved changes» / «Discard»; cleared on save or discard. Android: the editor saves unsaved changes on the device (`filesDir/editor-drafts`, debounced, and when the app goes to the background; new photos are stored with the draft), so they survive the app being killed; reopening offers «Restore unsaved changes» / «Discard»; cleared on save or discard. Web: the editor saves unsaved changes in the browser (localStorage, debounced; new photos are already in the local photo store, kept by hash); reopening offers «Restore unsaved changes» / «Discard»; cleared on save or discard. |
| Recipe rating | — | — | — | ✅ | Web only (stars in the editor). Not a parity target yet. |

## Import

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| From a link (URL) | ✅ | ✅ | ✅ | 🟡 | Web: server-side only, so it needs an account (the option is hidden otherwise). Mac: ⇧⌘N. All clients fall back to AI when the account has it. |
| From pasted text | ✅ | ✅ | ✅ | ✅ | Local parser everywhere, plus an optional "sort with AI". |
| From photo / scan (OCR) | ✅ | 🟡 | ✅ | ✅ | iOS: camera document scanner and photo picker, with on-device text recognition. Mac: photos only, no camera scan. Android: "From photo or PDF…" in the add menu (camera or gallery) plus images shared into Panko; on-device OCR (ML Kit through Play services: the model is downloaded at install, then works offline with no account) feeds the local text parser and opens the draft in the editor (no separate text-review step, unlike iOS); when the text has no ingredients or steps and the account has AI for images, the server AI result is used instead; nothing read → the photo is attached to a draft. Android `foss` flavor (F-Droid, no ML Kit): no on-device OCR; the photos go to the server AI (account with AI for images, online), otherwise they are attached to a draft with a notice that this version reads photos through the Panko server. Web: with AI for images (and online) the photos go to the server AI; without an account, without AI or offline, on-device OCR with tesseract.js (self-hosted under `tesseract/<version>/`, loaded only when a photo import runs: a lazy chunk, its worker and WASM core, and the language data for the app's language + English, cached by the service worker so later reads work offline) → the same cleanup as Android (`data/ocrText.ts`) → the local text parser → the editor; just a loader while it reads; JPEG, PNG and WebP only (no HEIC), up to 6 photos; no text-review step. |
| From PDF | ✅ | ✅ | ✅ | 🟡 | iOS/Mac: shown only when the account has AI for files. Android: "From photo or PDF…" › Choose a PDF in the add menu, plus share / "Open with"; local first: the PDF text layer on Android 15+, otherwise (scanned PDFs, or any PDF before Android 15) on-device OCR of the first 6 rendered pages; the server AI is the fallback when that finds no recipe and the account has AI for files. Android `foss` flavor: the text layer still works on the device; scanned PDFs (or any PDF before Android 15) need the server AI. Web: AI only (account needed); no local path yet, since the browser would need a PDF renderer (pdf.js) to OCR pages. |
| From video (YouTube, TikTok, Instagram) | ✅ | 🟡 | ✅ | 🟡 | iOS captures captions, transcript and frames in a web view, then runs AI extraction. Mac runs the same code, but this is unverified. The server never downloads videos. Android: TikTok/Instagram are captured on the phone like iOS (hidden WebView reads the page data, the MP4 is downloaded with its cookies, the audio track is copied without re-encoding and 6 frames are taken; only text, audio and frames are uploaded, temp files deleted); without AI the caption goes through the text parser. Android YouTube links go to the server, which hands the link to Gemini (Google reads the video). iOS and Android show only a loader while a video imports (no step-by-step text). Android capture untested against real TikTok/Instagram pages. Web: YouTube only, via Gemini; TikTok/Instagram links show a message that video import from those sites is in the mobile apps. The Gemini path needs `GEMINI_API_KEY` on the server (otherwise `video_import_unavailable`) and the account's AI-for-video access and quota; no frames from the client, so the thumbnail is the cover. Not tried against real YouTube yet. |
| Instagram sign-in for video import | ✅ | 🟡 | 🟡 | — | Mac: not hidden, unverified. Android: one-time in-app sign-in offered from the link dialog after an Instagram error; no Settings row to sign out yet. Web: not applicable (no TikTok/Instagram video import on web). |
| AI extraction with quota display | ✅ | ✅ | ✅ | ✅ | Server-side. Android shows the quota only when 5 or fewer remain. Web also shows today's AI use on the Account profile. |
| Import from other apps' archives | ✅ | ✅ | ✅ | ✅ | Schema.org, Crouton, Mealie, Mela, Paprika and Recipe Keeper, using the shared importers. Web parses archives in the browser (Web Worker) with no account. |
| Import a `.panko` file | ✅ | ✅ | ✅ | ✅ | Archives (backups, selections and single-recipe exports) add their records to the library. A plain `panko.recipe` document (import only, no photos) opens in the editor (web, Android). |
| Review in the editor before saving | ✅ | ✅ | ✅ | ✅ | |
| Offer to follow the site's feed after import | ✅ | ✅ | ✅ | ✅ | Has a setting on every client. |
| Clipboard link detection | ✅ | ✅ | ✅ | ✅ | Has a setting. |
| Share sheet / share target | ✅ | ✅ | ✅ | ✅ | iOS: share extension. Links open the link import. Builds with the App Group (paid Apple team, `PANKO_PAID_TEAM = YES`, ios/README.md) also take up to 10 photos, a PDF, a `.panko` file or plain text: the extension copies them into the App Group's share inbox and opens `panko://import?file=<token>`, which runs the app's photo scan, PDF, text or `.panko` import. Free-team builds take links only (no shared container). Mac: the same extension, built for Catalyst (sandboxed), opens Panko through the extension context; unverified on a signed Mac build. Android: text, images, PDF and archives. Web: manifest `share_target` (POST, installed PWA in browsers that support it): links and text open the URL or text import; the service worker passes files on to the photo or PDF import (AI), a `.panko` file to the backup import, anything else to «Import from another app». |
| Deep links | ✅ | ✅ | ✅ | 🟡 | Native apps: `panko://` (plan, shopping, recipe, cook, import?url, import?file (iOS share extension), invite, discover, settings…) plus `https://…/i/<token>` invites. iOS/Mac: Universal Links when built with `PANKO_ASSOCIATED_DOMAIN` (paid team) and the server's `APPLE_APP_ID`; otherwise the `/i/<token>` page opens the app with `panko://`. Web: hash routes (old Spanish routes redirect), `?space=`, invites and email links, `#/import?url=…` / `?text=…` (also what the share target opens) and `#/search`. |

## Recipe detail

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Photo gallery and full-screen viewer | ✅ | ✅ | ✅ | ✅ | |
| Scale servings | ✅ | ✅ | ✅ | ✅ | |
| Scale to one ingredient | ✅ | ✅ | ✅ | ✅ | |
| Unit conversion (original / metric / imperial) | ✅ | ✅ | 🟡 | 🟡 | Per-ingredient units exist only on iOS/Mac (in cook mode). |
| Copy ingredients | ✅ | ✅ | ✅ | ✅ | |
| Add to shopping list, choosing ingredients | ✅ | ✅ | ✅ | ✅ | Web: the recipe menu and card context menu open the ingredient picker (scaled), as the plan does. Mac: ⇧⌘L. |
| Add to plan | ✅ | ✅ | ✅ | ✅ | Mac: ⇧⌘P. |
| Share (text / Markdown / link) | ✅ | ✅ | ✅ | ✅ | Web: text and Markdown through the share sheet (or the clipboard where there is none), copy as text, and the source link. |
| Export PDF / print (shared layout, `docs/RECIPE-PDF.md`) | ✅ | ✅ | ✅ | ✅ | iOS/Mac and Android write a PDF file; web renders a print-only sheet with the same layout and the browser's print dialog saves the PDF. Web offers "Print / PDF" in the recipe menu and in card context menus (which open the page and print it). |
| Export a single recipe as `.panko` | ✅ | ✅ | ✅ | ✅ | Same on every platform: a one-recipe `.panko` archive (the backup's shape: manifest, `panko.export` document with the recipe and its folders, tags and cook logs, and its photos as `photos/<sha256>.<ext>`), named `<title>.panko`; it imports with the normal archive rules. iOS/Mac: Share › "Export .panko file" in the recipe page and card context menu. Android: Share › "Export .panko" in the recipe page and card context menu, saved with the system file picker. Web: Share › `.panko` file in the recipe menu and card context menu. The plain `panko.recipe` document is import-only (no photos). |
| Open source website / video | ✅ | ✅ | ✅ | ✅ | Android opens it in the in-app browser. |
| Step highlighting (ingredients, temperatures, times) | ✅ | ✅ | ✅ | ✅ | Has a setting. Web shows the ingredient's full line (quantity) in a tooltip on a highlighted ingredient. |
| Timers from steps and manual timer | ✅ | ✅ | ✅ | ✅ | |
| Notes and nutrition | ✅ | ✅ | ✅ | ✅ | |
| Table view (ingredients × steps) | ✅ | ✅ | ✅ | ✅ | |
| Cooking history (cook log) on the recipe | ✅ | ✅ | ✅ | ✅ | "Last note" callout plus a history list (count, last cooked, servings, note); each entry's note can be edited or the entry deleted. Syncs, and is included in `.panko` backups on every client. |
| Text size A+/A- on the detail page | ✅ | ✅ | ✅ | ✅ | iOS and Mac: «Screen» in the recipe's options menu: A−/A+ (same 70–180 % steps as cook mode) and reset, remembered. Android: A−/A+ and reset in the recipe's options menu, remembered. Web: A−/A+ in the ingredients' options menu (the same three sizes as cook mode), remembered. |
| Keep screen awake on the detail page | ✅ | ✅ | ✅ | ✅ | iOS and Mac: «Keep screen on» in the recipe's options menu → Screen, remembered, released on leaving the page. Android: «Keep screen on» in the recipe's options menu, remembered, released on leaving the page. Web: «Keep screen on» in the ingredients' options menu (Screen Wake Lock, where supported), released on leaving the page. |

## Cook mode

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Step-by-step pager | ✅ | ✅ | ✅ | ✅ | Web: arrow keys. Mac: ⌘↩ opens cook mode. |
| Ingredients for this step / all | ✅ | ✅ | ✅ | ✅ | |
| Check off ingredients ("uncheck all") | ✅ | ✅ | ✅ | ✅ | Web: checkboxes in cook mode's ingredient panel, kept with the cook session, plus Uncheck all. |
| Scale inside cook mode | ✅ | ✅ | ✅ | ✅ | |
| Several timers, running in the background | ✅ | 🟡 | ✅ | 🟡 | iOS: AlarmKit (iOS 26+), or a Live Activity plus a notification. Mac: no Live Activity or AlarmKit; in-app timers, a time-sensitive local notification with sound when one ends, and the Dock icon's badge counts the running timers. Android: exact alarms with an ongoing notification (Live Update). Web: a dock that survives navigation and notifies when the tab is hidden, but timers only run while the tab is open. |
| Cooking status outside the app | ✅ | — | ✅ | — | iOS: Live Activity (Lock Screen / Dynamic Island) with previous/next. Android: ongoing notification with previous/next/finish. |
| Hands-free control | ✅ | — | ✅ | ✅ | Same gestures everywhere through the front camera, analysed on the device: face control (wink right = next, wink left = previous, mouth wide open = ingredients) and hand control (👉 next, 👈 previous, 👍 ingredients, ✋ held = pause/resume the nearest timer); held-pose and cooldown debounce as iOS. iOS uses Vision/ARKit and configures audio mixing when the hands-free camera starts. Mac: hidden in Settings and cook mode (the Catalyst build has no camera entitlement). Android: MediaPipe hand/face landmarkers on CameraX (~640×480, ~15 fps, only while cook mode is in the foreground; Android 9+); the models aren't in the APK: the one needed is downloaded the first time Face or Hand is chosen (Settings or cook mode), from the user's Panko server (`mediapipe/<version>/`, the web build's copy) or else Google's storage, SHA-256 checked and kept in the app's files (just a loader; offline → an error with Retry or Turn off); a dot in the top bar (green sees you, amber not) that bounces with haptics on each gesture, explanation before the camera permission, help from More → Hands-free. Web: the same with @mediapipe/tasks-vision, self-hosted and loaded only when turned on; the camera stops when cook mode closes or the tab is hidden; a status dot and ring on the cook mode's hands-free button, which also switches the mode and shows a short gesture list. Each eye's rest level is the median of the last calm 2.5 s (webcam readings are noisy). MediaPipe's blendshape eye sides follow the face (`BLENDSHAPES_ARE_IMAGE_SIDED = false`, checked on a Pixel 8 and a Mac webcam). Android and web have no live gesture meter as in iOS's help. Android `foss` flavor (F-Droid): hidden in Settings and cook mode, and no camera permission, because MediaPipe ships prebuilt native code; a version built on OpenCV (free, buildable from source) could come later. |
| Cook several recipes at once | ✅ | ✅ | ✅ | ✅ | |
| Keep screen on, dark background, text size | ✅ | ✅ | ✅ | ✅ | Web: text size is a setting, not an in-mode A+/A- control. |
| Finish cooking with a note (cook log) | ✅ | ✅ | ✅ | ✅ | A finish sheet asks for a note and the servings cooked (one block per recipe when cooking several), with Skip. |
| Resume an unfinished session | ✅ | ✅ | ✅ | ✅ | iOS/Mac: closing cook mode without finishing keeps the session for 6 hours; the recipe's Cook button becomes "Keep cooking" (any entry point to that recipe resumes it) and a "Keep cooking" card shows on the Recipes page (iPhone/iPad). Web: "Keep cooking" on the recipe and a resume card on the library (6-hour window). |

## Meal plan

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Week view | ✅ | ✅ | ✅ | ✅ | |
| Month calendar | ✅ | ✅ | ✅ | ✅ | |
| Add recipe to a day / meal | ✅ | ✅ | ✅ | ✅ | |
| Note entries | ✅ | ✅ | ✅ | ✅ | |
| Random recipe for a slot | ✅ | ✅ | ✅ | ✅ | |
| Move entry to another day | ✅ | ✅ | ✅ | ✅ | iOS and web support drag and drop; web also moves up/down within a day. |
| Replace an entry's recipe | ✅ | ✅ | ✅ | ✅ | Web: Change recipe in the entry's context menu (keeps day and meal; Undo). |
| Meal sections | ✅ | ✅ | ✅ | ✅ | Android: rename, add, delete and reorder in Settings › General › Meal sections, shared by the space as `mealSection` records (stored once per space, since built-ins have the same id in every space) (deleted section's entries show under "No section"). Web: same in Settings › Plan › Meals (rename inline, add, delete with confirmation, reorder by drag or move buttons); plan grid and add-to-plan dialog use the space's sections; included in `.panko` backups. iOS and Mac: same in Settings › General › Meal sections (tap to rename, add, delete with confirmation, drag to reorder); plan, add-to-plan and generate sheets, widgets, recipe history and Siri answers use the space's sections; included in `.panko` backups. Siri/Shortcuts' «Add to plan» and «Generate plan» offer the space's sections (custom ones too; built-ins by key, so a renamed one works). |
| Generate week (empty days only, skip past days) | ✅ | ✅ | ✅ | ✅ | Every client can limit it to a folder or tag. Web uses the shared `generateWeek` in `core/src/domain/plan.ts` (dinners, Undo). |
| Clear week / clear day | ✅ | ✅ | ✅ | ✅ | Web: Clear week (week menu, with confirmation) and Clear day (day dialog), both with Undo. |
| Plan → shopping list (entry / day / week, pick ingredients) | ✅ | ✅ | ✅ | ✅ | Web: entry, day and week actions open the ingredient picker. |
| Cook from the plan (entry / day / week) | ✅ | ✅ | ✅ | ✅ | Web: Cook on an entry, Start cooking in the day dialog and Cook the week in the week menu; several recipes open as one cook session, scaled to the planned servings. |
| Go to today | ✅ | ✅ | ✅ | ✅ | |

## Shopping list

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Add items manually | ✅ | ✅ | ✅ | ✅ | |
| Add from recipe / plan | ✅ | ✅ | ✅ | ✅ | |
| Group by aisle (automatic categoriser), change an item's aisle | ✅ | ✅ | ✅ | ✅ | |
| Group by recipe | ✅ | ✅ | ✅ | ✅ | An item for several recipes is listed under each of them (its recipe line shows only there when it has more than one). iOS/Mac: "Group" picker (by aisle / by recipe) in the list's ⋯ menu; manual items go under "Added manually". Android: "Group" (by aisle / by recipe) in the list's ⋮ menu, the same "Added manually" group. |
| Check / uncheck | ✅ | ✅ | ✅ | ✅ | Only the row's checkbox checks an item (its own, larger hit target; screen readers: a toggle); tapping the rest of the row edits it. Widgets (iOS/Android) still check on tap, since they can't edit. Android and web have undo. |
| Hide bought items (never / immediately / after a delay) | ✅ | ✅ | ✅ | ✅ | A setting on every client. |
| Uncheck all | ✅ | ✅ | ✅ | ✅ | Web: in the list's ⋯ menu, with Undo. iOS/Mac: in the ⋯ menu (no undo). Android: in the ⋮ menu, with Undo. |
| Clear bought / clear list | ✅ | ✅ | ✅ | ✅ | |
| Edit item | ✅ | ✅ | ✅ | ✅ | Tap the row (bought items too) to edit its line in place («2 kg potatoes»); also in the row's context menu. Screen readers: the row is a button «Edit <item>». Android: emptying the line deletes the item. |
| Merge duplicate quantities | ✅ | ✅ | ✅ | ✅ | Same name and unit as an unchecked item: the quantity is summed and the recipe is added to that item's recipes (no duplicates: same id, else same title ignoring case and accents). Same rule in `@panko/core` (web, MCP), iOS and Android; vector `shopping-recipes.json`. |
| Recipes an item is for | ✅ | ✅ | ✅ | ✅ | `shoppingItem.recipes` (`[{id, title}]`, `id` null for a recipe that isn't saved, e.g. one an agent proposed); `recipeId`/`recipeTitle` stay = the first one for older clients, and records with only that pair still show it. Under the item as one comma-separated list of up to two lines (iOS/Mac: book icon, several books for several recipes; web: «from: …»; Android: next to the quantity chip). The names aren't links on any platform. Not shown in widgets, the Reminders mirror or the copied/shared text (they never showed the recipe). MCP: `add_to_shopping_list` takes `recipes` groups (whole recipe, chosen or edited lines, or an unsaved recipe by title) and `get_shopping_list` returns `recipes` per item. |
| Share / copy as text | ✅ | ✅ | ✅ | ✅ | |
| Reminders mirror | ✅ | ✅ | — | — | Apple only: Apple Reminders has no API on Android or the web. Off by default. Settings › General › Shopping list › Reminders asks for full Reminders access (denied: explains and opens the Settings app) and shows one picker per writable space (signed out: the local book) with the device's Reminders lists plus None (default); a list can be linked to one space only. Per device. The linked list mirrors that space's shopping list both ways, also for spaces that aren't active. Each mirrored reminder carries its item's link in its URL (`panko://shopping/item/<id>`), so every device and person sharing the iCloud list sees it; duplicate reminders for one item keep the oldest. A reminder without a link (Siri's «add milk to the shopping list», or typed in Reminders) becomes one item (not split: «milk and bread» is one item) with a name-based id (`uuidv5(NS, "reminder:<space>\n<external id>\n0")`), so two devices importing it write one record that sync merges; the reminder stays and gets the link. Only incomplete unlinked reminders are imported, and only unchecked items get new reminders (no bought history). Edits, check/uncheck and deletion go both ways; both sides changed: the later modification wins per field (title, checked). Each device remembers what it last saw on each side, so a deletion is never undone: a reminder this device had seen and is gone trashes the item; a linked reminder whose item is a tombstone is removed; a reminder whose item hasn't arrived through Panko sync yet is left alone, and an item whose reminder this device never saw isn't trashed. Unlinking (None) stops it and deletes nothing. Runs on launch/activation (2 s later, EventKit off the main thread), on `EKEventStoreChanged` (1 s debounce), after store saves (local edits and Panko sync, 2 s debounce), in the iOS background refresh, from the «Sync with Reminders» Shortcuts action (runs without opening the app; not an App Shortcut, the provider is at its limit of ten) and with «Sync now». Mac: «Open at login» (`SMAppService.mainApp`) so it stays near-instant while Panko runs in the background; sandbox entitlement `personal-information.calendars`. Timing: Reminders and the shopping list only catch up when Panko runs (open, Mac in the background, background refresh, Shortcuts). |

## Discover / feeds

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Follow feeds (RSS / Atom / blog discovery) | ✅ | ✅ | ✅ | 🟡 | Native apps work locally signed out and use the server when signed in. Web: account only, with feeds resolved by the server. |
| Manage feeds, suggested blogs | ✅ | ✅ | ✅ | ✅ | |
| Items list | ✅ | ✅ | ✅ | ✅ | iOS and Mac use the same progressive blur as library cards. Web has new / saved / hidden tabs and an "only recipes" filter. |
| Hide / show hidden items | ✅ | ✅ | ✅ | ✅ | |
| Read an item in-app | ✅ | ✅ | ✅ | ✅ | Native apps use an in-app browser. Web uses a server-rendered reader. |
| Save an item as a recipe | ✅ | ✅ | ✅ | ✅ | |
| Synced read / saved / hidden state | ✅ | ✅ | ✅ | ✅ | When signed in. Web caches the last 300 items offline. |

## Search

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Global search (title, ingredients, folder/tag filters) | ✅ | ✅ | ✅ | ✅ | Android's free text doesn't match tags; chips do. Web: the ⌘K palette (top results, also jumps to screens) and a search page, `#/search?q=…` (optional `&folder=` / `&tag=` / `&unsorted=1` scope, a removable chip): every match ranked like the palette (title, then ingredient, shown on the card, then summary), matching folders and tags as chips above. The palette's «See all» opens it; old `#/recipes?q=` links redirect to it. |
| Recent searches | ✅ | ✅ | ✅ | ✅ | Android: shown above recently viewed recipes while the search is empty (text and folder/tag tokens, up to 8; remove one or clear all); saved when searching or opening a result. |
| Scoped to the current folder | ✅ | ✅ | ✅ | ✅ | |
| Search in the tab bar / sidebar | ✅ | ✅ | ✅ | 🟡 | Mac: sidebar item and ⌘F. Web: no tab; on a phone the top bar's search button opens the search page (scoped to the folder or tag on screen), on larger screens ⌘K opens the palette. |

## Sync / account / sharing spaces

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Register, sign in, sign out | ✅ | ✅ | ✅ | ✅ | Signing out offers to keep or delete local data. With sign-up closed, registering needs a space or sign-up invite, except the first account on an empty server, which becomes the admin (`/v1/meta` reports sign-up open until then, so clients don't ask for an invite). |
| Forgot / reset password | ✅ | ✅ | ✅ | ✅ | |
| Email verification and resend | ✅ | ✅ | ✅ | ✅ | Android: verifies from the link (`panko://verify-email?token=` and the `/verify-email` App Link) or by pasting the link or code in Account. |
| Change password | ✅ | ✅ | ✅ | ✅ | Android: Account › Profile › Change password. |
| Edit profile (name, units) | ✅ | ✅ | ✅ | ✅ | iOS/Mac: Account › Profile. Android: Account › Profile (name, units when importing). |
| Delete account (server side) | ✅ | ✅ | ✅ | ✅ | Server has `DELETE /v1/me`. After the server deletes the account, every platform asks, with the sign-out wording, whether to keep a copy on this device: keep → the personal space's data stays local without an account (as signing out with a copy); delete → the account's data is removed. iOS/Mac and Android remember a pending question across a relaunch. iOS/Mac: Account › Delete account (password plus a final confirmation; offers the data download first). Android: Account › Delete account (password plus an acknowledgement). Web: Account › Profile › Your data (password plus an acknowledgement). |
| Export account data from the server | ✅ | ✅ | ✅ | ✅ | Server has `GET /v1/me/export`, which returns a `.panko` archive. Web: Account › Profile › Download my data (the active space). iOS/Mac: Account › Download my data (the active space, saved with the file exporter). Android: Account › Your data › Download my data (the active space, saved with the system file picker). The apps make the same format locally. |
| Sync with your own server (realtime) | ✅ | ✅ | ✅ | ✅ | SSE on every client (`GET /v1/events`). Web uses one leader tab. iOS/Mac: the active scene starts foreground sync once after widget changes. Off the main thread, private SwiftData contexts check saved records for local edits and find the records to upload; these scans (and the extra-photo and Spotlight scans) read the store 50 records at a time by id, so a main-thread read never waits long for the shared store. The main context rechecks candidates and unsaved edits in batches of 40, applies 25 remote changes at a time and saves covers in batches of 10 (4 concurrent downloads). The library caches visible recipes between saves and defers the scanner check out of toolbar construction. Cover bytes, Spotlight indexing and Siri/Shortcuts suggestions are read off the main thread; the suggestions read only the 30 recipes shown, and the shortcut parameters are refreshed 5 s after launch. Android and web weren't measured for this. |
| Sync while the app is closed | ✅ | 🟡 | ✅ | — | iOS: background app refresh (`BGAppRefreshTask`, about every 30 min at the system's discretion) on every build; paid-team builds (`PANKO_PAID_TEAM = YES`) also register for silent APNs push, so a change made elsewhere syncs the app and reloads its widgets within about 10 s to 1 min when the server has APNs configured (`APNS_*`). No visible notifications. Free-team and simulator-without-push builds keep background refresh only. Mac: same code and entitlement (`com.apple.developer.aps-environment`); push only arrives while the app is running, so it adds little over SSE; unverified on a signed build. Android: periodic WorkManager sync (1 h); no push, by decision (no Firebase/FCM). Web: syncs on open; browsers can't receive silent push. |
| Upload local recipes when signing in | ✅ | ✅ | ✅ | ✅ | |
| Custom server URL | ✅ | ✅ | ✅ | — | Web uses its own origin. Android asks for local-network permission for LAN servers. |
| Shared spaces: create, switch, invite link, accept, leave | ✅ | ✅ | ✅ | ✅ | Switching: iOS button at the top left of Recipes (with two or more spaces); Mac and web desktop from the account menu; web mobile from a button at the left of every screen's top bar (with two or more spaces), since there's no sidebar there. |
| Spaces: members list | ✅ | ✅ | ✅ | ✅ | Android: on the space page (Account › a space). |
| Spaces: list and revoke pending invites | ✅ | ✅ | ✅ | ✅ | |
| Spaces: delete a shared space (owner) | ✅ | ✅ | ✅ | ✅ | Android: on the space page. |
| Spaces: change role, remove member, rename | ✅ | ✅ | ✅ | ✅ | iOS/Mac: owners of a shared space, from the space page. Android: owners of a shared space, from the space page. |
| Devices list and revoke | ✅ | ✅ | ✅ | ✅ | |
| Connections (OAuth / MCP apps): list, revoke, MCP URL | ✅ | ✅ | ✅ | ✅ | |
| Account activity log | ❌ | ❌ | ❌ | ❌ | Only the per-recipe activity and history exist. |
| Move/copy recipes to another space | ✅ | ✅ | ✅ | ✅ | Signed in, to another of the account's spaces where you're owner or editor (the actions are hidden when there is none). Creates a new recipe (new id) in the target with the same content, rating and favourite; photos are linked server-side (`POST /v1/spaces/{id}/blobs/{hash}/link`) before the copy is written; folders and tags are matched by name (ignoring case and accents) and created if missing (tags keep their colour). Move also sends the original to the trash (keeps its creation date); cook log and plan entries stay in the source space. Undo in the toast. Web: recipe menu, card context menu and the multi-select bar (Move to… / Copy to…). iOS/Mac: recipe page menu, card context menu and the multi-select bar (iPhone: «…» menu; Mac: bulk bar buttons), then a sheet to pick the space; the copies are written straight into the target space (kept locally, hidden while not active) and synced. No undo on iOS/Mac (deleting recipes has none there either): a move deletes the originals the usual way and a toast confirms. Android: recipe page ⋮ menu, card context menu and the multi-select bar's ⋮ menu, then a dialog to pick the space; the copies are written straight into the target space's rows in Room (every space is kept locally, the UI shows the active one) with fresh HLCs and synced right away. No undo on Android either (recipe deletes have none there): a snackbar confirms. |
| Viewer role (read-only space) | ✅ | ✅ | ✅ | ✅ | Server enforces it. Web hides write actions. |
| Admin console | — | — | — | ✅ | Web only: stats, users (AI access, limits, disable, reset link), signup invites. |

## Backup (`.panko`)

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Export full backup (`.panko`) | ✅ | ✅ | ✅ | ✅ | Local; no account needed. Includes cook logs on every client. |
| Import `.panko` backup | ✅ | ✅ | ✅ | ✅ | Web also accepts a file dropped on Settings. |
| Export selected recipes (`.panko`) | ✅ | ❌ | ✅ | ✅ | iOS and Android: from multi-select (Mac has no multi-select). Web bulk export (with their folders, tags and cook logs). See also single-recipe export under Recipe detail. |
| PDF export (bulk) | ✅ | ❌ | ✅ | ✅ | iOS and Android from multi-select (one recipe per page). Web: Print / PDF from multi-select, one print with a page per recipe. Single-recipe PDF is under Recipe detail. |

## Widgets / extensions / share sheet

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Meal plan widget | ✅ | ✅ | ✅ | — | iOS: small, medium, large and lock-screen sizes. Data reaches the widget through the App Group on paid-team builds, or the shared keychain group on free-team builds. Mac: the same widget extension built for Catalyst (sandboxed, same transports); no Live Activities or controls there. Unverified on a signed Mac build. iOS 18+ tinted and clear (glass) modes keep recipe photos in full colour; text and icons follow the system tint. |
| Shopping widget (check items off) | ✅ | ✅ | ✅ | — | Android adds a "+" button. Mac: same extension as the plan widget. |
| Live Activities / Live Updates (timer, cooking) | ✅ | — | ✅ | — | Android uses promoted ongoing notifications. |
| Share extension / share target | ✅ | ✅ | ✅ | ✅ | Same row as under Import. |
| Shortcuts / voice assistant actions | ✅ | ✅ | ✅ | ✅ | iOS/Mac: App Intents (what's for dinner, today, plan (any meal section), generate plan, shopping, start cooking, next/previous step, timer, import from URL, search, random…) with App Shortcuts. Android: static and dynamic launcher shortcuts plus App Actions. Web: manifest `shortcuts` (new recipe, plan, shopping list, search). |
| System search indexing | ✅ | ✅ | 🟡 | — | iOS/Mac: Spotlight plus an indexed recipe entity. Android 12+: recipes indexed in AppSearch platform storage, displayed by the system (title, servings · prep · cook, ingredient names, folders and tags as keywords, `panko://recipe/<id>` link), kept in sync with edits, sync, space switches and sign-out; whether the launcher shows them depends on the device's search (unverified on hardware). Nothing before Android 12. |
| Control Center controls / quick-settings tiles | ✅ | — | ✅ | — | iOS 18+: «Shopping list» and «New timer» controls (Control Center, Lock Screen, Action button). Android: «Lista de la compra» and «Nuevo temporizador» Quick Settings tiles (open the shopping tab / the new-timer picker; on a locked device after unlocking). |
| Alternate app icons | ✅ | — | ✅ | — | 8 icon colours, following the accent by default. |
| Install as an app, offline (PWA) | — | — | — | ✅ | Manifest, service worker and an update toast. |
| Install from a GitHub release | — | — | ✅ | — | Android: every published release attaches a signed `panko-X.Y.Z.apk` (`.github/workflows/android-apk.yml`, android/README.md); later releases install as updates. That APK is the `full` flavor; the `foss` flavor (free software only: no ML Kit OCR, no camera hands-free) is meant for F-Droid (docs/FDROID.md: draft recipe and store metadata in the repo, not submitted yet) and is built by `.github/workflows/android-foss.yml` on every change. No in-app update check. iOS/Mac go through TestFlight; the web ships in the server image. |
| Mac menu bar commands and shortcuts | — | ✅ | — | — | File / Recipe / View menus (⌘N, ⇧⌘N, ⌘O, ⌘F, ⌘1…, ⌘E, ⌘D, ⌘⌫…), plus a separate Settings window (⌘,). |
| Keyboard shortcuts and context menus | — | ✅ | — | ✅ | Web: ⌘K palette, right-click menus, "open in new tab". |

## Settings

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| Theme and accent colour | ✅ | ✅ | ✅ | ✅ | |
| App icon | ✅ | — | ✅ | — | |
| Language | ✅ | ✅ | ✅ | ✅ | 11 UI languages: es, en, ca, de, eu, fr, gl, it, nl, pt-PT, pt-BR (docs/I18N.md). Android: Settings → Language (System or a language, the same value as the system per-app language). Web: Settings → Language (System follows the browser). iOS: Settings → Language lists System plus the shipped languages with the current one checked; choosing one opens the system per-app language setting (iOS restarts the app and keeps widgets, share extension and Siri in step, which an in-app `AppleLanguages` override wouldn't). Mac: same page, pointing to System Settings → Language & Region → Applications, because Catalyst has no in-app equivalent. The default units follow the region (US → US customary), not the language. |
| Default units, metric equivalent | ✅ | ✅ | ✅ | ✅ | |
| Ingredient format (fractions/decimals, bold quantity, notes in parentheses) | ✅ | ✅ | ✅ | ✅ | |
| Tabs: order and visibility | ✅ | — | ✅ | ✅ | Web: move up / down and show / hide (Recipes always shows), plus Reset tabs. Mac's sidebar shows every section. |
| Plan settings (week start, day tap, visible meals) | ✅ | ✅ | ✅ | ✅ | |
| Cook mode settings (screen on, dark, text size) | ✅ | ✅ | ✅ | ✅ | iOS also has a Live Activity switch (hidden on Mac). |
| Hands-free settings | ✅ | 🟡 | ✅ | ✅ | Settings → Cook mode → Hands-free: Off / Face control / Hand control on every platform (Android's old proximity-sensor wave was removed; a saved Wave becomes Hand, or Off below Android 9), with the privacy note (frames never leave the device) and the face-control sensitivity (Pronounced … Subtle) when face is chosen. Mac shows them, but hands-free probably can't use the camera there. Android `foss` flavor: hidden (no camera hands-free in that build). |
| Notification settings | ✅ | ✅ | ✅ | ✅ | iOS and Mac: Settings → Notifications: timer alerts (system alarm on iOS 26+, otherwise a notification; shows the permission and links to Settings when denied) and the cooking Live Activity (hidden on Mac). Android: Settings → General → Notifications: timer alerts (off = no timer notifications, the finish rings in the app), the ongoing cooking notification, and a link to the system notification settings (says when they're off). Web: Settings → Notifications → Timer alerts (asks the browser's permission when turned on; disabled with a hint when blocked or unsupported). |
| About | ✅ | ✅ | ✅ | ✅ | Web: tagline, version and counts, like iOS. |
| Reset settings | ✅ | ✅ | ✅ | ✅ | iOS and Mac: Settings → «Reset settings», with confirmation; preferences only (recipes, plan, shopping, account untouched). Android: same, Settings → «Reset settings» with confirmation (also returns the language to System). |

## AI

| Feature | iOS | Mac | Android | Web | Notes |
|---|---|---|---|---|---|
| AI recipe extraction (text, photos, PDF, URL fallback) | ✅ | ✅ | ✅ | ✅ | Server-side with Anthropic or Gemini as provider; a Gemini key alone covers every AI feature (extraction, YouTube links, audio transcription). Per-user daily quotas; access is granted per user by an admin. |
| AI video import | ✅ | 🟡 | 🟡 | 🟡 | See Import. Android: TikTok/Instagram captured on the phone, YouTube via Gemini on the server. Web: YouTube via Gemini only. |
| Speech-to-text for video audio | ✅ | 🟡 | ✅ | — | Server side (an OpenAI-compatible endpoint), used when a client uploads audio (iOS and Android). The web never sends audio. |

## MCP / server-only

| Feature | Notes |
|---|---|
| MCP endpoint (`/mcp`) | 40 tools: spaces; recipes (search, get, create, update, duplicate, delete, organize); folders and tags; plan; shopping list; cook log (`log_cooked`, `get_cook_history`); recipe history and restore; feeds; server-side import with status polling. File uploads: `create_upload` hands out a presigned PUT URL so the client sends photos or exports straight from disk (the bytes never go through the model); `create_recipe`/`update_recipe` take the photos as `image_upload_ids`, and `import_archive` runs the shared importers (Crouton, Paprika, Mela, Mealie, Recipe Keeper, schema.org) on an uploaded export, with progress in `get_import_status`. Optional `MCP_PUBLIC_URL`: a second public address that serves only MCP and OAuth behind a secret path, so cloud connectors reach a private server (e.g. through a tunnel). |
| OAuth 2 for connections | Dynamic client registration, authorize with login, token, revoke and `.well-known` metadata. Connections can be listed and revoked from every client. |
| Server-side import pipeline | Structured data first, then AI; SSRF-safe fetching; presigned uploads; jobs can be cancelled; server-side archive imports (used by MCP `import_archive`; the apps import archives on the device). Video needs client-captured content; there is no server-side download. |
| Account export | `GET /v1/me/export` returns the account's data as a `.panko` archive (same format as the clients' local backup). Web's Download my data uses it. |
| Feeds service | Resolves a feed from a site URL, polls with ETag/Last-Modified, server-rendered item preview, saves an item as a recipe. |
| Revisions | Per-record edit history; restore writes the old version back. |
| Blobs | Content-addressed images per space, resized variants, public share links (`/b/<token>`), garbage collection. |
| Email | SMTP with Spanish and English templates (verification and password reset; invites are links, not emails). Disabled when SMTP isn't configured. |
| Universal links / App Links | Serves `apple-app-site-association` (associates the app only when `APPLE_APP_ID` is set), `assetlinks.json` and the `/i/<token>` invite landing page. |
| Push registration and silent push | `PUT /v1/me/devices/current/push` stores APNs (and FCM/web push) registrations. APNs is implemented: token-based (`.p8`, ES256), HTTP/2, `content-available` pushes coalesced per device (`PUSH_DEBOUNCE_SEC`, `PUSH_MIN_INTERVAL_SEC`), skipped for the device that made the change and for devices with an open SSE stream; dead tokens (410, `BadDeviceToken`) are forgotten. Capabilities report `push.apns` only when `APNS_KEY_FILE`, `APNS_KEY_ID` and `APNS_TEAM_ID` are set and the key loads. No FCM (decision: no Firebase). Web push is only advertised (`WEB_PUSH_ENABLED`); the server sends no web push and no visible notifications of any kind. |
| Admin API and CLI | Stats, users, signup invites; CLI: seed, create-admin, backup, gc. |

## Gaps

With 460 synced recipes and photos in the iPhone simulator, the median main-thread stall during the first layout fell from 493 ms to 395 ms across five relaunches per build. After the first frame of a cold relaunch, no stall of 50 ms or more was left in 20 relaunches (before: one in four relaunches had one of 53–68 ms, while a background read held the store). The first layout and the initial bulk download can still stall the main thread. Frame pacing with progressive card blur has only been tested in the iPhone simulator with sample data. Physical iPhone and Mac Catalyst measurements are pending. Verify that music continues playing when starting either hands-free mode on an iPhone after a fresh launch.

Ordered by priority: core cross-platform parity (iOS, Android, web) first, then platform polish.

1. **PDF import on web.** Web PDF import is AI-only and needs an account (photos have on-device OCR; PDFs would need pdf.js to render pages). Web photo OCR doesn't read HEIC. (Android and web OCR have no text-review step like iOS.)
2. **Video import outside iOS.** The server never downloads videos. Android and web import YouTube links through Gemini on the server (untested against real YouTube; needs `GEMINI_API_KEY`). Android now captures TikTok/Instagram on the phone like iOS, but it is untested against real pages and has no Settings row for the Instagram session; web only offers YouTube and points TikTok/Instagram users to the mobile apps. On Mac the iOS flow is unverified.
3. **Hands-free on Android and web.** Camera gestures ship on both but haven't been tried on a device (check the wink sides). Web needs `@mediapipe/tasks-vision` installed to include MediaPipe. Neither has iOS's live gesture meter. Android's camera modes need Android 9 and download their model (4–8 MB) on first use; the APK ships arm64-v8a only (`-PpankoAbis=arm64-v8a,x86_64` for an x86 emulator), MediaPipe's native library (compressed in the APK) still takes the release from ~4.7 MB to ~13.5 MB.
4. **Mac gaps.** Hands-free is hidden (no camera entitlement). Timers have no Live Activity or AlarmKit equivalent (notification plus Dock badge instead). Widgets and the share extension build for Mac but haven't been checked on a signed install.
5. **Paid-team iOS features unverified on a device.** The App Group (widgets, share extension photos/PDF/text/`.panko`), Universal Links and silent APNs push build and are entitled on the simulator, but haven't been tried on a device signed with a paid team (push also needs the server's `APNS_*` settings). Free-team builds keep the shared keychain for widgets and links-only sharing.
6. **Smaller items.**
    - Reminders mirror (iOS/Mac): tested with an in-memory Reminders fake and on the simulator; not yet tried with two devices sharing an iCloud list. Changes only flow while Panko runs (iOS background refresh is at the system's discretion). A reminder imported by a device that hadn't yet received another device's deletion of the same item can bring it back if that import's clock is later. «Open at login» on Mac is unverified on a signed build.
    - Web search page: folder and tag chips open that folder or tag rather than adding a filter token as the apps do; only one scope at a time (from the address or the list it was opened from). No search tab on web (phone: the top bar's button opens the page).
    - System search on Android: indexed in AppSearch (Android 12+), but launcher visibility is up to the device's search app and unverified.
    - Android `foss` flavor (F-Droid): no offline OCR (photos and scanned PDFs need the server AI; Tesseract built from source with the NDK is possible later, docs/FDROID.md) and no camera hands-free (an OpenCV-based version could come later). Not yet submitted to F-Droid.
    - Shopping items for several recipes: needs the server updated before the apps (an older server rejects the `recipes` field as `unknown_field`). Android screenshots of the final layout weren't taken (the emulator is signed in to another dev account); iOS and web were checked with 1, 2 and 4 recipes and long titles. On iOS/Android, rows synced before this change get the recipe id of their legacy pair only from the sync state, so merging into them keeps the title and, on Android, a null id in `recipes` (dedupe falls back to the title).
    - Push on Android: none by decision (no Firebase/FCM); closed-app sync is the hourly WorkManager job. Mac push is wired but only helps while the app runs.
