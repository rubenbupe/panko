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

The release build is signed with the debug key unless you add your own signing config: create a keystore and point
`signingConfigs` in `app/build.gradle.kts` at it through environment variables or a gitignored `keystore.properties`,
never committing the keystore or its passwords. The version is `versionName` / `versionCode` in
`app/build.gradle.kts`.

For verified App Links set `ANDROID_PACKAGE` and `ANDROID_CERT_SHA256` (your signing certificate) on the server
([`deploy/.env.example`](../deploy/.env.example)). There is no push on Android (no Firebase): the app syncs while open
and periodically in the background. The MediaPipe models for hands-free aren't in the APK; the app downloads the one
it needs on first use from your server or Google's storage (`shared/models/README.md`).
