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

## Deployment

One Docker image (`Dockerfile` at the repo root) holds the API and the built web app and listens on port 8080. Any
machine with Docker Compose works: a VPS, a home server, a NAS with a container manager. Every value below is a
placeholder: keep your real ones in `.env` and `secrets/`, never in git.

### 1. Folder and compose file

Use the prebuilt image (see [Publishing the image](#publishing-the-image)) or [build it yourself](#building-from-source).
Create a folder with this layout:

```
panko/
├─ docker-compose.yml
├─ .env
├─ data/        database, photos and thumbnails
└─ secrets/     optional: the APNs key for iOS push
```

```yaml
services:
  panko:
    image: ghcr.io/<owner>/<repo>:latest
    container_name: panko
    # user: "<uid>:<gid>"        # see "Data folder permissions"
    restart: unless-stopped
    env_file: .env
    environment:
      PANKO_DATA_DIR: /data
      PORT: "8080"
    volumes:
      - ./data:/data
      # - ./secrets:/secrets:ro  # APNs key, see "iOS push"
    ports:
      - "127.0.0.1:8080:8080"    # only the reverse proxy on this machine reaches it
```

Pick any free host port if 8080 is taken (`"127.0.0.1:<port>:8080"`) and point the proxy at it.

### 2. `.env`

| Variable | Value |
|---|---|
| `PUBLIC_URL` | **Required.** The HTTPS URL apps and browsers use, e.g. `https://panko.example.com`. OAuth (MCP), upload URLs and links are built from it. |
| `TRUST_PROXY` | `true` behind a reverse proxy that terminates HTTPS (the usual case). |
| `PANKO_OPEN_SIGNUP` | `false` so only people you invite can create accounts. |
| `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` | Optional AI import (see [AI import](#ai-import)). |
| `MCP_PUBLIC_URL` | Optional public address for MCP only, for cloud connectors on a private server (see [Public MCP address](#public-mcp-address)). |
| `AI_ACCESS_DEFAULT` | `deny` (default): AI only for admins and people you allow. `allow`: everyone on the server. |

Every other option (email, quotas, S3/R2 storage, app links, push) is documented in
[`deploy/.env.example`](../deploy/.env.example).

### 3. Data folder permissions

The image runs as uid 1000. `./data` must be writable by that user, or the server stops at start-up with
`SQLITE_CANTOPEN`. Either give the folder to it:

```sh
sudo chown -R 1000:1000 data
```

or run the container as the folder's owner by uncommenting `user:` with that account's `uid:gid` (`id <user>` shows
them). Avoid making the folder writable by everyone.

### 4. Start it and create your account

```sh
docker compose up -d
docker compose logs -f panko        # "Panko listening on :8080 (<PUBLIC_URL>); AI: …; data: /data"
docker compose exec -e PANKO_ADMIN_PASSWORD='<password>' panko \
  bun server/src/cli.ts create-admin --email you@example.com --name "Your name"
```

Without `PANKO_ADMIN_PASSWORD` a random password is printed. Alternatively, skip the CLI: the first account created on
an empty server (from the web or an app) becomes admin, even with sign-up closed. `PANKO_ADMIN_EMAILS` (comma-separated)
also makes those addresses admins.

Then add people, with sign-up closed:

- **Space invite** (Account → your space → Invite, in the apps or the web): its link lets the person create an account and
  join that space with your recipes, plan and shopping list. Best for family.
- **Sign-up invite** (web → Account → Admin → Sign-up invites): an account of their own, without sharing a space.

In each app: Settings → Account → server URL (`PUBLIC_URL`), then sign in or create the account.

### 5. HTTPS

The iOS and Mac apps only talk to `https://` servers, so put HTTPS in front of the container. Two common setups:

- **Public:** a reverse proxy with a TLS certificate (Caddy, Traefik, nginx, a NAS's built-in reverse proxy) for
  `panko.example.com` forwarding to `http://127.0.0.1:8080`, with `TRUST_PROXY=true`. Live sync uses server-sent events
  on `/v1/events`: the proxy must not buffer it (the server sends `X-Accel-Buffering: no`) and its read timeout must be
  above 25 s (the server pings every 25 s; the usual 60 s is fine).
- **Private:** a VPN such as [Tailscale](https://tailscale.com) on the server and every device, with HTTPS inside it
  (e.g. `tailscale serve --bg --https=443 http://127.0.0.1:8080` and `PUBLIC_URL=https://<machine>.<tailnet>.ts.net`).
  Apps sync only while the VPN is on, and Universal Links can't work (Apple must reach the server).

The MCP endpoint (`<PUBLIC_URL>/mcp`) works with clients that run on your devices in both setups. Connectors run from
an AI provider's cloud need a public address: the public setup, or [a public MCP address](#public-mcp-address) on a
private server.

### Public MCP address

With a private server (VPN or LAN only), you can still add Panko as a connector in a cloud AI client (e.g. a custom
connector on claude.ai) by publishing **only MCP and its OAuth endpoints** on a second hostname, behind a secret path:

```
MCP_PUBLIC_URL=https://mcp.example.com/<random token>
```

Requests on that hostname must start with the token (or carry it after the `.well-known` segment, as OAuth metadata
discovery does). Everything else on it (the web app, the sync API, photos) and any request without the token is a
404. The one exception is the signed upload URL that MCP's `create_upload` hands out in local storage mode
(`<token>/v1/uploads/<id>/data`), so a cloud client can send photos and exports; each URL is valid for 15 minutes and
only for one file of the declared size and type. `/favicon.ico` is served without the token (Panko's icon), so
clients that show the host's favicon don't fall back to the parent domain's. The rest of the server keeps working on `PUBLIC_URL` as before. Generate the token with e.g. `openssl rand -hex 24`.

The connector URL is then `https://mcp.example.com/<token>/mcp`. Signing in on the connector shows Panko's login and
consent page on that address; you choose which spaces the client may use, and you can revoke it from any app.

One way to publish it without opening ports is a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)
on a domain managed by Cloudflare:

1. In Cloudflare Zero Trust → Networks → Tunnels, create a tunnel and copy its token.
2. Add `cloudflared` next to Panko in the compose file:

   ```yaml
     cloudflared:
       image: cloudflare/cloudflared:latest
       restart: unless-stopped
       command: tunnel --no-autoupdate run
       environment:
         TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN}   # in .env
   ```

3. In the tunnel, add a public hostname `mcp.example.com` → service `http://panko:8080` (the compose service name).
4. Optional, so Cloudflare drops requests without the token before they reach your server: in the domain's
   Security → WAF → Custom rules, add a **Block** rule with the expression

   ```
   (http.host eq "mcp.example.com" and not http.request.uri.path contains "/<token>" and http.request.uri.path ne "/favicon.ico")
   ```

Keep the token out of shared screenshots and logs: whoever has it can reach the login page (but still needs an account).

### AI import

Without a key, imports use the recipe data each website publishes and the on-device parsers. With
`GEMINI_API_KEY` alone, every AI feature works (pages, text, photos, PDFs, videos captured by the phones, YouTube links,
transcription); `ANTHROPIC_API_KEY` can do the extraction instead, with Gemini still needed for YouTube links and
transcription. Calls are billed to your key; daily per-person quotas: `IMPORT_QUOTA_AI_DAILY` (50) and
`IMPORT_QUOTA_VIDEO_DAILY` (15). The server never downloads videos: the apps capture and upload what's needed.

With `GEMINI_API_KEY`, cutout cards can also use AI (`docs/ARCHITECTURE.md` §4.6): the cover photo goes to
`GEMINI_MODEL_IMAGE` (`gemini-3.1-flash-image`), one by one or as a Gemini Batch job at about half the price, limited by
`AI_IMAGE_MONTHLY_LIMIT` (300 images per person and month). `AI_IMAGE_PRICE_USD` (0.067) and
`AI_IMAGE_BATCH_PRICE_USD` (0.034) are the approximate list prices of the configured model that the apps show before a
batch; update them when the model or Google's prices change. `AI_IMAGE_ENABLED=false` turns it off. With
`AI_PROVIDER=fake` (development) the "AI" image is the photo in a circle on grey, after `AI_IMAGE_FAKE_DELAY_MS` (4000).

### iOS push

Paid-team iOS builds (`ios/README.md`) register for silent push: a few seconds after a space changes the server sends
one `content-available` push per device (coalesced: `PUSH_DEBOUNCE_SEC`, `PUSH_MIN_INTERVAL_SEC`), so closed apps sync
and reload their widgets. No visible notifications. Without it, apps sync when opened and in the background now and
then.

1. developer.apple.com → Certificates, IDs & Profiles → Keys → new key with *Apple Push Notifications service (APNs)*,
   environment *Sandbox & Production*. Download `AuthKey_<KEY_ID>.p8` (only possible once).
2. Put it in `secrets/` and uncomment the `./secrets:/secrets:ro` mount.
3. In `.env`:

   ```
   APNS_KEY_FILE=/secrets/AuthKey_<KEY_ID>.p8
   APNS_KEY_ID=<KEY_ID>
   APNS_TEAM_ID=<TEAM_ID>
   APNS_TOPIC=<the app's bundle ID>
   ```

4. `docker compose up -d`. `GET /v1/me/capabilities` reports `push.apns: true` once the key loads (an unreadable key
   logs an error and leaves push off). Debug builds register as `sandbox` and TestFlight/App Store builds as
   `production`; the server picks the APNs host per device. Android has no push (no Firebase) and browsers get none.

### Email (optional)

With `SMTP_*` set the server verifies new accounts' email addresses and sends "forgot password" emails. Without it,
accounts are trusted as created and admins make password-reset links from the admin screen. Invitations are links you
share yourself either way.

### Updates

```sh
docker compose pull && docker compose up -d && docker image prune -f
```

The container is only recreated when the image changed, and `data/` is kept. To update unattended, run that line daily
from cron (or the host's task scheduler) as a user that can run Docker. With `:latest`, the server moves only when a
new release is published; pin `:X.Y.Z` to update by hand.

### Backups

Back up the whole `data/` folder (database, `blobs/` with the photos unless you use S3/R2) with your usual tool, plus
`secrets/` if you use push. For a consistent copy of the database while the server runs:

```sh
docker compose exec panko bun server/src/cli.ts backup --out /data/backup-$(date +%F).sqlite
```

People can also export their own `.panko` copy from Settings.

### Publishing the image

[`.github/workflows/server-image.yml`](../.github/workflows/server-image.yml) builds the image for amd64 and arm64 and
publishes it to GitHub Container Registry each time a release is published (tag `vX.Y.Z`):
`ghcr.io/<owner>/<repo>:X.Y.Z`, `:X.Y` and `:latest`. It can also be run by hand from the Actions tab. Layers are
cached between runs (the cache expires after 7 days without use). Make the package public (Packages → the package →
Package settings → Change visibility) so servers can pull it without logging in; otherwise run
`docker login ghcr.io` on the server with a token that has `read:packages`.

### Building from source

```sh
git clone <repo> panko && cd panko
cp deploy/.env.example deploy/.env      # edit it
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

[`deploy/docker-compose.yml`](../deploy/docker-compose.yml) builds the image and keeps the data in the `panko_data`
volume. Update with `git pull` and the same command. Building needs network access: the web build downloads and
checks the MediaPipe models and OCR language data (`shared/models/README.md`).

## Modules

| Path | What it does |
|---|---|
| `src/routes/` | auth and `/me`, spaces/sync/blobs/search, admin, metadata and `/i/{token}` pages |
| `src/import/` | uploads (S3/local), SSRF guard, AI providers (Claude, Gemini, simulated; a Gemini key alone covers every AI feature, transcription included), import queue and pipeline; `images.ts` (duplicate photos: the highest resolution one is kept); `archives.ts` (exports from other apps uploaded with `kind: "archive"`, AR §6.8.1); YouTube links with nothing captured by a client go to Gemini by URL (the server never downloads videos) |
| `src/image-processing.ts` | sharp (libvips): WebP thumbnails `?w=480\|1200` (cached in `/data/thumbs`) and normalization to JPEG ≤ 1600 px of the photos the server stores (AR §5.6) |
| `src/feeds/` | Discover (AR §10, §6.9): url → feed resolution, periodic polling with backoff, paginated items, schema.org preview and "Save to recipes" |
| `src/mcp/` | OAuth 2.1 authorization server and MCP server (37 tools, same capabilities as the apps) |
| `src/seed.ts`, `src/seed-demo.ts`, `src/cli.ts` | development and demo data, CLI |
