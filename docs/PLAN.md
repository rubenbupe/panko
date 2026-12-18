# Panko — implementation plan

The build plan against [`ARCHITECTURE.md`](ARCHITECTURE.md) ("AR"), schemas in `shared/schema/` and vectors in
`shared/vectors/` + `shared/fixtures/`: work streams that progress **in parallel**, what each needs from the others,
how each is accepted, and dated status notes (§7.1). What is actually shipped per client is
[`FEATURES.md`](FEATURES.md); the user decisions that override AR are [AR §1.1](ARCHITECTURE.md#11-user-decisions-2026-12-05)
(older notes call them "§0.1 point N").

## 0. Rules for every stream

- The specification rules. If something is ambiguous or impossible, AR/schemas/vectors are fixed **first** (small PR,
  heads-up to the other streams), then the code. Nobody changes a contract silently.
- Shared contracts (not changed without agreement): `shared/schema/*.json`, `shared/vectors/*.json`, the AR §6–§7 API,
  the HLC/merge format (AR §5.2–5.4), the record type names and the `.panko` file ([`PANKO-FORMAT.md`](PANKO-FORMAT.md);
  first planned as a plain `panko-export.json`).
- Every PR touching logic covered by vectors runs its platform's vectors; no platform is done with red vectors.
- No dependencies are installed on the user's Mac without their confirmation; development environments go in
  Docker/devcontainer (like `web/docker-compose.yml`).
- Identifiers: iOS bundle ID, team and App Group set per deployment in `ios/Config/Local.xcconfig` (placeholder `com.example.panko`, ios/README.md); Android package `com.panko`.

## 1. Stream map, milestones and the dev server

```
A0 workspace+core skeleton ──┬─► A1 core domain ───┐
                             └─► A2 core sync ─────┼─► A3 server: accounts/spaces/sync/blobs/SSE ══► M1 (dev server)
                                                   │        ├─► A4 push
                                                   │        ├─► A5 import + capabilities ─► A6 video
                                                   │        ├─► A7 feeds + search
                                                   │        └─► A8 MCP + OAuth
                                                   │   A9 Docker (after A3; extended with A5/A6)
B web:  B1 store+local mode (A0–A2) ─► B2 account+sync (M1 or FakeSyncServer) ─► B3 import ─► B4 PWA ─► B5 spaces/admin ─► B6 Discover
C iOS:  C1 PankoKit vectors ─► C2 local sync schema ─► C3 optional account ─► C4 sync (M1) ─► C5 real time/push/BG ─► C6 server import ─► C7 video ─► C8 Discover/invites
D Android: same as C (D1…D8)
E icon: separate, outside this plan (clients use the current icons until it lands)
```

Critical path: **A0 → A2 → A3 (M1)**. C1/D1 (vectors) and C2/D2 (local sync schema) depend on nothing. B1 starts as
soon as A0 exists with the A1/A2 modules (even partially).

| Milestone | What it delivers | Who waits for it |
|---|---|---|
| M0 (A0) | Root workspace, `core/` with types generated from `shared/schema`, `bun test` walking the vectors (unimplemented ones red) | B |
| M1 (A3) | Dev server with auth, spaces, invites, capabilities, sync, blobs, SSE; `server/src/cli.ts seed-dev`; `AI_PROVIDER=fake` | B2, C4, D4 |
| M2 (A5) | Real job-based import (URL/text/image/file) + `fake` | B3, C6, D6 |
| M3 (A6) | Video import | C7, D7, B3 (video) |
| M4 (A7) | Server-side feeds + search | B6, C8, D8 |
| M5 (A8) | MCP + OAuth | B5 (connections) |
| M6 (A4) | APNs/FCM push | C5, D5 (they can do the client side earlier) |

**`fake` mode so clients are not blocked** (delivered by A3 in M1): `AI_PROVIDER=fake` makes `POST /v1/imports` create
jobs that go through the real states (`queued → downloading → transcribing → extracting → done`, ~1 s per stage, SSE events
included) and return a fixed valid draft (`core/testing/fixtures/draft-*.json`); `?fail=<code>` in the input URL
forces that failure (`ai_not_allowed`, `quota_exceeded`, `not_a_recipe`…). Capabilities follow `AI_ACCESS_DEFAULT` and
the user's `aiAccess`, as in production. `seed-dev` creates admin `admin@panko.test`, `ana@panko.test` (with AI) and
`luis@panko.test` (without AI), password `panko-dev-123`, a space shared by the three and sample recipes. Start it with
`docker compose up -d server` (root) → `http://localhost:8080`, then `docker compose run --rm cli seed-dev` (server/README.md).

## 2. Stream A — `@panko/core` and the server

**Done (green on 2026-12-05, §7.1); their acceptance checks live on as tests:**

- **A0 Workspace and `core/` skeleton** (AR §11.2): strict `tsconfig`, types generated from `shared/schema`
  (`bun run core:types`, committed output), ajv validators per type, vector runner. Planned as one root workspace
  `["core", "server", "web/apps/*", "web/packages/*"]` with `web/bun.lock` moved to the root; built as AR §2.1/§11.3.
  Accepted: `bun test` in `core/` loads every file in `shared/vectors` and `shared/fixtures`; schemas compile in ajv
  **strict mode** with no warnings; every sample record validates; `bun run --cwd web/apps/web build` still works.
- **A1 Domain in `@panko/core`**: TS port of PankoKit (parser, scaling, formatting, units, conversion, durations, timers,
  temperatures, highlighting, tabular, categories, shopping text, `addRecipeToShopping`, `TextRecipeParser`,
  `toSections/fromSections`, `fromSchemaOrg/toSchemaOrg`, `extractJsonLd/extractMicrodata`, `normalizeUrl`,
  `validateDraft/normalizeDraft`, `toStrictSchema`, `FeedParser`, `discoverFeedLinks`, `recipeToRecord/recordToRecipe`).
  Accepted: every vector in the TS column of `shared/vectors/README.md` green (except `sync-server.json`, A3).
- **A2 Sync in `@panko/core`**: `Hlc`, `canon`, `mergeRecord`, `uuidv5`/ids, `SyncEngine` (full AR §5.8 with
  rejections and both resyncs), `FakeSyncServer` (AR §5.3–5.7). Accepted: `hlc.json`, `merge.json`, `ids.json` green; `sync-server.json` green against `FakeSyncServer`; randomized convergence test (3 replicas,
  1000 operations, clocks skewed ±10 min, partitions) ends with identical states.
- **A3 Server: accounts, spaces, sync, blobs, SSE, capabilities, admin (→ M1)**: Hono on `Bun.serve`; SQL migrations
  (AR Appendix A); `RecordStore.write` as the only write path; every endpoint in AR §6.3–6.7, §6.11, §6.12; SSE (AR §7.1);
  tombstone and blob GC; rate limits; SMTP email (nodemailer); `cli.ts` (`seed-dev`, `backup`, `create-admin`);
  `AI_PROVIDER=fake`; serves `WEB_DIST_DIR`, `/i/{token}`, app-link `.well-known`. Accepted: `sync-server.json` green
  over HTTP; API tests for every endpoint with its AR §6.2 codes (incl. `device_revoked`, `epoch_mismatch`,
  `cursor_ahead`, `cursor_expired` after a forced GC); `viewer` cannot write (403) or invite; `feedItemState` outside the
  personal space → `wrong_space`; `GET /v1/me/capabilities` matches `capabilities.schema.json` and reflects `aiAccess`
  (allow/deny/default with both `AI_ACCESS_DEFAULT` values), `not_configured` and quotas; `PATCH /v1/admin/users/{id}`
  emits SSE `capabilities`; 6th failed login within 15 min → 429 with `Retry-After`; two core clients converge through
  the real server with SSE triggering sync; a cookie write without `X-Panko-Client: web` → 403.
- **A8 MCP and OAuth (→ M5)**: all of AR §12 (`.well-known` metadata, DCR + CIMD, PKCE S256, `resource`, consent with
  spaces, refresh rotation, the tools with the **exact** AR §12.3 descriptions — `server/test/mcp.test.ts` reads them from
  ARCHITECTURE.md — and `GET/DELETE /v1/me/connections`). Accepted: full flow with MCP Inspector and with Claude (custom
  connector): search, view, create from pasted text (Claude extracts and calls `create_recipe`, not `import_recipe`),
  plan, add to the shopping list, import a video and poll; changes reach the apps through sync; reused refresh token →
  grant revoked; token without the space → `isError`.

**Open or partial:**

- **A4 Push** (on hold, AR §1.1 points 1–2): APNs (HTTP/2 + ES256 JWT), FCM HTTP v1 (service account RS256 JWT), optional
  Web Push (VAPID); debounce/coalescing scheduler (AR §7.2); invalid-token cleanup; `PUT/DELETE /v1/me/devices/current/push`.
  Acceptance: simulated APNs/FCM servers (headers, body, JWT renewal, deletion on 410/UNREGISTERED); a device with an
  open SSE stream gets no push; 5 changes in 3 s → 1 push; manual test on a real device if there are credentials.
- **A5 Import and capabilities (→ M2, partial)**: uploads, job queue, `safeFetch` (AR §8.4), cache, quotas,
  JSON-LD/microdata without AI, text with `TextRecipeParser`, AI for page/text/image/PDF with `RecipeExtractor`
  (Anthropic default, Gemini optional) and escalation, post-processing, images to blobs, `save` (MCP), SSE `import`
  events, `aiCostTodayUsd`. Before writing Claude API code, load the `claude-api` skill and follow it (exact ids
  `claude-haiku-5-5` / `claude-opus-5-5`, `output_config.format`, `effort`, `fallbacks` on Opus, check `stop_reason`).
  Acceptance: `POST /v1/imports` of `text/image/file` without permission → 403 `ai_not_allowed` without a job, quota used
  up → 429 `quota_exceeded`; URL without structured data and without permission → job `failed` `ai_not_allowed`, with
  structured data → `done` (`method: json-ld`); SSRF guard blocks `localhost`, `127.0.0.1`, `[::1]`, `169.254.169.254`,
  `10.x`, IPv4-mapped IPv6, DNS resolving to a private address, redirects to one, port 8080 and `file://`
  (`blocked_url`); a second import of the same normalized URL → `cached: true`, no provider calls, no quota; a simulated
  provider's invalid cheap output escalates to the strong model, and invalid again → draft with
  `warnings: ["incomplete"]` or `extraction_failed`; an evaluation set (`server/test/import-eval/`, 20 real
  URLs/photos/texts stored locally with hand-reviewed expected results) reports correct fields, run on demand (it costs
  money) with the user's approval.
- **A6 Video (→ M3)**: AR §8.5 pipeline (stages 1–7), transcriber (Gemini / OpenAI-compatible), `VIDEO_MODE=gemini-native`,
  `yt-dlp`/`gallery-dl` with auto-update, optional cookies. Acceptance: simulated binaries (scripts mimicking
  yt-dlp/ffmpeg) for each branch — recipe in the description (stops at stage 2 without downloading), subtitles without a
  recipe (skips transcription), full video, too long, private; timestamps rescaled by `VIDEO_AUDIO_SPEED`; cover from
  `coverFrame` or thumbnail; manual test with 3 real videos (YouTube, TikTok, Instagram) giving drafts with quantities,
  timestamped steps and a cover.
- **A7 Feeds and search (→ M4)**: shared sources, polling with ETag/backoff, the `feed` server fields, `feed_items`,
  `POST /v1/feeds/resolve`, `GET …/feed-items` (merging `feedItemState`), `preview`; FTS5 and `GET …/search`. Acceptance:
  the `feed-*.xml` fixtures give the expected items; two spaces with the same feed → one source and one poll; a new
  `feed` receives `status: ok` and `sourceId` over sync; accent-insensitive search ("pure" finds "Puré").
- **A9 Docker and deployment**: AR §16 Dockerfile and compose, healthcheck, tool check at startup, deployment docs in
  `server/README.md`. Acceptance: `docker compose up` with a minimal `.env` (`PUBLIC_URL`) serves the web and the API;
  `yt-dlp --version` and `ffmpeg -version` work inside as the `bun` user; data persists in the volume.

## 3. Stream B — web as a full client

Needs from A: M0 (`@panko/core` domain and sync; `FakeSyncServer` to progress without a server), M1, M2/M3 for import,
M4 for Discover/search, M5 for MCP connections.

- **B1 Store and local mode**: `LocalStore` on IndexedDB (AR §11.3) replacing `data.ts`; every prototype screen with real
  data **without an account** (recipes with undo, folders, tags, detail with scaling/conversion/tabular/highlighting, cook
  mode, plan, shopping, backup import/export, local text import); coordinated tabs (`BroadcastChannel` + Web Locks).
- **B2 Account and sync**: login/signup/recovery/verification (cookie), accepting invites (`#/invite/{token}`), core's
  `SyncEngine` + SSE, first sign-in merging local data (AR §5.9), sign-out with the local-copy question, revoked device,
  sync status in Settings.
- **B3 Import**: URL via the server (`structuredUrl`), AI text/image/PDF/video by capabilities, progress by stage (SSE and
  polling), cancel, editor with the draft.
- **B4 PWA**: manifest, service worker, full offline after the first load, new-version notice.
- **B5 Spaces and account**: active space picker, members and roles, invites (create/copy/revoke), devices, MCP
  connections (`capabilities.mcp.url` is the URL to show), Administration for admins (users, AI access, limits, signup invites).
- **B6 Discover and search**: the space's feeds via the server, `feedItemState`, local cache, "Save to recipes"; server
  search, local when offline.

**B acceptance**:

1. **No account**: server down, no session → the web opens straight into the library (never a mandatory login) and can
   create, edit, plan, shop, cook, export and import; a reload keeps everything (IndexedDB). No AI option, Discover says
   "Sign in to use Discover", no URL import.
2. **First login**: 5 local recipes with photos → after signing in they appear in the personal space on another client
   (FakeSyncServer and real server), with photos; nothing local is lost.
3. **AI visibility**: with `luis@panko.test` no AI import control exists in the DOM (video, AI text/photo/PDF, URL AI
   fallback); with `ana@panko.test` they do. Changing Ana's access from Administration removes them in her open session
   without reloading (`capabilities` event). Cached capabilities older than 7 days → hidden until refreshed.
4. **403 mid-flow** (`AI_PROVIDER=fake`, `?fail=ai_not_allowed`): "AI import is not available on your account", options
   hidden, local alternative continues (text → local parser → editor; URL → server import with `ai=false`).
   `?fail=quota_exceeded` shows the reset time and keeps the options.
5. **Sync**: two browsers on the same space see each other's changes in < 2 s (SSE); concurrent edits of one field
   resolve per `merge.json`; offline → edit → online → uploads.
6. **PWA**: installed and offline, it starts with the data; Lighthouse PWA with no errors.
7. Typecheck, `ds-check` and build green; component tests for the import and login flows.

## 4. Stream C — iOS

Needs from A: nothing for C1–C3; M1 for C4–C5; M2/M3 for C6/C7; M4 for C8; M6 to test push end to end.

- **C1 Vectors in PankoKit**: `Hlc`, `canon`, `mergeRecord`, `uuidv5`, `toSections/fromSections`, ISO
  durations, `formatQuantity/displayUnit`, `fromSchemaOrg`, `SharedVectorTests`
  over the Swift column.
- **C2 Local sync schema** (AR §4.4, §15.1): versioned SwiftData schema with `SchemaMigrationPlan`, sync columns, blobs by
  hash. The app keeps the flat model and the text editor (AR §4.2 rule; SPEC "Data model").
- **C3 Optional account**: Settings → Account (server URL, sign in, create account if `openSignup` or invite, recovery,
  sign out with the local-copy question, devices); token in the Keychain (`kSecAttrAccessibleAfterFirstUnlock`). Nothing
  is ever locked behind login.
- **C4 Sync**: native AR §5.8 engine (per space, rejections, resyncs), first login with merge (§5.9), active space,
  disappearing spaces, move/copy recipes between spaces, `cookLog`, `feedItemState`.
- **C5 Real time and background**: SSE in the foreground, APNs registration (`PUT …/push`, sandbox/production), silent
  push → sync + `WidgetCenter.reloadAllTimelines()`, `BGAppRefreshTask` `<bundle id>.refresh`.
- **C6 Server import**: capabilities cache (UserDefaults, shared with the share extension), AR §6.6 visibility, jobs with
  stage progress, cancel, editor with the draft, offline `PendingImport` queue with a local notification, share extension
  to the server, local fallback on 403/429.
- **C7 Video**: "Import video" (paste or share from YouTube/TikTok/Instagram), video stages, timestamped steps that open
  the video at that second.
- **C8 Discover and invites**: Discover via the server with an account (local without one), synced state; Universal Links
  `/i/{token}`; member and invite management.

**C acceptance**:

1. Every vector in the Swift column green (`swift test` in `ios/PankoKit`).
2. **No account**: every local feature, **no** AI import option (video, AI text/photo/PDF, URL AI fallback); local URL
   import (JSON-LD), local text, OCR scan, manual editor and backup are there.
3. **First login**: local data goes to the personal space and shows up on the web; nothing is lost; users coming from an
   invite are asked for the target.
4. **AI visibility** as B.3 (UI tests: the elements do not exist in the accessibility hierarchy); an access change from
   the web shows on returning to the foreground or via SSE; offline with a cache < 7 days the options show and imports
   queue; > 7 days, hidden.
5. **403/429 mid-flow** (`fake`): short notice, options hidden (403) or kept (429), import continues locally (URL → local
   JSON-LD; text → parser; photo → OCR + parser; video → editor with the URL as source).
6. **Sync**: a web edit shows on the iPhone in the foreground in < 2 s; with the app closed, in the widget after the push
   (if there is APNs) or the next background task; a device revoked from the web → notice, data kept.
7. A real test video import gives a draft with navigable timestamped steps.

## 5. Stream D — Android

Same content and criteria as C, except:

- **D1** vectors in `com.panko.core` / `com.panko.sync` (JVM tests reading `../shared`).
- **D2** Room `Migration(2, 3)` + data step; blobs in `filesDir/blobs/<sha256>`; JSON `TypeConverter` for nested fields.
- **D3** token in EncryptedSharedPreferences/Keystore; Material 3 account screen in Settings; nothing locked behind login.
- **D5** FCM (`FirebaseMessagingService`, data messages only → expedited `OneTimeWorkRequest`), 1 h `PeriodicWorkRequest`
  `panko-sync`, Glance widget update after sync (FCM dropped by AR §1.1 point 2).
- **D6** capabilities cache in DataStore; share target (`ACTION_SEND`) to the server; photo fallback without OCR →
  editor with the photo as cover.
- **D8** App Links `/i/{token}` with `assetlinks.json`.
- Keep the wavy bar (`LinearWavyProgressIndicator`) in cook mode through any UI change.

**D acceptance**: C's seven adapted (Compose UI tests: AI nodes absent from the semantics tree without permission), on
`emulator-5554` (dev server at `http://10.0.2.2:8080`) and the Pixel 8 when available.

## 6. Contracts between streams

| From → to | Contract | Where |
|---|---|---|
| All | Record formats and Panko Recipe JSON | `shared/schema/` |
| All | Verifiable algorithms (HLC, merge, domain, schema.org) | `shared/vectors/` + `shared/fixtures/` |
| A → B, C, D | REST API, errors, SSE, push, capabilities | AR §5–§7, `sync.schema.json`, `capabilities.schema.json`, `import-job.schema.json` |
| A → B | `@panko/core` (domain, sync, `FakeSyncServer`) | AR §11.2 |
| A → B, C, D | Dev server + `seed-dev` + `AI_PROVIDER=fake` | §1 |
| A → C, D | Push payloads and APNs/FCM environments | AR §7.2 |
| B, C, D → A | `X-Panko-Client`/`X-Panko-Version` headers, `Device` on login, `Idempotency-Key` on imports | AR §6.1, §6.3, §8.9 |
| C, D → A | `APPLE_APP_ID`, `ANDROID_CERT_SHA256` for invite links | AR §14 |

## 7. Status notes

### 7.1 M0/M1 status and notices from Stream A

Maintained by Stream A; the other streams read it before integrating. Most recent first.

**Server status (2026-12-05) — M1 green, M2 partial, M5 green**

- **M1 (A3) green:** accounts, sessions (token/cookie + CSRF), spaces, members, invites, capabilities, sync, blobs,
  search, SSE, admin, `seed-dev`, `create-admin`, `backup`, `gc`. `AI_PROVIDER=fake`. 48 server tests + 59 core tests green.
- **M2 partial (A5):** `POST /v1/uploads` (presigned S3 or local mode, tested against SeaweedFS), `POST/GET/DELETE
  /v1/imports`, queue with concurrency, cache (`PIPELINE_VERSION|locale|units|url|sha256`), quotas refunded when the
  provider fails, SSRF guard, JSON-LD/microdata without AI, AI with cheap→strong escalation (Claude ready; simulated
  provider in tests), `page` and `video` with client content, unit conversion, images to blobs, `options.save`.
  **Missing:** server-side video download (A6; a URL-only video ends in `video_unavailable`), Gemini, conversion of images
  to JPEG.
- **M5 (A8) green:** `/mcp` (stateless Streamable HTTP, official SDK) with the then 13 tools and their exact AR §12.3
  descriptions, full OAuth 2.1 (DCR, CIMD, PKCE S256, `resource`, consent with spaces, rotating refresh with reuse
  detection, revocation), `GET/DELETE /v1/me/connections`. Tested with the SDK client and MCP Inspector (CLI) in Docker.
- **`@panko/core`, M0 partial (green):** every fixture in `shared/fixtures/` and the vectors `hlc`, `ids`, `merge`,
  `durations`, `units`, `url-normalize`, `sections`, `tabular` and `sync-server` (against `FakeSyncServer`)
  pass; strict `tsc` clean. Pending then: `schemaorg-to-panko`, `panko-to-schemaorg`, the app importers, feeds. Modules:
  AR §11.2 (stable API unless noted here); web usage: AR §11.3.

**Notices (2026-12-05)**

- Web routes generated by the server (`/#/invite/{token}`, `/verify-email?token=…`, `/reset-password?token=…`, MCP
  `recipe_url`) are specified in AR §11.3; they were first written with Spanish hash routes (`/#/invitacion/{token}`,
  `/#/receta/{id}?space={spaceId}`). MCP connections for B5: AR §6.4. `PATCH /v1/me { units }` and `User.units` exist.
- **Measurement system on import** (AR §1.1 point 11; AR §3.1, §6.4, §6.8, §8.2, §8.7, §12): `request.units`
  (`"metric"|"imperial"`, optional) and `job.units` in `import-job.schema.json`. Clients send `units` (app setting or
  the system one) on every `POST /v1/imports` and apply `convertDraftUnits(recipe, units)` from `@panko/core/recipe` to
  local imports (on-device JSON-LD, text). Swift/Kotlin: port `kitchenRound`/`convertDraftUnits` and pass
  `shared/vectors/unit-convert.json`.
- `import-job.schema.json` (AR §1.1 points 8–9; AR §6.8, §8.1.1, §8.5.1, §8.7): `request.locale` **required**
  (`options.language` deprecated); new `kind: "page"` `{ url, html | text | uploadId, imageUrls? }` (the apps send the
  page they downloaded; the web keeps `kind: "url"`); `kind: "video"` with client content; `job.source`; `stage` adds
  `reading_client_content`; `method` adds `video-gemini-url`. **Uploads** no longer carry bytes (`POST /v1/uploads` →
  presigned `putUrl`, `PUT`, `POST /v1/uploads/{id}/complete`; only `ready` uploads are valid; without S3, `putUrl`
  points at the server; `kind: "audio"` supported). Affects B (`locale`; show `source` if desired), C and D (`page`,
  video with content).
- `common.schema.json`: `imageRef.anyOf[*]` and `storedImageRef.allOf[1]` now declare `properties` (and `type: object` in
  `storedImageRef`) next to their `required`. **Same semantics**; it only removes the ajv strict-mode warnings
  (`strictRequired`/`strictTypes`) the A0 acceptance forbids. Does not affect Swift/Kotlin.

## 8. Definition of "done"

- A1–A9, B1–B6, C1–C8, D1–D8 accepted.
- End-to-end test with the three clients and Claude on one shared space: create on iOS, edit on Android, view on the
  web, plan from Claude, check off the shopping list on the phone and see it on the web; edit offline on a phone,
  reconnect, converge without losses.
- SPEC.md points to AR for everything AR owns (done).
