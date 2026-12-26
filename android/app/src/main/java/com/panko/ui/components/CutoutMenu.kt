package com.panko.ui.components

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.HideImage
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.res.stringResource
import com.panko.app.R
import com.panko.core.Cutout
import com.panko.cutout.CutoutService
import com.panko.data.db.RecipeEntity
import kotlinx.coroutines.launch

/**
 * Recipe menu entries for the cut-out card (docs/ARCHITECTURE.md §4.6): "Regenerate thumbnail" ▸ method, and
 * "Discard cutout" when the cover has one. Null when cards show the full photo or the recipe has no cover.
 * The returned block adds the entries to a menu group; it gets the menu's close action.
 */
@Composable
fun rememberCutoutMenu(recipe: RecipeEntity, snackbar: SnackbarHostState): (PankoMenuGroupScope.(() -> Unit) -> Unit)? {
    val container = rememberAppContainer()
    val service = container.cutouts
    val prefs by service.cardPrefs.collectAsState()
    service.deviceAvailable.collectAsState().value
    container.account.capabilities.collectAsState().value
    val cover = recipe.imageHash
    if (prefs.cardPhotos != Cutout.CardPhotos.CUTOUT || cover == null) return null
    val scope = rememberCoroutineScope()
    val regenerate = stringResource(R.string.cutout_regenerate)
    val discard = stringResource(R.string.cutout_discard)
    val failed = stringResource(R.string.cutout_failed)
    val rejected = stringResource(R.string.cutout_rejected)
    val labels = mapOf(
        Cutout.Method.DEVICE to stringResource(R.string.cutout_method_device),
        Cutout.Method.DEVICE_AI to stringResource(R.string.cutout_method_device_ai),
        Cutout.Method.AI to stringResource(R.string.cutout_method_ai),
    )
    val methods = service.regenerateMethods()
    val hasCutout = Cutout.state(Cutout.parse(recipe.cutouts), cover) is Cutout.State.Ready
    return { close ->
        if (methods.isNotEmpty()) {
            submenu(regenerate, Icons.Outlined.AutoAwesome) {
                for (m in methods) item(labels.getValue(m)) {
                    close()
                    service.regenerateInBackground(recipe.id, m) { out ->
                        when (out) {
                            CutoutService.Outcome.REJECTED -> snackbar.showSnackbar(rejected)
                            CutoutService.Outcome.FAILED, CutoutService.Outcome.UNAVAILABLE -> snackbar.showSnackbar(failed)
                            else -> {}
                        }
                    }
                }
            }
        }
        if (hasCutout) item(discard, Icons.Outlined.HideImage) {
            close()
            scope.launch { service.discard(recipe.id) }
        }
    }
}
