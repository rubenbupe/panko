package com.panko.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.Surface
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.ui.components.rememberAppContainer
import com.panko.app.R
import androidx.compose.ui.res.stringResource
import com.panko.ui.theme.AccentPalette
import com.panko.ui.theme.PankoTints
import com.panko.ui.theme.dynamicColorAvailable
import com.panko.ui.theme.pankoColorScheme

/**
 * Settings → "App color": seeds of the M3 scheme. Each swatch shows the tones it generates (primary,
 * secondaryContainer, tertiary). With "System colors" on the accent isn't used: this is shown and going back is offered.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccentColorScreen(onBack: () -> Unit) {
    val container = rememberAppContainer()
    val prefs = container.preferences
    val current by prefs.accent.collectAsStateWithLifecycle()
    val dynamicOn by prefs.dynamicColor.flow.collectAsStateWithLifecycle()
    val usingSystem = dynamicOn && dynamicColorAvailable
    val dark = PankoTints.isDark()
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.settings_accent)) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) } },
            )
        },
    ) { padding ->
        LazyVerticalGrid(
            columns = GridCells.Adaptive(88.dp),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxSize().padding(padding),
        ) {
            if (usingSystem) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = MaterialTheme.shapes.large) {
                        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 8.dp)) {
                            Text(stringResource(R.string.accent_using_system), style = MaterialTheme.typography.titleMedium)
                            TextButton(onClick = { prefs.dynamicColor.set(false) }, modifier = Modifier.align(Alignment.End)) {
                                Text(stringResource(R.string.accent_use_app_color))
                            }
                        }
                    }
                }
            }
            items(AccentPalette.entries) { p ->
                val selected = p.key == current && !usingSystem
                val scheme = remember(p, dark) { pankoColorScheme(p, dark) }
                Column(
                    Modifier.clip(MaterialTheme.shapes.large)
                        .selectable(selected = selected, enabled = !usingSystem, role = Role.RadioButton) { prefs.setAccent(p.key) }
                        .alpha(if (usingSystem) 0.38f else 1f)
                        .padding(vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        Modifier.size(64.dp)
                            .then(if (selected) Modifier.border(3.dp, MaterialTheme.colorScheme.primary, CircleShape).padding(6.dp) else Modifier)
                            .clip(CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        // Tonal swatch: top half the accent (primaryContainer); bottom secondaryContainer and tertiary.
                        Column(Modifier.fillMaxSize()) {
                            Box(Modifier.fillMaxWidth().weight(1f).background(scheme.primaryContainer))
                            Row(Modifier.fillMaxWidth().weight(1f)) {
                                Box(Modifier.fillMaxHeight().weight(1f).background(scheme.secondaryContainer))
                                Box(Modifier.fillMaxHeight().weight(1f).background(scheme.tertiary))
                            }
                        }
                        if (selected) {
                            Box(Modifier.size(28.dp).background(scheme.primary, CircleShape), contentAlignment = Alignment.Center) {
                                Icon(Icons.Filled.Check, stringResource(R.string.accent_selected), tint = scheme.onPrimary, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(stringResource(p.labelRes), style = MaterialTheme.typography.labelLarge, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}
