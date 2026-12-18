import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    // AGP 9 ships built-in Kotlin support: org.jetbrains.kotlin.android is no longer applied.
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

android {
    // docs/I18N.md: values/ (es) and values-en/ must have the same keys.
    // Translations (docs/I18N.md): any gap fails `:app:lintDebug` (also TranslationResourcesTest in unit tests)
    lint {
        error += listOf("MissingTranslation", "ExtraTranslation", "MissingQuantity", "StringFormatInvalid", "StringFormatCount", "StringFormatMatches")
        abortOnError = true
    }
    namespace = "com.panko.app"
    compileSdk {
        version = release(37) {
            minorApiLevel = 2
        }
    }

    defaultConfig {
        applicationId = "com.panko.app"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.0.1"
        // PUBLIC_URL domain for the invitation App Links (`https://<host>/i/*`, the server's assetlinks.json).
        // Not decided yet: `-PpankoAppLinkHost=panko.example.com` when building.
        manifestPlaceholders["pankoAppLinkHost"] = (project.findProperty("pankoAppLinkHost") as String?) ?: "panko.example.com"
        // UI languages that ship translations (res/values-xx with strings): Settings → Language lists only these,
        // even if shared/data/languages.json has more. Spanish is res/values.
        val translated = listOf("es") + file("src/main/res").listFiles().orEmpty()
            .filter { dir -> dir.listFiles().orEmpty().any { it.name.startsWith("strings") } }
            .mapNotNull { Regex("values-([a-z]{2,3})(?:-r([A-Z]{2}))?").matchEntire(it.name) }
            .map { m -> m.groupValues[1] + m.groupValues[2].let { r -> if (r.isEmpty()) "" else "-$r" } }
            .sorted()
        buildConfigField("String", "TRANSLATED_LANGUAGES", "\"${translated.joinToString(",")}\"")
        // MediaPipe's native library is ~12–24 MB per ABI: only arm64 (every supported phone, and the emulator on Apple
        // silicon). An x86_64 emulator: `-PpankoAbis=arm64-v8a,x86_64`.
        ndk { abiFilters += ((project.findProperty("pankoAbis") as String?) ?: "arm64-v8a").split(",").map { it.trim() } }
        // Camera hands-free downloads its models from the user's server first, where the web build self-hosts them
        // under mediapipe/<version>/ (web/apps/web/mediapipe-plugin.ts): that version, read from the web app.
        val webMediapipe = Regex("\"@mediapipe/tasks-vision\":\\s*\"([^\"]+)\"")
            .find(rootProject.file("../web/apps/web/package.json").readText())?.groupValues?.get(1) ?: ""
        buildConfigField("String", "WEB_MEDIAPIPE_VERSION", "\"$webMediapipe\"")
    }

    // Per-app language (docs/I18N.md): an AAB must not split by language or English would be missing when switching in the app.
    bundle { language { enableSplit = false } }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Personal app: signed with the local debug key so it can be installed over the debug build.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
        // Native libraries compressed in the APK (MediaPipe's is ~16 MB raw, ~7 MB compressed): a much smaller download
        // for a sideloaded APK, at the cost of extracting them once at install.
        jniLibs.useLegacyPackaging = true
    }
    // Shopping-aisle dictionary (and its ODbL notice), shared with iOS and web: packaged as Java resources straight
    // from shared/data so there is a single source of truth (ShoppingCategorizer loads /aisles.json).
    sourceSets {
        getByName("main") {
            resources.srcDir("../../shared/data")
            // The MediaPipe models (shared/models) aren't packaged: data/HandsFreeModels.kt downloads them on first use.
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

composeCompiler {
    // Room entities and core/ models are immutable data classes (with List<String>): stable.
    stabilityConfigurationFiles.add(rootProject.layout.projectDirectory.file("app/compose-stability.conf"))
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.graphics)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.foundation)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.extended)
    debugImplementation(libs.compose.ui.tooling)

    implementation(libs.room.runtime)
    ksp(libs.room.compiler)

    implementation(libs.coil.compose)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)

    // System search (launcher / on-device search): recipes indexed in AppSearch platform storage (Android 12+).
    // GenericDocument schema, so no appsearch-compiler (it's a javac processor; the project only uses KSP).
    implementation(libs.androidx.appsearch)
    implementation(libs.androidx.appsearch.platform.storage)
    // On-device OCR for photo/scanned-PDF import. The Play services variant keeps the model out of the APK (~40 MB of
    // native code otherwise); Play downloads it at install (manifest meta-data) and it then works offline.
    implementation(libs.mlkit.text.recognition)
    // Camera hands-free in cook mode (ui/cook/HandsFreeCamera.kt): CameraX frames → MediaPipe hand / face landmarkers.
    implementation(libs.mediapipe.tasks.vision)
    implementation(libs.camerax.camera2)
    implementation(libs.camerax.lifecycle)

    testImplementation(libs.junit)
}
