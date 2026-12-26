package com.panko.ui.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.core.Cutout
import com.panko.ui.components.CutoutBatchDialog
import com.panko.ui.components.CutoutBatchRequest
import com.panko.ui.components.LocalAppSnackbar
import com.panko.ui.components.MenuStyle
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.launch

/**
 * Settings → Recipe cards → Card photos (docs/ARCHITECTURE.md §4.6): photo or cut-out dish (the account's, or this
 * device's with "Use these settings only on this device").
 */
@Composable
fun CardPhotosRow() {
    val container = rememberAppContainer()
    val service = container.cutouts
    val prefs by service.cardPrefs.collectAsState()
    val scope = rememberCoroutineScope()
    val snackbar = LocalAppSnackbar.current
    val failed = stringResource(R.string.cutout_failed)
    SettingsSegmentedRow(
        stringResource(R.string.settings_card_photos),
        prefs.cardPhotos,
        listOf(
            Cutout.CardPhotos.FULL to stringResource(R.string.settings_card_photos_full),
            Cutout.CardPhotos.CUTOUT to stringResource(R.string.settings_card_photos_cutout),
        ),
        { v -> scope.launch { runCatching { service.setPrefs(cardPhotos = v) }.onFailure { snackbar.showSnackbar(it.message ?: failed) } } },
        icon = Icons.Outlined.Image,
    )
}

/**
 * Settings → Recipe cards → Cutout method (docs/ARCHITECTURE.md §4.6), shown with Card photos on Cut-out dish. The AI
 * methods are disabled, with the reason, without an account or when the server doesn't offer them. Switching to AI (or
 * to device+ai where the device can't cut out, as in the foss flavor) asks first when covers would go to the AI as a
 * batch ([CutoutBatchDialog]); device+ai on a device that can is saved at once and only offers the covers the on-device
 * pass rejects. Below the method, the covers an AI method still leaves with their photo are offered again ("N covers
 * without a cutout").
 */
@Composable
fun CutoutMethodRow() {
    val container = rememberAppContainer()
    val service = container.cutouts
    val prefs by service.cardPrefs.collectAsState()
    val deviceAvailable by service.deviceAvailable.collectAsState()
    val aiLeft by service.aiLeft.collectAsState()
    container.account.capabilities.collectAsState().value
    val scope = rememberCoroutineScope()
    val snackbar = LocalAppSnackbar.current
    var request by remember { mutableStateOf<CutoutBatchRequest?>(null) }
    val failed = stringResource(R.string.cutout_failed)

    fun save(method: Cutout.Method) = scope.launch {
        runCatching { service.setPrefs(method = method) }.onFailure { snackbar.showSnackbar(it.message ?: failed) }
    }

    fun choose(method: Cutout.Method) {
        if (method == prefs.method) return
        if (!service.batchesOnSwitch(method)) {
            save(method)
            return
        }
        scope.launch {
            // The month's images left, fresh: the confirmation never offers more than that.
            runCatching { container.account.refreshCapabilities() }
            val items = service.planBatch(method)
            if (items.isEmpty()) save(method) else request = CutoutBatchRequest(items, method)
        }
    }

    /** "Cut out with AI" for the covers the current method left: the same confirmation, without a method change. */
    fun offerLeft() = scope.launch {
        runCatching { container.account.refreshCapabilities() }
        val items = service.planBatch(prefs.method)
        if (items.isNotEmpty()) request = CutoutBatchRequest(items)
    }

    val reason = service.aiReason()
    val labels = mapOf(
        Cutout.Method.DEVICE to stringResource(R.string.settings_cutout_method_device),
        Cutout.Method.DEVICE_AI to stringResource(R.string.settings_cutout_method_device_ai),
        Cutout.Method.AI to stringResource(R.string.settings_cutout_method_ai),
    )
    val notes = buildList {
        add(stringResource(R.string.settings_cutout_method_description))
        if (deviceAvailable == false) add(stringResource(R.string.settings_cutout_method_no_device))
        when (reason) {
            "signed_out" -> add(stringResource(R.string.settings_cutout_ai_signed_out))
            "ai_disabled" -> add(stringResource(R.string.settings_cutout_ai_disabled))
            null -> {}
            else -> add(stringResource(R.string.settings_cutout_ai_not_configured))
        }
    }
    var open by remember { mutableStateOf(false) }
    Box {
        SettingsNavRow(
            title = stringResource(R.string.settings_cutout_method),
            icon = Icons.Outlined.AutoAwesome,
            subtitle = notes.joinToString("\n"),
            value = labels[prefs.method],
            trailing = { Icon(Icons.Filled.ArrowDropDown, null) },
            onClick = { open = true },
        )
        Box(Modifier.align(Alignment.TopEnd).padding(end = 16.dp)) {
            PankoMenu(open, { open = false }, style = MenuStyle.Standard) {
                for ((m, label) in labels) {
                    val enabled = m == Cutout.Method.DEVICE || reason == null || m == prefs.method
                    if (enabled) {
                        selectableItem(label, selected = m == prefs.method) {
                            open = false
                            choose(m)
                        }
                    } else {
                        item(label, enabled = false) {}
                    }
                }
            }
        }
    }
    if (prefs.method != Cutout.Method.DEVICE && reason == null && aiLeft > 0) {
        SettingsDivider()
        ListItem(
            headlineContent = { Text(pluralStringResource(R.plurals.cutout_left, aiLeft, aiLeft)) },
            supportingContent = {
                Column {
                    Text(stringResource(R.string.cutout_left_description))
                    OutlinedButton(onClick = { offerLeft() }, modifier = Modifier.padding(top = 8.dp)) {
                        Text(stringResource(R.string.cutout_left_action))
                    }
                }
            },
            leadingContent = { IconTile(Icons.Outlined.PhotoLibrary) },
            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        )
    }

    CutoutBatchDialog(request) { request = null }
}
