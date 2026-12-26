# Panko for Android

Kotlin + Jetpack Compose + Material 3 + Room. Requires JDK 17+ and the Android SDK (compileSdk 37); Gradle 9 / AGP 9.

```sh
cd android
./gradlew testFullDebugUnitTest testFossDebugUnitTest   # domain tests against shared/fixtures
./gradlew installFullDebug                              # installs on the connected emulator/device
```

On the emulator the local server is `http://10.0.2.2:8080` (the debug build's default).

## Flavors

One `distribution` dimension with two flavors. Shared code lives in `src/main`; what differs sits behind
`com.panko.flavor.Flavor` in `src/full` and `src/foss`, so `src/main` never references ML Kit or MediaPipe.

| | `full` | `foss` |
|---|---|---|
| Who ships it | the APK on GitHub releases | F-Droid ([`docs/FDROID.md`](../docs/FDROID.md)) and anyone who wants a free-software-only build |
| Dependencies | adds Google ML Kit text recognition and subject segmentation (Play services) and MediaPipe Tasks (prebuilt native code), plus CameraX | free software only (AndroidX, Kotlin, Coil…); no Play services, ML Kit or MediaPipe |
| Text from photos and scanned PDFs | on the device (ML Kit), then the server's AI if the local text has no recipe | only the user's Panko server (`POST /v1/imports`, `kind: image` / `file`): needs a signed-in account whose server has AI import; otherwise the images go to the draft as photos with a notice |
| PDFs with a text layer (Android 15+) | read on the device | read on the device |
| Cut-out dish cards | cut out on the device (ML Kit subject segmentation, model downloaded by Play services) or by the server's AI | no on-device cutout: shows cutouts made on other devices and AI ones (made transparent with the shared flood fill) |
| Camera hands-free in cook mode | yes (front camera, MediaPipe) | hidden; no camera permission |
| ABIs | `arm64-v8a` (`-PpankoAbis=…` to add) | all |

Task names carry the flavor: `assembleFullRelease`, `assembleFossRelease`, `installFossDebug`, `lintFossDebug`,
`testFossDebugUnitTest`… Both flavors use the same application id (`com.panko.app`, overridable with
`-PpankoApplicationId`) and version properties.

## Version

`versionName` / `versionCode` come from `-PpankoVersionName=X.Y.Z -PpankoVersionCode=N` when passed (CI, F-Droid).
Otherwise they default to the latest `vX.Y.Z` git tag (`git describe --tags --abbrev=0 --match 'v[0-9]*'`) and
`X*10000 + Y*100 + Z`, the same scheme as the APK workflow. Without git or tags (e.g. a source tarball) they fall
back to `0.0.0-dev` and `1`.

## Release build

```sh
./gradlew assembleFullRelease            # app/build/outputs/apk/full/release/app-full-release.apk
adb install -r app/build/outputs/apk/full/release/app-full-release.apk
./gradlew assembleFossRelease            # app/build/outputs/apk/foss/release/app-foss-release.apk
```

The release build is signed with the debug key unless `PANKO_SIGNING_PROPERTIES` names a properties file with
`storeFile`, `storePassword`, `keyAlias` and `keyPassword`. Never commit the keystore, that file or its passwords. The
version comes from the latest git tag unless passed explicitly (see [Version](#version)).

### APK on GitHub releases

[`.github/workflows/android-apk.yml`](../.github/workflows/android-apk.yml) builds a signed `full` APK on every published
release and attaches it as `panko-X.Y.Z.apk`, so anyone can install it from the release page. The version code is
`X*10000 + Y*100 + Z`, so each release updates the previous one. It needs these repository secrets:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the release keystore, base64-encoded (`base64 -i release.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_PASSWORD` | the key password (the key's alias must be `panko`) |

Optionally set the repository variables `PANKO_ANDROID_APPLICATION_ID` (the published app's package; the default
`com.panko.app` stays for local builds, which can pass `-PpankoApplicationId=…`) and `PANKO_APP_LINK_HOST` to your server's public host for invitation App Links.
Create the keystore once (`keytool -genkeypair -keystore release.jks -alias panko -keyalg RSA -keysize 4096 -validity
10000`) and keep a backup: an APK signed with another key can't update an installed Panko. An install signed with a
different key (e.g. a local debug build) must be uninstalled before installing a release APK.

For verified App Links set `ANDROID_PACKAGE` and `ANDROID_CERT_SHA256` (your signing certificate) on the server
([`deploy/.env.example`](../deploy/.env.example)). There is no push on Android (no Firebase): the app syncs while open
and periodically in the background. The MediaPipe models for hands-free (full flavor) aren't in the APK; the app downloads
the one it needs on first use from your server or Google's storage (`shared/models/README.md`). [`.github/workflows/android-foss.yml`](../.github/workflows/android-foss.yml)
builds the `foss` flavor unsigned on pushes and pull requests touching `android/`, and fails if a Google Play
services, Firebase, ML Kit or MediaPipe artifact reaches its dependencies (nothing is published).
