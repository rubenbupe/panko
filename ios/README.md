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
