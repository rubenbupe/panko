package com.panko

import com.panko.data.uriDisplayName

import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.panko.sync.LocalNetwork
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.graphics.toArgb
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.lifecycleScope
import com.panko.app.BuildConfig
import com.panko.core.DeepLink
import com.panko.core.TextUtils
import com.panko.ui.navigation.PankoRoot
import com.panko.ui.theme.AccentPalette
import com.panko.ui.theme.PankoTheme
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val sharedUrl = MutableStateFlow<String?>(null)
    private val deepLink = MutableStateFlow<DeepLink?>(null)

    // Android 17+: request local network access if the account's sync server is on the LAN.
    private var askedLocalNetwork = false
    private val localNetworkLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) appContainer.syncEngine.requestSync(0)
        }

    private fun ensureLocalNetworkPermission() {
        if (Build.VERSION.SDK_INT < 37 || askedLocalNetwork) return
        val account = appContainer.account.state.value
        if (!account.signedIn || !LocalNetwork.isLocalUrl(account.serverUrl)) return
        if (ContextCompat.checkSelfPermission(this, LocalNetwork.PERMISSION) == PackageManager.PERMISSION_GRANTED) return
        askedLocalNetwork = true
        localNetworkLauncher.launch(LocalNetwork.PERMISSION)
    }

    /** App language (docs/I18N.md): only the language configuration, everything else from the system. */
    override fun attachBaseContext(newBase: android.content.Context) {
        super.attachBaseContext(newBase)
        applyOverrideConfiguration(com.panko.i18n.AppLocale.overrideConfiguration())
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) handleIntent(intent)
        // Re-check when signing in or switching servers.
        lifecycleScope.launch {
            appContainer.account.state.map { it.signedIn to it.serverUrl }.distinctUntilChanged().collect {
                askedLocalNetwork = false
                ensureLocalNetworkPermission()
            }
        }

        // Debug only: `--es route <route>` opens a screen; `--ez seed true` creates sample data;
        // `--es accent <key>` changes the color.
        var debugRoute: String? = null
        if (BuildConfig.DEBUG && savedInstanceState == null) {
            debugRoute = intent?.getStringExtra("route")
            intent?.getStringExtra("accent")?.let { appContainer.preferences.setAccent(it) }
            // `--es theme system|light|dark`, `--es dynamic true|false`: appearance (emulator testing).
            intent?.getStringExtra("theme")?.let { t ->
                com.panko.data.ThemeMode.entries.firstOrNull { it.name.equals(t, true) }?.let { appContainer.preferences.themeMode.set(it) }
            }
            intent?.getStringExtra("dynamic")?.let { appContainer.preferences.dynamicColor.set(it == "true") }
            // `--es pinWidget plan|shopping`: asks the launcher to pin a widget (emulator testing).
            intent?.getStringExtra("pinWidget")?.let { com.panko.widget.PankoWidgets.requestPin(this, it) }
            if (intent?.getBooleanExtra("seed", false) == true) {
                lifecycleScope.launch { DebugSeed.run(appContainer) }
            }
            // `--ez pdfSample true`: renders the sample recipe PDF to cacheDir/pdf (docs/RECIPE-PDF.md).
            if (intent?.getBooleanExtra("pdfSample", false) == true) {
                lifecycleScope.launch { DebugSeed.pdfSample(applicationContext, appContainer) }
            }
        }

        // When the language changes: widgets (their texts are set in code) in the new language.
        val tag = com.panko.i18n.AppLocale.localeTag()
        val lp = getSharedPreferences("panko_locale", MODE_PRIVATE)
        if (lp.getString("lastTag", null) != tag) {
            lp.edit().putString("lastTag", tag).apply()
            com.panko.widget.PankoWidgets.refreshPlan(applicationContext)
            lifecycleScope.launch { com.panko.widget.PankoWidgets.refreshShopping(applicationContext) }
        }
        if (Build.VERSION.SDK_INT < 33) {
            val start = com.panko.i18n.AppLocale.changes.value
            lifecycleScope.launch { com.panko.i18n.AppLocale.changes.collect { if (it != start) recreate() } }
        }

        setContent {
            val pending by sharedUrl.collectAsState()
            val link by deepLink.collectAsState()
            PankoTheme {
                // System bar icons follow the app theme (may differ from the system's).
                val darkBars = com.panko.ui.theme.isAppInDarkTheme()
                androidx.compose.runtime.SideEffect {
                    androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).apply {
                        isAppearanceLightStatusBars = !darkBars
                        isAppearanceLightNavigationBars = !darkBars
                    }
                }
                // Every web link (text links, LinkAnnotation…) opens in the in-app browser.
                val surface = androidx.compose.material3.MaterialTheme.colorScheme.surface.toArgb()
                val browser = androidx.compose.runtime.remember(surface) {
                    object : androidx.compose.ui.platform.UriHandler {
                        override fun openUri(uri: String) {
                            val scheme = runCatching { android.net.Uri.parse(uri).scheme?.lowercase() }.getOrNull()
                            if (scheme == "http" || scheme == "https") {
                                com.panko.core.InAppBrowser.open(this@MainActivity, uri, surface)
                            } else {
                                runCatching { startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uri))) }
                            }
                        }
                    }
                }
                androidx.compose.runtime.CompositionLocalProvider(androidx.compose.ui.platform.LocalUriHandler provides browser) {
                PankoRoot(
                    sharedUrl = pending,
                    onSharedUrlConsumed = { sharedUrl.value = null },
                    deepLink = link,
                    onDeepLinkConsumed = { deepLink.value = null },
                    startRoute = debugRoute,
                )
                com.panko.ui.importer.ArchiveImportHost()
                com.panko.ui.settings.InviteHost(onOpenAccount = { deepLink.value = DeepLink.Account })
                com.panko.ui.settings.VerifyEmailHost()
                com.panko.ui.settings.DeletedAccountHost()
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        ensureLocalNetworkPermission()
    }

    private fun handleIntent(intent: Intent?) {
        when (intent?.action) {
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                if (handleSharedFiles(intent)) return
                val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
                sharedUrl.value = TextUtils.extractUrl(text) ?: text.trim()
            }
            // Shortcuts, App Actions, notifications and panko://… links
            Intent.ACTION_VIEW -> {
                if (handleSharedFiles(intent)) return
                // Space invitation: https://<server>/i/pk_i_… or panko://invite/pk_i_…
                com.panko.account.AccountService.inviteToken(intent.dataString)?.let { token ->
                    val data = intent.data
                    if (data?.scheme == "https" || data?.scheme == "http") {
                        appContainer.pendingInviteServer = "${data.scheme}://${data.authority}"
                    }
                    appContainer.pendingInvite.value = token
                    return
                }
                // Email verification: https://<server>/verify-email?token=… or panko://verify-email?token=…
                com.panko.account.AccountService.verifyEmailToken(intent.dataString)?.let { token ->
                    val data = intent.data
                    val server = if (data?.scheme == "https" || data?.scheme == "http") "${data.scheme}://${data.authority}" else null
                    appContainer.pendingVerifyEmail.value = token to server
                    return
                }
                DeepLink.parse(intent.dataString)?.let { deepLink.value = it }
            }
        }
    }

    /**
     * Files shared with or opened in Panko:
     * - `.panko` files (Panko backup or recipe) → "Import file" (ImportHost);
     * - exports from other apps (`.crumb`, `.paprikarecipes`, `.melarecipes`, zip, JSON, gzip, HTML, octet-stream) →
     *   other-apps importer (format detected by content; "We don't recognize this file" if nothing matches);
     * - images and PDF → recipe draft in the editor (ImportHost).
     * false = the intent carries no files (e.g. shared text/URL).
     */
    private fun handleSharedFiles(intent: Intent): Boolean {
        val uris = buildList {
            intent.data?.takeIf { it.scheme == "content" || it.scheme == "file" }?.let(::add)
            if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
                androidx.core.content.IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, android.net.Uri::class.java)?.let(::addAll)
            } else {
                androidx.core.content.IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, android.net.Uri::class.java)?.let(::add)
            }
        }.distinct()
        if (uris.isEmpty()) return false
        val action = intent.action
        val intentType = intent.type
        // Name and MIME type are queried from the provider (may be slow): off the main thread to avoid an ANR.
        appContainer.appScope.launch(kotlinx.coroutines.Dispatchers.IO) {
            val archives = mutableListOf<android.net.Uri>()
            val images = mutableListOf<android.net.Uri>()
            var pdf: android.net.Uri? = null
            var panko: android.net.Uri? = null
            for (uri in uris) {
                val name = uriDisplayName(uri)?.lowercase() ?: ""
                val type = (runCatching { contentResolver.getType(uri) }.getOrNull() ?: intentType ?: "").lowercase()
                when {
                    name.endsWith(".panko") -> if (panko == null) panko = uri
                    type.startsWith("image/") -> images += uri
                    type == "application/pdf" || name.endsWith(".pdf") -> if (pdf == null) pdf = uri
                    com.panko.data.ArchiveImportService.accepts(name, type) -> archives += uri
                }
            }
            android.util.Log.i("PankoShare", "$action: ${archives.size} files from other apps, ${images.size} images, pdf=${pdf != null}")
            if (archives.isNotEmpty()) appContainer.archiveImport.start(archives)
            when {
                panko != null -> appContainer.sharedMedia.value = com.panko.data.SharedMedia.PankoFile(panko!!)
                images.isNotEmpty() -> appContainer.sharedMedia.value = com.panko.data.SharedMedia.Images(images)
                pdf != null -> appContainer.sharedMedia.value = com.panko.data.SharedMedia.Pdf(pdf!!)
            }
        }
        return true
    }
}
