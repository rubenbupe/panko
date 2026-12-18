# Deploying Panko

How to run your own Panko: the server (API and web app in one Docker image), then the iOS, Mac and Android apps
pointing at it. Every identifier below is a placeholder: put your real values only in the gitignored files named in
each step (`deploy/.env`, `deploy/secrets/`, `ios/Config/Local.xcconfig`).

## 1. Server

Needs a machine with Docker (a VPS, a NAS, a home server).

```sh
git clone <this repo> panko && cd panko
cp deploy/.env.example deploy/.env           # edit it (see below)
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.yml exec panko bun server/src/cli.ts create-admin --email you@example.com --name "Your name"
```

The image builds the web app and serves it with the API on port 8080, bound to `127.0.0.1`. Data (SQLite database and
photos) lives in the `panko_data` volume, mounted at `/data`.

### Prebuilt image (no build on the server)

`.github/workflows/server-image.yml` publishes the image to GitHub Container Registry for amd64 and arm64 each time a
GitHub release is published (tag `vX.Y.Z`): `ghcr.io/<owner>/<repo>:X.Y.Z`, `:X.Y` and `:latest`. Make
the package public (GitHub → Packages → the package → Package settings → Change visibility) so servers can pull it
without logging in. Then the server only needs a folder with `.env` and this `docker-compose.yml` (no clone, no build;
works the same as a project in a NAS's container manager):

```yaml
services:
  panko:
    image: ghcr.io/<owner>/<repo>:latest
    # user: "<uid>:<gid>"     # owner of ./data (see below); the image runs as 1000 by default
    restart: unless-stopped
    env_file: .env
    environment:
      PANKO_DATA_DIR: /data
      PORT: "8080"
    volumes:
      - ./data:/data
      # - ./secrets:/secrets:ro
    ports:
      - "127.0.0.1:8080:8080"
```

`./data` must be writable by the container's user. The image runs as uid 1000; on a NAS, where the folder belongs to
your own account, set `user:` to that account's `uid:gid` (`id` over SSH shows it) instead of changing permissions.
Without write access the server stops with `SQLITE_CANTOPEN`.

Update with `docker compose pull && docker compose up -d` (in a container manager UI: pull the image again, then
rebuild or restart the project).

### Minimum `deploy/.env`

| Variable | Value |
|---|---|
| `PUBLIC_URL` | The URL the apps and browsers use, e.g. `https://panko.example.com`. |
| `TRUST_PROXY` | `true` behind a proxy that terminates HTTPS (the usual case). |
| `PANKO_OPEN_SIGNUP` | `false` to allow only invited accounts. |

Everything else is optional and documented in [`deploy/.env.example`](../deploy/.env.example): email (SMTP), AI
import, S3/R2 photo storage, app links and push.

### Reaching the server

Choose one:

- **Private network** (only your devices): install [Tailscale](https://tailscale.com) on the server and on every
  phone and computer, then expose port 8080 inside the tailnet with HTTPS, e.g.
  `tailscale serve --bg --https=443 http://127.0.0.1:8080`. Set `PUBLIC_URL` to the `https://<machine>.<tailnet>.ts.net`
  name that Tailscale gives. Apps only sync while Tailscale is connected on the device. Universal Links can't work this
  way (Apple must reach the server from the internet): leave them off (section 3).
- **Public**: a reverse proxy with TLS (Caddy, Traefik, nginx) forwarding to `127.0.0.1:8080`, with `TRUST_PROXY=true`.
  Turn response buffering off for `/v1/events` (server-sent events; the server already sends `X-Accel-Buffering: no`).

### AI import (optional)

Without a key, imports use the recipe data published by each website and the on-device parsers. To enable AI (photos,
PDFs, any page, videos captured by the phone, YouTube links):

- `GEMINI_API_KEY` alone covers everything, transcription included; or
- `ANTHROPIC_API_KEY` (plus `GEMINI_API_KEY` for YouTube links and transcription).

AI is off for non-admins by default (`AI_ACCESS_DEFAULT=deny`); turn it on per person from the admin screen. Daily
quotas: `IMPORT_QUOTA_AI_DAILY`, `IMPORT_QUOTA_VIDEO_DAILY`. The server never downloads videos: the apps capture and
upload what's needed.

### Backups

```sh
docker compose -f deploy/docker-compose.yml exec panko bun server/src/cli.ts backup --out /data/backup-$(date +%F).sqlite
```

Copy the backup and the photos (`/data/blobs`, unless you use S3/R2) out of the volume on a schedule. Users can also
export their own `.panko` copy from Settings.

### Updating

```sh
git pull
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

## 2. Web app

Served by the server at `PUBLIC_URL`; nothing else to deploy. It can be installed as an app from the browser (PWA).

## 3. iOS and Mac

Requires Xcode 16+. Signing values go in `ios/Config/Local.xcconfig` (gitignored); the full table is in
[`ios/README.md`](../ios/README.md).

```sh
cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig
```

```
PANKO_BUNDLE_ID = com.example.panko      // your bundle ID
DEVELOPMENT_TEAM = ABCDE12345            // your Apple team ID
PANKO_PAID_TEAM = YES                    // paid Apple Developer team: App Group + push
// PANKO_ASSOCIATED_DOMAIN = panko.example.com   // only with a public server (Universal Links)
```

- **Free Apple team** (`PANKO_PAID_TEAM = NO`): runs on your own devices from Xcode; the profile expires after 7 days.
  Widgets use the keychain, the share extension takes links only, no push.
- **Paid team**: App Group (widgets, share photos/PDF/text/`.panko`), silent push and TestFlight.

### TestFlight

1. In [App Store Connect](https://appstoreconnect.apple.com) create an app with your `PANKO_BUNDLE_ID`. Use a
   provisional name and bundle ID if you may move the app to another team later: an app that has only been on
   TestFlight can't be transferred, and its name and bundle ID stay taken in that team.
2. Xcode → scheme **Panko** → *Any iOS Device* → Product → Archive → Distribute App → App Store Connect → Upload.
   Automatic signing registers the App Group, Push and (if set) Associated Domains capabilities.
3. In TestFlight, add testers under *Internal Testing* (members of the team, no review needed). Builds expire after
   90 days.

### Push (optional, paid team)

1. developer.apple.com → Keys → new key with *Apple Push Notifications service (APNs)*; download
   `AuthKey_<KEY_ID>.p8` (only once).
2. Put it in `deploy/secrets/` (gitignored) and uncomment the `./secrets:/secrets:ro` line in
   `deploy/docker-compose.yml`.
3. In `deploy/.env`:

   ```
   APNS_KEY_FILE=/secrets/AuthKey_<KEY_ID>.p8
   APNS_KEY_ID=<KEY_ID>
   APNS_TEAM_ID=<TEAM_ID>
   APNS_TOPIC=<PANKO_BUNDLE_ID>
   ```

4. Restart the server. Pushes are silent: closed apps sync and refresh their widgets.

### Universal Links (optional, public server only)

Set `PANKO_ASSOCIATED_DOMAIN` in `Local.xcconfig` and `APPLE_APP_ID=<TEAM_ID>.<PANKO_BUNDLE_ID>` in `deploy/.env`.
Without them, invite links open a page on the server that hands over to the app.

### Mac

The same project builds for Mac Catalyst (scheme **Panko**, destination *My Mac (Mac Catalyst)*), signed with the same
team.

## 4. Android

Requires JDK 17+ and the Android SDK.

```sh
cd android
./gradlew assembleRelease        # app/build/outputs/apk/release/app-release.apk
adb install -r app/build/outputs/apk/release/app-release.apk
```

The release build is signed with the debug key unless you add your own signing config: create a keystore and point
`signingConfigs` in `android/app/build.gradle.kts` at it through environment variables or a gitignored
`keystore.properties`, never committing the keystore or its passwords. For verified App Links set `ANDROID_PACKAGE`
and `ANDROID_CERT_SHA256` (your signing certificate) in `deploy/.env`. There is no push on Android (no Firebase); the
app syncs while open and periodically in the background.

## 5. First run

1. Open `PUBLIC_URL` in a browser and sign in with the admin account from step 1.
2. In each app: Settings → Account → server URL (`PUBLIC_URL`), then sign in.
3. Invite people from Settings → Account (or admin), or set `PANKO_OPEN_SIGNUP=true`.
