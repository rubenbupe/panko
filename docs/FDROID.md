# Panko on F-Droid

F-Droid builds every app from source on its own servers and only accepts free software: no proprietary libraries and
no prebuilt binaries. Panko's Android app has a `foss` flavor for this (free software only); the APK on GitHub
releases is the `full` flavor. What differs is in [`android/README.md`](../android/README.md#flavors).

## What the `foss` build leaves out, and why

| Feature | `full` | `foss` | Why |
|---|---|---|---|
| Text from photos and scanned PDFs | ML Kit on the device, offline | the user's Panko server (`POST /v1/imports`, `kind: image` / `file`) | ML Kit text recognition is proprietary and comes from Google Play services. |
| Camera hands-free in cook mode | MediaPipe, on the device | hidden, no camera permission | MediaPipe Tasks is Apache-2.0, but the Maven artifact ships prebuilt native code and the models come from Google's storage. |

Everything else is the same code (`android/app/src/main`). In `foss`, when the server can't read the images (signed
out, offline, or a server without AI import), the photos go into the draft and a notice explains why.

### Offline OCR (Tesseract): not included yet

Tesseract (Apache-2.0) could give the `foss` build offline OCR, but not cleanly within the app's build today:
`tesseract4android` from Maven ships prebuilt `.so` files, which F-Droid doesn't accept, so it would have to be built
from source with the NDK (Tesseract, Leptonica, libpng and libjpeg as git submodules plus a CMake module), adding an
NDK toolchain to every build and several MB of native code per ABI, and the language data (`tessdata_fast`, a few MB
per language) would have to be downloaded on demand. That is a separate piece of work; the server path covers the
feature meanwhile.

## Build it locally

```sh
cd android
./gradlew :app:assembleFossRelease     # app/build/outputs/apk/foss/release/app-foss-release.apk
./gradlew :app:installFossDebug        # on the emulator / a device
./gradlew :app:dependencies --configuration fossReleaseRuntimeClasspath   # audit: no gms, firebase, mlkit, mediapipe
unzip -l app/build/outputs/apk/foss/release/app-foss-release.apk 'lib/*'  # only androidx.graphics.path's .so
```

Without `-PpankoVersionName` / `-PpankoVersionCode` the version comes from the latest `vX.Y.Z` tag
(`git fetch --tags` first in a fresh clone).

The [`android-foss.yml`](../.github/workflows/android-foss.yml) workflow does the same checks on every change to
`android/`.

To reproduce F-Droid's own build, use [fdroidserver](https://f-droid.org/docs/Installing_the_Server_and_Repo_Tools/)
with the draft recipe below in a local fdroiddata checkout (`fdroid build -v -l com.panko.app`), ideally in its
build-server VM or Docker image.

## Files in this repo

- [`android/fdroid/com.panko.app.yml`](../android/fdroid/com.panko.app.yml): draft recipe for
  [fdroiddata](https://gitlab.com/fdroid/fdroiddata) (`metadata/com.panko.app.yml`). Builds `gradle: [foss]` in
  `android/app` from the tag `vX.Y.Z`.
- [`fastlane/metadata/android/`](../fastlane/metadata/android/): store listing that F-Droid reads from the repo:
  `title.txt`, `short_description.txt` (≤ 80 characters), `full_description.txt` (≤ 4000, basic HTML),
  `changelogs/<versionCode>.txt` (≤ 500) and `images/` (`icon.png` 512×512, `phoneScreenshots/`,
  optional `featureGraphic.png` 1024×500). en-US and es-ES are there; other locales are optional.

## Submitting

1. Tag a release `vX.Y.Z` as usual. Add `fastlane/metadata/android/*/changelogs/<versionCode>.txt` for it
   (versionCode = `X*10000 + Y*100 + Z`), and screenshots in `fastlane/metadata/android/en-US/images/phoneScreenshots/`.
2. Update `versionName`, `versionCode`, `commit`, the `gradleprops` and `CurrentVersion*` in the draft recipe to that
   tag.
3. Fork [fdroiddata](https://gitlab.com/fdroid/fdroiddata) on GitLab, copy the recipe to `metadata/com.panko.app.yml`,
   and check it: `fdroid readmeta`, `fdroid lint com.panko.app`, `fdroid rewritemeta com.panko.app`,
   `fdroid checkupdates --allow-dirty com.panko.app`, `fdroid build -v -l com.panko.app`.
4. Open a merge request with the "App inclusion" template. Reviewers comment on the MR; their CI builds it too.
5. After it's merged, F-Droid builds and signs the app itself (with its own key) and publishes it after the next index
   update, usually within days. New tags matching `^v[0-9.]+$` are picked up automatically.

F-Droid signs with its own key, so the F-Droid install and the GitHub APK can't update each other: switching means
uninstalling first (export a backup before, or sync with the server). Reproducible builds would let F-Droid ship the
developer's signature instead; that is not set up.

## Known review risks

These come from F-Droid's [inclusion policy](https://f-droid.org/docs/Inclusion_Policy/) and build process:

- **Anti-features.** The draft marks `NonFreeNet`: importing from a video link reads the public page of a
  proprietary platform (TikTok, Instagram, YouTube…). Reviewers decide the final list. AI import runs on the user's
  own server, which the app talks to directly; the release build has no default server.
- **Version code.** `versionCode` is computed from the tag, not a literal in `build.gradle.kts`, so `checkupdates`
  can't read it from the source. The recipe passes it with `gradleprops`; reviewers may ask for a different
  `UpdateCheckData` / `VercodeOperation`, or for a literal version in the Gradle file.
- **Monorepo.** The repo also has the iOS, web and server code. The scanner looks at all of it; the recipe deletes
  the zip test fixtures (`scandelete: shared/vectors/import-fixtures`). Anything else it flags needs a `scanignore`
  or `scandelete` with a reason.
- **Native code.** The only `.so` in the `foss` APK is `libandroidx.graphics.path.so` from AndroidX
  (`androidx.graphics:graphics-path`, Apache-2.0, a Compose dependency), which F-Droid accepts from Google's Maven
  repository as many Compose apps do. If a reviewer objects, it can't be dropped without dropping Compose.
- **Build toolchain.** AGP 9 / compileSdk 37 must be available on F-Droid's build server; a very recent AGP can delay
  the first build until their image has it.
- **Server-dependent features.** Some features (sync, sharing, reading photos) need a Panko server. That's allowed
  because the server is free software in the same repo; the description says so.
- **Package name.** `com.panko.app` must not be taken in F-Droid already; the recipe file name is the package.
