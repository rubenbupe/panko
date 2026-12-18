# Panko for iOS and Mac

SwiftUI + SwiftData app (also built for Mac Catalyst) with a widget extension (`PankoWidgets`) and a share extension
(`PankoShare`). Domain logic lives in the `PankoKit` package. Requires Xcode 16 or later; minimum target iOS 17.

```sh
open ios/Panko.xcodeproj                 # run the "Panko" scheme
cd ios/PankoKit && swift test            # domain tests against shared/fixtures
```

## Signing configuration

Every signing-related value is a build setting from [`Config/Panko.xcconfig`](Config/Panko.xcconfig) (the project's
base configuration). The committed values are neutral placeholders that build on the simulator and with a free
(personal) Apple team. **Never commit real Team IDs, bundle IDs or App Group IDs**: put yours in
`Config/Local.xcconfig`, which is gitignored and included automatically when it exists.

```sh
cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig   # then edit it
```

| Setting | Default | Meaning |
|---|---|---|
| `PANKO_BUNDLE_ID` | `com.example.panko` | App bundle ID. Extensions derive from it: `.widgets`, `.share` (and `.tests`). Also `<id>.refresh` for the background task. |
| `DEVELOPMENT_TEAM` | empty | Apple team ID. Empty → choose one in Xcode or pass it to `xcodebuild`. |
| `PANKO_PAID_TEAM` | `NO` | `YES` with a paid Apple Developer team: turns on the App Group and silent push (APNs). Free personal teams can't sign App Groups, Associated Domains or Push Notifications. |
| `PANKO_APP_GROUP` | `group.$(PANKO_BUNDLE_ID)` | App Group shared by the app, widgets and share extension (only with `PANKO_PAID_TEAM = YES`). |
| `PANKO_ASSOCIATED_DOMAIN` | empty | Host for Universal Links and password autofill (`applinks:` + `webcredentials:`). Empty → no Associated Domains entitlement. Only with `PANKO_PAID_TEAM = YES`. |

The entitlements in [`Config/Entitlements`](Config/Entitlements) are chosen from these settings (`Free`, `Paid` or
`Paid-Links`, plus `Catalyst` variants); their values come from the build settings too, never from literal IDs.

What each mode gives:

- **Free team** (`PANKO_PAID_TEAM = NO`): widgets read their data from the shared keychain group
  (`$(AppIdentifierPrefix)$(PANKO_BUNDLE_ID).shared`); the share extension only takes links; invite links open through
  the server's `/i/<token>` page, which redirects to `panko://`.
- **Paid team** (`PANKO_PAID_TEAM = YES`): widgets use the App Group container; the share extension also takes photos
  (up to 10), a PDF, plain text and `.panko` files, which it leaves in the App Group (`ShareInbox`) for the app to
  import through `panko://import?file=<token>`.
- **Silent push** (paid team): the app gets `aps-environment` (`development` on Debug, `production` on Release, so
  TestFlight/App Store builds use production APNs; Mac Catalyst gets `com.apple.developer.aps-environment`) and the
  `remote-notification` background mode. After signing in it registers its device token with the server
  (`PUT /v1/me/devices/current/push`, topic = bundle ID); a push makes it sync and reload the widgets within the ~30 s
  background budget. The App ID needs the Push Notifications capability (automatic signing adds it). The server needs
  `APNS_KEY_FILE`, `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_TOPIC` (`server/README.md`). `BGAppRefreshTask` stays as the
  fallback; free builds use only that and never call `registerForRemoteNotifications()`.
- **Universal Links** (`PANKO_ASSOCIATED_DOMAIN = recipes.example.com`): `https://<domain>/i/<token>` opens the app
  directly. The server must serve the matching app ID: `APPLE_APP_ID=<TEAM_ID>.<PANKO_BUNDLE_ID>` (`server/`, `deploy/.env.example`).

The code feature-detects all of this at runtime (`PankoAppGroup` in Info.plist is empty and `PankoRemotePush` is `NO` on free builds), so the same
sources build in every mode. Changing `PANKO_BUNDLE_ID` gives a separate app with its own local data.

Development launch arguments: `-seedSampleData`, `-startTab plan|shopping|settings`, `-openRecipe <n>`.

## Releasing to TestFlight

