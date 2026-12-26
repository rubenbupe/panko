package com.panko.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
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
import com.panko.i18n.AppLocale
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.util.Currency

/**
 * A batch of covers to cut out with AI, waiting for the user's confirmation (docs/ARCHITECTURE.md §4.6). [method] is the
 * method the user is switching to; null when the batch is offered for the current method (Settings row, library
 * notice).
 */
data class CutoutBatchRequest(val items: List<CutoutService.BatchItem>, val method: Cutout.Method? = null)

/** Approximate cost of sending [count] covers in a batch; null when the server sends no price. */
fun CutoutService.batchCost(count: Int): String? {
    val price = batchPriceUsd() ?: return null
    if (count <= 0) return null
    return NumberFormat.getCurrencyInstance(AppLocale.locale()).apply {
        currency = Currency.getInstance("USD")
        maximumFractionDigits = 2
    }.format(count * price)
}

/**
 * The batch confirmation: how many covers, the month's AI images left and the approximate cost. More covers than images
 * left: only the first `remaining` go ([CutoutService.splitBatch]: most recently viewed first) and the rest keep their
 * photo; none left: nothing can be sent, but a method change can still be saved ("Change method"). A method change is
 * saved before the batch is sent, so a batch the server refuses never loses it (the error is shown); Cancel keeps the
 * previous method. Keep it composed while [request] is null so the error that follows a send can show.
 */
@Composable
fun CutoutBatchDialog(request: CutoutBatchRequest?, onDismiss: () -> Unit) {
    val container = rememberAppContainer()
    val service = container.cutouts
    container.account.capabilities.collectAsState().value
    val scope = rememberCoroutineScope()
    val snackbar = LocalAppSnackbar.current
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val failed = stringResource(R.string.cutout_failed)

    error?.let { msg ->
        AlertDialog(
            onDismissRequest = { error = null },
            title = { Text(stringResource(R.string.cutout_batch_error)) },
            text = { Text(msg) },
            confirmButton = { TextButton(onClick = { error = null }) { Text(stringResource(R.string.common_ok)) } },
        )
    }

    val req = request ?: return
    val count = req.items.size
    val (send, _) = remember(req, service.quota()) { service.splitBatch(req.items) }
    val quota = service.quota()

    fun confirm() {
        busy = true
        scope.launch {
            var notice: String? = null
            try {
                if (req.method != null) {
                    try {
                        service.setPrefs(method = req.method)
                    } catch (e: Exception) {
                        notice = e.message ?: failed
                        return@launch
                    }
                }
                if (send.isEmpty()) return@launch
                try {
                    val accepted = service.submitBatch(send)
                    notice = AppLocale.plural(R.plurals.cutout_batch_sent, accepted, accepted)
                } catch (e: Exception) {
                    // The method stays saved: the covers keep their photo and are offered again.
                    error = e.message ?: failed
                }
                runCatching { container.account.refreshCapabilities() }
                service.recountAiLeft()
            } finally {
                busy = false
                onDismiss()
                // showSnackbar suspends until the snackbar goes: after the dialog is closed.
                notice?.let { snackbar.showSnackbar(it) }
            }
        }
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(pluralStringResource(R.plurals.cutout_batch_title, count, count)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.cutout_batch_body))
                if (quota != null) {
                    val (remaining, limit) = quota
                    when {
                        remaining == 0 -> Text(stringResource(R.string.cutout_batch_none, limit), color = MaterialTheme.colorScheme.error)
                        send.size < count -> Text(pluralStringResource(R.plurals.cutout_batch_some, remaining, remaining, limit, send.size, count))
                        else -> Text(pluralStringResource(R.plurals.cutout_batch_quota, remaining, remaining, limit))
                    }
                }
                service.batchCost(send.size)?.let { Text(stringResource(R.string.cutout_batch_cost, it), fontWeight = FontWeight.SemiBold) }
            }
        },
        confirmButton = {
            when {
                send.isNotEmpty() -> TextButton(enabled = !busy, onClick = ::confirm) {
                    Text(if (send.size < count) stringResource(R.string.cutout_batch_confirm_some, send.size) else stringResource(R.string.cutout_batch_confirm))
                }
                req.method != null -> TextButton(enabled = !busy, onClick = ::confirm) { Text(stringResource(R.string.cutout_batch_save_only)) }
            }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/**
 * Library notice (device+ai on a device that can cut out): the on-device pass is done and left covers it couldn't cut
 * out. Offers them to the AI as one batch, with the approximate cost; never sent on its own. Dismissed, it comes back
 * when the count changes. [onOpen] gets the batch for the host's [CutoutBatchDialog]. The count to show (0 = hidden).
 */
@Composable
fun cutoutAiOfferCount(): Int {
    val container = rememberAppContainer()
    val service = container.cutouts
    val prefs by service.cardPrefs.collectAsState()
    val n by service.aiLeft.collectAsState()
    val deviceAvailable by service.deviceAvailable.collectAsState()
    container.account.capabilities.collectAsState().value
    val dismissed by container.preferences.cutoutAiOfferDismissed.flow.collectAsState()
    val show = n > 0 && n != dismissed && prefs.cardPhotos == Cutout.CardPhotos.CUTOUT &&
        prefs.method == Cutout.Method.DEVICE_AI && deviceAvailable != false && service.aiReason() == null
    return if (show) n else 0
}

/** The notice itself, for [n] = [cutoutAiOfferCount] > 0. */
@Composable
fun CutoutAiOfferNotice(n: Int, onOpen: (CutoutBatchRequest) -> Unit, modifier: Modifier = Modifier) {
    val container = rememberAppContainer()
    val service = container.cutouts
    val scope = rememberCoroutineScope()
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.large,
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(start = 16.dp, top = 14.dp, bottom = 14.dp, end = 4.dp), verticalAlignment = Alignment.Top) {
            Icon(Icons.Outlined.AutoAwesome, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 2.dp).size(22.dp))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    pluralStringResource(R.plurals.cutout_ai_offer, n, n),
                    style = MaterialTheme.typography.titleSmall,
                )
                service.batchCost(minOf(n, service.quota()?.first ?: n))?.let {
                    Text(stringResource(R.string.cutout_batch_cost, it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Button(onClick = {
                    scope.launch {
                        runCatching { container.account.refreshCapabilities() }
                        val items = service.planBatch(Cutout.Method.DEVICE_AI)
                        if (items.isNotEmpty()) onOpen(CutoutBatchRequest(items))
                    }
                }, modifier = Modifier.padding(top = 4.dp)) { Text(stringResource(R.string.cutout_left_action)) }
            }
            IconButton(onClick = { container.preferences.cutoutAiOfferDismissed.set(n) }) {
                Icon(Icons.Outlined.Close, stringResource(R.string.common_close))
            }
        }
    }
}
