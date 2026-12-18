package com.panko.ui.components

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.panko.app.R
import kotlin.math.roundToInt

/** Text size steps shared by cook mode and the recipe detail: 80 %…180 % in 10 % steps. */
object TextScale {
    const val MIN = 0.8f
    const val MAX = 1.8f
    const val STEP = 0.1f
    fun smaller(scale: Float) = round((scale - STEP).coerceAtLeast(MIN))
    fun larger(scale: Float) = round((scale + STEP).coerceAtMost(MAX))
    private fun round(v: Float): Float = (v * 10).roundToInt() / 10f
}

/** A− · 100 % · A+ row for a menu. */
@Composable
fun TextScaleStepper(scale: Float, onScale: (Float) -> Unit) {
    Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { onScale(TextScale.smaller(scale)) }, enabled = scale > TextScale.MIN + 0.01f) {
            Text("A−", style = MaterialTheme.typography.titleSmall)
        }
        Text(
            stringResource(R.string.cook_text_scale_percent, (scale * 100).roundToInt()),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.width(64.dp),
            textAlign = TextAlign.Center,
        )
        IconButton(onClick = { onScale(TextScale.larger(scale)) }, enabled = scale < TextScale.MAX - 0.01f) {
            Text("A+", style = MaterialTheme.typography.titleLarge)
        }
    }
}
