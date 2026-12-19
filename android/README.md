# Panko for Android

Kotlin + Jetpack Compose + Material 3 + Room. Requires JDK 17+ and the Android SDK (compileSdk 37); Gradle 9 / AGP 9.

```sh
cd android
./gradlew testDebugUnitTest              # domain tests against shared/fixtures
./gradlew installDebug                   # installs on the connected emulator/device
```

On the emulator the local server is `http://10.0.2.2:8080` (the debug build's default).

## Release build

```sh
./gradlew assembleRelease                # app/build/outputs/apk/release/app-release.apk
adb install -r app/build/outputs/apk/release/app-release.apk
```

The release build is signed with the debug key unless `PANKO_SIGNING_PROPERTIES` names a properties file with
`storeFile`, `storePassword`, `keyAlias` and `keyPassword`. Never commit the keystore, that file or its passwords. The
version defaults to `versionName` / `versionCode` in `app/build.gradle.kts`; pass
`-PpankoVersionName=X.Y.Z -PpankoVersionCode=N` to override them.

### APK on GitHub releases

[`.github/workflows/android-apk.yml`](../.github/workflows/android-apk.yml) builds a signed APK on every published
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
and periodically in the background. The MediaPipe models for hands-free aren't in the APK; the app downloads the one
it needs on first use from your server or Google's storage (`shared/models/README.md`).