Needs a paid Apple Developer team and `Config/Local.xcconfig` with `PANKO_BUNDLE_ID`, `DEVELOPMENT_TEAM` and
`PANKO_PAID_TEAM = YES`. The server side of push is in [`server/README.md`](../server/README.md#ios-push).

### First time

1. In [App Store Connect](https://appstoreconnect.apple.com) → Apps → `+`, create the app with your bundle ID. If you
   might move it to another team later, use a provisional name and bundle ID: an app that has only been on TestFlight
   can't be transferred, and its name and bundle ID stay taken in that team.
2. The version is `MARKETING_VERSION` in the project (all targets share it). The build number doesn't need bumping:
   App Store Connect sets it at upload (`manageAppVersionAndBuildNumber`).
3. `ITSAppUsesNonExemptEncryption = NO` is already in `Panko-Info.plist` (the app only uses HTTPS), so uploads skip
   the export-compliance question.

### Uploading by hand

From Xcode: scheme **Panko** → *Any iOS Device* → Product → Archive → Distribute App → App Store Connect → Upload.
Automatic signing registers the App Group, Push and (if set) Associated Domains capabilities. From the command line:

```sh
cd ios
xcodebuild archive -project Panko.xcodeproj -scheme Panko -configuration Release \
  -destination generic/platform=iOS -archivePath build/Panko.xcarchive -allowProvisioningUpdates
xcodebuild -exportArchive -archivePath build/Panko.xcarchive -exportOptionsPlist export.plist \
  -exportPath build/export -allowProvisioningUpdates
```

with an `export.plist` (keep it out of git) containing `method` = `app-store-connect`, `destination` = `upload`,
`teamID` = your team, `signingStyle` = `automatic` and `manageAppVersionAndBuildNumber` = `true`.

Apple processes the build in 5–30 minutes. Builds expire after 90 days.

### Testers

- **Internal** (members of your App Store Connect team, up to 100): no review, the build is available once processed.
- **External** (anyone, by email or public link): the first build of each version goes through Beta App Review (a few
  hours to a day or two). Panko works fully without an account, so mark *Sign-in required* off and say so in the
  review notes, e.g. "Works fully offline without an account; syncing needs a self-hosted server, optional." People who
  should sync need to reach your server (`server/README.md`, HTTPS).

### Automatic uploads (GitHub Actions)

[`.github/workflows/ios-testflight.yml`](../.github/workflows/ios-testflight.yml) archives and uploads on a
`macos-26` runner every two months (so a build is always valid), on each published release and by hand from the
Actions tab. It does nothing until its secrets exist, so forks are unaffected.

1. **API key.** App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → `+`, role
   **Admin**. Uploading signs with Apple's cloud-managed distribution certificate, which API keys can only use with
   that role (App Manager archives fine but fails at upload with "Cloud signing permission error"); in exchange there
   are no certificates to export or renew. A team key reaches every app of the team, so protect it as described below.
   Download the `.p8` (only possible once) and note its Key ID and the Issuer ID.
2. **Environment.** Repository → Settings → Environments → new environment `testflight`, with *Deployment branches and
   tags* limited to `main` and the tag pattern `v*`. Secrets stored there can't be read from any other branch, fork or
   pull request.
3. **Secrets** in that environment (with the GitHub CLI, the key goes straight from the file):

   ```sh
   gh secret set ASC_KEY_P8 --env testflight < AuthKey_<KEY_ID>.p8
   gh secret set ASC_KEY_ID --env testflight -b <KEY_ID>
   gh secret set ASC_ISSUER_ID --env testflight -b <ISSUER_ID>
   gh secret set IOS_TEAM_ID --env testflight -b <TEAM_ID>
   gh secret set IOS_BUNDLE_ID --env testflight -b <bundle ID>
   ```

   Optional: `IOS_APP_GROUP`, `IOS_ASSOCIATED_DOMAIN`, and `LOG_MASK` (one value per line, e.g. your team's name) to
   have those values masked as `***` if they ever reach the log.
4. **Run it** once from Actions → iOS TestFlight → Run workflow.

Logs of a public repository are public, so only one step receives the secrets (GitHub lists that step's variables as
`***`; no other step does), Xcode's output goes to files, and the workflow prints only errors and the result with your
values replaced by placeholders such as `<bundle id>` or `<team id>`. The key is written to the runner's temp folder
and deleted at the end. Also worth setting on a public
repository: Settings → Actions → General → allow only GitHub-owned and verified actions, and require approval for
workflows from all outside contributors. Keep the `.p8` in a password manager rather than on disk, use two-factor authentication
on the GitHub account (it is now the key to the key), and revoke the key in App Store Connect if it may have leaked.

### Mac

The same project builds for Mac Catalyst (scheme **Panko**, destination *My Mac (Mac Catalyst)*), signed with the same
team. It isn't uploaded by the workflow.
