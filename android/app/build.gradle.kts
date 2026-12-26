import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    // AGP 9 ships built-in Kotlin support: org.jetbrains.kotlin.android is no longer applied.
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

// Default version: the latest `vX.Y.Z` tag reachable from HEAD (`git describe`, run through providers.exec so the
// configuration cache tracks it). No git or no tags (a source tarball): "0.0.0-dev" and code 1.
val gitTagVersionName: String = providers.exec {
    commandLine("git", "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*")
    isIgnoreExitValue = true
}.let { r ->
    runCatching { r.result.get().exitValue.takeIf { it == 0 }?.let { r.standardOutput.asText.get().trim().removePrefix("v") } }
        .getOrNull()?.takeIf { it.isNotEmpty() } ?: "0.0.0-dev"
}
val gitTagVersionCode: Int = Regex("""^(\d+)\.(\d+)\.(\d+)$""").matchEntire(gitTagVersionName)
    ?.destructured?.let { (x, y, z) -> x.toInt() * 10000 + y.toInt() * 100 + z.toInt() } ?: 1

android {
    // docs/I18N.md: values/ (es) and values-en/ must have the same keys.
    // Translations (docs/I18N.md): any gap fails `:app:lintFullDebug` (and lintFossDebug) (also TranslationResourcesTest in unit tests)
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
        // Overridable so a published build can use its own package (-PpankoApplicationId=…); the code namespace stays.
        applicationId = (project.findProperty("pankoApplicationId") as String?) ?: "com.panko.app"
        minSdk = 26
        targetSdk = 37
        // Release builds in CI pass the tag's version (-PpankoVersionName=0.0.8) and a growing code (-PpankoVersionCode).
        // Without them: the latest vX.Y.Z git tag and X*10000 + Y*100 + Z, as the APK workflow does.
        versionCode = (project.findProperty("pankoVersionCode") as String?)?.toInt() ?: gitTagVersionCode
        versionName = (project.findProperty("pankoVersionName") as String?) ?: gitTagVersionName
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
    }

    // Two distributions (android/README.md). `full`: the published APK, with Google ML Kit on-device OCR and MediaPipe
    // camera hands-free. `foss`: only free software built from source (what F-Droid builds, docs/FDROID.md): photo/PDF
    // text is read by the user's Panko server, and camera hands-free is left out. Flavor-specific code lives in
    // src/full and src/foss behind com.panko.flavor.Flavor; nothing in src/main references ML Kit or MediaPipe.
    flavorDimensions += "distribution"
    productFlavors {
        create("full") {
            dimension = "distribution"
            // MediaPipe's native library is ~12–24 MB per ABI: only arm64 (every supported phone, and the emulator on
            // Apple silicon). An x86_64 emulator: `-PpankoAbis=arm64-v8a,x86_64`.
            ndk { abiFilters += ((project.findProperty("pankoAbis") as String?) ?: "arm64-v8a").split(",").map { it.trim() } }
            // Camera hands-free downloads its models from the user's server first, where the web build self-hosts them
            // under mediapipe/<version>/ (web/apps/web/mediapipe-plugin.ts): that version, read from the web app.
            val webMediapipe = Regex("\"@mediapipe/tasks-vision\":\\s*\"([^\"]+)\"")
                .find(rootProject.file("../web/apps/web/package.json").readText())?.groupValues?.get(1) ?: ""
            buildConfigField("String", "WEB_MEDIAPIPE_VERSION", "\"$webMediapipe\"")
            proguardFile("proguard-full.pro")
        }
        create("foss") {
            dimension = "distribution"
        }
    }

    // Per-app language (docs/I18N.md): an AAB must not split by language or English would be missing when switching in the app.
    bundle { language { enableSplit = false } }

    // Release key for published APKs, from a properties file named by PANKO_SIGNING_PROPERTIES (storeFile,
    // storePassword, keyAlias, keyPassword; the release workflow writes it from secrets, so no secret travels in an
    // environment variable that the logs would list). Without it, release builds keep using the local debug key.
    val signing = System.getenv("PANKO_SIGNING_PROPERTIES")?.let(::file)?.takeIf { it.exists() }
        ?.let { f -> Properties().apply { f.inputStream().use(::load) } }
    signingConfigs {
        if (signing != null) {
            create("release") {
                storeFile = file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // The release key when configured (published APKs); otherwise the local debug key, so a local release build
            // installs over the debug one.
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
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
            // The MediaPipe models (shared/models) aren't packaged: the full flavor's HandsFreeModels.kt downloads them
            // on first use.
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
    // Full flavor only (proprietary or prebuilt, so not in the foss build):
    // On-device OCR for photo/scanned-PDF import. The Play services variant keeps the model out of the APK (~40 MB of
    // native code otherwise); Play downloads it at install (src/full/AndroidManifest.xml meta-data) and it then works
    // offline.
    "fullImplementation"(libs.mlkit.text.recognition)
    // On-device cutout cards (src/full/…/MlKitCutout.kt): subject segmentation, model downloaded by Play services.
    "fullImplementation"(libs.mlkit.subject.segmentation)
    // Camera hands-free in cook mode (src/full/…/MediaPipeHandsFree.kt): CameraX frames → MediaPipe hand / face
    // landmarkers.
    "fullImplementation"(libs.mediapipe.tasks.vision)
    "fullImplementation"(libs.camerax.camera2)
    "fullImplementation"(libs.camerax.lifecycle)

    testImplementation(libs.junit)
}

/** Writes res/xml/shortcuts.xml from src/main/shortcuts/shortcuts.xml with the variant's application id. */
abstract class GenerateShortcutsTask : DefaultTask() {
    @get:InputFile abstract val template: RegularFileProperty
    @get:Input abstract val applicationId: Property<String>
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun generate() {
        val dir = outputDir.get().asFile.resolve("xml").apply { mkdirs() }
        dir.resolve("shortcuts.xml").writeText(template.get().asFile.readText().replace("\${applicationId}", applicationId.get()))
    }
}

androidComponents {
    onVariants { variant ->
        val task = tasks.register<GenerateShortcutsTask>("generate${variant.name.replaceFirstChar { it.uppercase() }}Shortcuts") {
            template.set(layout.projectDirectory.file("src/main/shortcuts/shortcuts.xml"))
            applicationId.set(variant.applicationId)
        }
        variant.sources.res?.addGeneratedSourceDirectory(task, GenerateShortcutsTask::outputDir)
    }
}
