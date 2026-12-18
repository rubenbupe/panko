# Panko server

Panko's API for sync, accounts, shared spaces, import and MCP. Bun + Hono + SQLite. The specification is
`docs/ARCHITECTURE.md` (AR); the plan and status, `docs/PLAN.md` §7.1.

Everything runs in Docker; there is no need to install Bun on your machine.

## Development

```sh
docker compose run --rm install                 # root workspace dependencies (core + server) in volumes
docker compose up -d server                     # http://localhost:8080, AI_PROVIDER=fake, data in the dev_data volume
docker compose run --rm cli seed-dev            # admin@ / ana@ / luis@panko.test, password panko-dev-123
docker compose run --rm test                    # core and server tests
docker compose run --rm typecheck               # strict tsc for core and server
```

- Languages (es/en, docs/I18N.md §3): human-facing texts live in `src/i18n.ts` (messages per code, messages with
  parameters, import job errors and email templates). For a new error: `throw new HttpError(status,
  code)` uses the code's text; with a specific text, `throw new HttpError(status, code, msg("key", { … }))` and the
  key in `es` and `en`. The `message` comes out in the language of `Accept-Language` → `users.locale` → Spanish; the `code` never
  changes. A literal `string` as the message is sent as is (only for technical texts).
- The web is served from `WEB_DIST_DIR` (default `web/apps/web/dist`, built by the `web/` compose).
- Development S3 (optional): `docker compose --profile s3 up -d s3 s3-init` (SeaweedFS) and start the server with
  `S3_ENDPOINT=http://s3:9000 S3_PUBLIC_ENDPOINT=http://localhost:9000 S3_BUCKET=panko-uploads S3_ACCESS_KEY=panko
  S3_SECRET_KEY=panko-dev-secret S3_REGION=us-east-1`. Without `S3_*`, uploads go to the server itself (local mode).
- Manual S3 test: `docker compose run --rm --entrypoint sh test -c "cd server && bun test/manual/s3.smoke.ts"`.

### MCP with MCP Inspector (in Docker)

```sh
TOKEN=$(docker compose run --rm -T --entrypoint sh test -c \
  "bun server/test/manual/oauth-token.ts http://server:8080 ana@panko.test panko-dev-123" | tail -1)
docker run --rm --network panko-dev_default node:22-slim npx -y @modelcontextprotocol/inspector@0.17.2 --cli \
  http://server:8080/mcp --transport http --header "Authorization: Bearer $TOKEN" --method tools/list
```

## CLI

```sh
docker compose run --rm cli seed-dev [--force]
docker compose run --rm cli create-admin --email you@example.com  # password from PANKO_ADMIN_PASSWORD or random
docker compose run --rm cli backup --out /data/backup.sqlite
docker compose run --rm cli gc
```

## Production (VPS)

```sh
docker build -t panko-server .                 # at the repo root: builds the web and packages API + web
cp deploy/.env.example deploy/.env              # PUBLIC_URL required; optional keys
docker compose -f deploy/docker-compose.yml up -d
docker compose -f deploy/docker-compose.yml exec panko bun server/src/cli.ts create-admin --email you@example.com
```

Listens on `127.0.0.1:8080`; put a TLS proxy in front (Caddy, nginx) and set `TRUST_PROXY=true`. Data lives in the
`panko_data` volume (`/data`).

### iOS push (APNs, optional)

Paid-team iOS builds register for silent push; the server sends one `content-available` push per device a few seconds
after a space changes (coalesced: `PUSH_DEBOUNCE_SEC`, `PUSH_MIN_INTERVAL_SEC`), so closed apps sync and reload their
widgets. No visible notifications. Setup:

1. developer.apple.com → Keys → new key with *Apple Push Notifications service (APNs)*; download `AuthKey_<KEY_ID>.p8`.
2. Put it in `deploy/secrets/` (gitignored) and uncomment the `./secrets:/secrets:ro` mount in `deploy/docker-compose.yml`.
3. In `deploy/.env`: `APNS_KEY_FILE=/secrets/AuthKey_<KEY_ID>.p8`, `APNS_KEY_ID=<KEY_ID>`, `APNS_TEAM_ID=<TEAM_ID>`,
   `APNS_TOPIC=<your bundle ID>`.

`GET /v1/me/capabilities` reports `push.apns: true` once the key loads (an unreadable key logs an error and leaves APNs
off). Debug builds register as `sandbox`, TestFlight/App Store builds as `production`; the server picks the APNs host
per device. There is no FCM (no Firebase) and no Web Push sender.

## Modules

| Path | What it does |
|---|---|
| `src/routes/` | auth and `/me`, spaces/sync/blobs/search, admin, metadata and `/i/{token}` pages |
| `src/import/` | uploads (S3/local), SSRF guard, AI providers (Claude, Gemini, simulated; a Gemini key alone covers every AI feature, transcription included), import queue and pipeline; `images.ts` (duplicate photos: the highest resolution one is kept); `archives.ts` (exports from other apps uploaded with `kind: "archive"`, AR §6.8.1); YouTube links with nothing captured by a client go to Gemini by URL (the server never downloads videos) |
| `src/image-processing.ts` | sharp (libvips): WebP thumbnails `?w=480\|1200` (cached in `/data/thumbs`) and normalization to JPEG ≤ 1600 px of the photos the server stores (AR §5.6) |
| `src/feeds/` | Discover (AR §10, §6.9): url → feed resolution, periodic polling with backoff, paginated items, schema.org preview and "Save to recipes" |
| `src/mcp/` | OAuth 2.1 authorization server and MCP server (37 tools, same capabilities as the apps) |
| `src/seed.ts`, `src/seed-demo.ts`, `src/cli.ts` | development and demo data, CLI |
