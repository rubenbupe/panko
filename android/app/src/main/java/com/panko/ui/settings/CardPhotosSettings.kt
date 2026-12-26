package com.panko.ui.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.core.Cutout
import com.panko.cutout.CutoutService
import com.panko.ui.components.LocalAppSnackbar
import com.panko.ui.components.MenuStyle
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.util.Currency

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
 * methods are disabled, with the reason, without an account or when the server doesn't offer them. Switching to one
 * asks first when covers would go to the AI as a batch: how many, the approximate cost and the month's images left.
 */
@Composable
fun CutoutMethodRow() {
    val container = rememberAppContainer()
    val service = container.cutouts
    val prefs by service.cardPrefs.collectAsState()
    val deviceAvailable by service.deviceAvailable.collectAsState()
    container.account.capabilities.collectAsState().value
    val scope = rememberCoroutineScope()
    val snackbar = LocalAppSnackbar.current
    var ask by remember { mutableStateOf<Pair<Cutout.Method, List<CutoutService.BatchItem>>?>(null) }
    var busy by remember { mutableStateOf(false) }
    val failed = stringResource(R.string.cutout_failed)

    fun save(method: Cutout.Method) = scope.launch {
        runCatching { service.setPrefs(method = method) }.onFailure { snackbar.showSnackbar(it.message ?: failed) }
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
                            if (m == prefs.method) return@selectableItem
                            scope.launch {
                                val items = if (m == Cutout.Method.DEVICE) emptyList() else service.planBatch(m)
                                if (items.isEmpty()) save(method = m) else ask = m to items
                            }
                        }
                    } else {
                        item(label, enabled = false) {}
                    }
                }
            }
        }
    }

    ask?.let { (method, items) ->
        val count = items.size
        val quota = service.quota()
        val over = quota != null && count > quota.first
        val price = service.batchPriceUsd()
        AlertDialog(
            onDismissRequest = { if (!busy) ask = null },
            title = { Text(pluralStringResource(R.plurals.cutout_batch_title, count, count)) },
            text = {
                Column {
                    Text(stringResource(R.string.cutout_batch_body))
                    if (price != null) {
                        val cost = NumberFormat.getCurrencyInstance(com.panko.i18n.AppLocale.locale()).apply {
                            currency = Currency.getInstance("USD")
                            maximumFractionDigits = 2
                        }.format(count * price)
                        Text(stringResource(R.string.cutout_batch_cost, cost), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 12.dp))
                    }
                    if (quota != null) {
                        Text(
                            if (over) stringResource(R.string.cutout_batch_over, quota.first, quota.second)
                            else stringResource(R.string.cutout_batch_quota, quota.first, quota.second),
                            color = if (over) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(top = 12.dp),
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(enabled = !busy && !over, onClick = {
                    busy = true
                    scope.launch {
                        try {
                            val accepted = service.submitBatch(items)
                            service.setPrefs(method = method)
                            snackbar.showSnackbar(com.panko.i18n.AppLocale.plural(R.plurals.cutout_batch_sent, accepted, accepted))
                        } catch (e: Exception) {
                            snackbar.showSnackbar(e.message ?: failed)
                        } finally {
                            busy = false
                            ask = null
                        }
                    }
                }) { Text(stringResource(R.string.cutout_batch_confirm)) }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { ask = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
}
