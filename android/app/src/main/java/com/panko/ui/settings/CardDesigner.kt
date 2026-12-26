package com.panko.ui.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.Restore
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Slider
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.app.R
import com.panko.core.CardDesign
import com.panko.core.CardPalette
import com.panko.core.Cutout
import com.panko.ui.components.CardCaptionHidden
import com.panko.ui.components.CardSample
import com.panko.ui.components.CardSampleView
import com.panko.ui.components.CutoutOverflow
import com.panko.ui.components.cardSamplePage
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.theme.LocalAccentPalette
import com.panko.ui.theme.PankoTints
import com.panko.ui.theme.pankoColorScheme
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** A design's name (its preset, or "Custom"). */
@Composable
fun cardDesignName(preset: CardDesign.Preset?): String = stringResource(
    when (preset) {
        CardDesign.Preset.AURA -> R.string.settings_cards_preset_aura
        CardDesign.Preset.PASTEL -> R.string.settings_cards_preset_pastel
        CardDesign.Preset.PASTEL_KEYS -> R.string.settings_cards_preset_pastel_keys
        CardDesign.Preset.CLOSEUP -> R.string.settings_cards_preset_closeup
        CardDesign.Preset.STICKER -> R.string.settings_cards_preset_sticker
        CardDesign.Preset.TABLECLOTH -> R.string.settings_cards_preset_tablecloth
        CardDesign.Preset.STICKER_TABLECLOTH -> R.string.settings_cards_preset_sticker_tablecloth
        CardDesign.Preset.CLOSEUP_TABLECLOTH -> R.string.settings_cards_preset_closeup_tablecloth
        null -> R.string.settings_cards_preset_custom
    },
)

/**
 * Settings → Recipe cards (docs/ARCHITECTURE.md §4.7; web parts/CardDesigner.tsx, iOS CardDesignSettings.swift), the
 * one place for how library cards look: first Card photos (photo or cut-out dish), then a preview docked at the top, on
 * its own light or dark page, with sample dishes bundled with the app (never the user's recipes). Only with Cut-out
 * dish: the cutout method, the designs as small cards, the main controls, more options and restore. Signed in, "Use
 * these settings only on this device"; last, a footnote on where it's all saved.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CardDesignerScreen(onBack: () -> Unit) {
    val container = rememberAppContainer()
    val store = container.cardDesigns
    val stored by store.stored.collectAsStateWithLifecycle()
    val cardPrefs by container.cutouts.cardPrefs.collectAsStateWithLifecycle()
    val signedIn = container.account.state.collectAsStateWithLifecycle().value.signedIn
    val deviceOnly by container.preferences.cardsDeviceOnly.flow.collectAsStateWithLifecycle()
    val appDark = PankoTints.isDark()
    var previewDark by rememberSaveable { mutableStateOf<Boolean?>(null) }
    val dark = previewDark ?: appDark
    var more by rememberSaveable { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val d = stored.design
    val cutouts = cardPrefs.cardPhotos == Cutout.CardPhotos.CUTOUT
    // with Card photos on Photo, the preview shows the library's photo cards
    val shown = if (cutouts) d else CardDesign.PHOTO
    fun edit(change: (CardDesign) -> CardDesign) = store.edit(change)
    val restored = stringResource(R.string.settings_cards_restored)

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.settings_cards_title)) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) } },
            )
        },
    ) { padding ->
        BoxWithConstraints(Modifier.fillMaxSize().padding(padding)) {
            val wide = maxWidth >= 600.dp
            Column(Modifier.fillMaxSize()) {
                CardPhotosBar()
                Preview(shown, dark, wide) { previewDark = it }
                HorizontalDivider()
                Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.TopCenter) {
                    Column(
                        Modifier.widthIn(max = 720.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                            .padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
                    ) {
                        if (cutouts) {
                            // its messages show in this screen's snackbar host
                            androidx.compose.runtime.CompositionLocalProvider(com.panko.ui.components.LocalAppSnackbar provides snackbar) {
                                SettingsGroup { CutoutMethodRow() }
                            }
                            SettingsGroup(
                                stringResource(R.string.settings_cards_design),
                                footer = stringResource(R.string.settings_cards_description),
                                action = {
                                    // Keeps the header's height when Restore is hidden.
                                    Box(Modifier.heightIn(min = 48.dp), contentAlignment = Alignment.Center) {
                                        if (!stored.isDefault) {
                                            TextButton(onClick = {
                                                store.reset()
                                                scope.launch { snackbar.showSnackbar(restored) }
                                            }) {
                                                Icon(Icons.Outlined.Restore, null, Modifier.size(18.dp))
                                                Spacer(Modifier.size(6.dp))
                                                Text(stringResource(R.string.settings_cards_restore))
                                            }
                                        }
                                    }
                                },
                            ) {
                                val tiles = CardDesign.Preset.entries.map { it as CardDesign.Preset? } + (if (stored.preset == null) listOf(null) else emptyList())
                                val columns = if (wide) 5 else 3
                                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                    for (row in tiles.chunked(columns)) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            for (preset in row) {
                                                Box(Modifier.weight(1f)) {
                                                    PresetTile(
                                                        cardDesignName(preset), preset?.design ?: d, dark, checked = stored.preset == preset,
                                                    ) { if (preset != null) store.choose(preset) }
                                                }
                                            }
                                            repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                                        }
                                    }
                                }
                            }
                            DishSection(d, more, ::edit)
                            BackgroundSection(d, more, ::edit)
                            CardSection(d, more, ::edit)
                            SettingsGroup {
                                SettingsNavRow(
                                    stringResource(if (more) R.string.settings_cards_less else R.string.settings_cards_more),
                                    Icons.Outlined.Tune,
                                ) { more = !more }
                            }
                        }
                        // Last, in both Card photos modes: the device-only switch (signed in) and where it's saved.
                        val footnote = stringResource(if (signedIn && deviceOnly) R.string.settings_cards_footnote_device_only else R.string.settings_cards_footnote)
                        if (signedIn) {
                            SettingsGroup(footer = footnote) {
                                SettingsSwitchRow(
                                    stringResource(R.string.settings_cards_device_only), deviceOnly,
                                    { on -> container.cutouts.setDeviceOnly(on, store) },
                                    subtitle = stringResource(R.string.settings_cards_device_only_description),
                                    icon = Icons.Outlined.PhoneAndroid,
                                )
                            }
                        } else {
                            Text(
                                footnote,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Card photos (Photo | Cut-out dish) above the preview, as on iOS: the choice the preview follows. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CardPhotosBar() {
    val container = rememberAppContainer()
    val service = container.cutouts
    val prefs by service.cardPrefs.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val failed = stringResource(R.string.cutout_failed)
    val title = stringResource(R.string.settings_card_photos)
    // the title over a full-width control: the labels are long in some languages
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 4.dp)) {
        Text(title, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 4.dp, bottom = 6.dp))
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().semantics { contentDescription = title }) {
            val options = listOf(
                Cutout.CardPhotos.FULL to stringResource(R.string.settings_card_photos_full),
                Cutout.CardPhotos.CUTOUT to stringResource(R.string.settings_card_photos_cutout),
            )
            options.forEachIndexed { i, (value, label) ->
                SegmentedButton(
                    selected = prefs.cardPhotos == value,
                    onClick = {
                        if (prefs.cardPhotos != value) scope.launch {
                            runCatching { service.setPrefs(cardPhotos = value) }.onFailure { snackbar.showSnackbar(it.message ?: failed) }
                        }
                    },
                    shape = SegmentedButtonDefaults.itemShape(i, options.size),
                ) { Text(label, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis) }
            }
        }
    }
}

// ---------- Preview ----------

/**
 * Two samples on phones (as in their grid), three on wider screens, on the preview's own page. The light/dark switch has
 * its own band; the plates rise into the room below it (designed cards bring theirs; the aura card overflows its top by
 * [CutoutOverflow]).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Preview(d: CardDesign, dark: Boolean, wide: Boolean, onDark: (Boolean) -> Unit) {
    val accent = LocalAccentPalette.current
    val scheme = remember(accent, dark) { pankoColorScheme(accent, dark) }
    val label = stringResource(R.string.settings_cards_preview)
    Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), contentAlignment = Alignment.TopCenter) {
        MaterialTheme(colorScheme = scheme, shapes = MaterialTheme.shapes, typography = MaterialTheme.typography) {
            Surface(
                color = cardSamplePage(dark),
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().semantics { contentDescription = label },
            ) {
                Column {
                    val mode = stringResource(R.string.settings_cards_preview_mode)
                    Row(Modifier.fillMaxWidth().padding(8.dp), horizontalArrangement = Arrangement.End) {
                        SingleChoiceSegmentedButtonRow(Modifier.semantics { contentDescription = mode }) {
                            listOf(false to R.string.settings_theme_light, true to R.string.settings_theme_dark).forEachIndexed { i, (value, text) ->
                                SegmentedButton(
                                    selected = dark == value,
                                    onClick = { onDark(value) },
                                    shape = SegmentedButtonDefaults.itemShape(i, 2),
                                    icon = {
                                        SegmentedButtonDefaults.Icon(dark == value) {
                                            Icon(if (value) Icons.Outlined.DarkMode else Icons.Outlined.LightMode, null, Modifier.size(SegmentedButtonDefaults.IconSize))
                                        }
                                    },
                                ) { Text(stringResource(text)) }
                            }
                        }
                    }
                    Row(
                        Modifier.fillMaxWidth().padding(
                            start = 14.dp, end = 14.dp, bottom = 14.dp,
                            top = if (d.kind == CardDesign.Kind.AURA) CutoutOverflow + 4.dp else 4.dp,
                        ),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.Bottom,
                    ) {
                        for (sample in CardSample.entries.take(if (wide) 3 else 2)) {
                            Box(Modifier.weight(1f)) { CardSampleView(sample, d, dark) }
                        }
                    }
                }
            }
        }
    }
}

/** A design to pick, shown as a small card of that design (the ramen sample, at half the library size); its name under it. */
@Composable
private fun PresetTile(name: String, design: CardDesign, dark: Boolean, checked: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
            .selectable(selected = checked, role = Role.RadioButton, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(1 / 1.3f).clip(shape).background(cardSamplePage(dark))
                .border(
                    if (checked) BorderStroke(2.dp, MaterialTheme.colorScheme.primary)
                    else BorderStroke(1.dp, MaterialTheme.colorScheme.onSurface.copy(alpha = 0.12f)),
                    shape,
                ),
        ) {
            Box(
                Modifier.fillMaxSize().layout { m, c ->
                    val inner = (c.maxWidth - 16.dp.roundToPx()).coerceAtLeast(0)
                    val w2 = inner * 2
                    val p = m.measure(Constraints(minWidth = w2, maxWidth = w2))
                    layout(c.maxWidth, c.maxHeight) {
                        p.placeWithLayer((c.maxWidth - w2) / 2, c.maxHeight - 8.dp.roundToPx() - p.height) {
                            scaleX = 0.5f
                            scaleY = 0.5f
                            transformOrigin = TransformOrigin(0.5f, 1f)
                        }
                    }
                },
            ) {
                CardCaptionHidden(true) { CardSampleView(CardSample.RAMEN, design, dark) }
            }
        }
        Text(
            name,
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
            color = if (checked) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            maxLines = 2,
            modifier = Modifier.padding(top = 6.dp),
        )
    }
}

// ---------- Sections ----------

/** The group's rows with the segmented gaps between them (null rows are skipped). */
@Composable
private fun ColumnScope.Rows(vararg rows: (@Composable () -> Unit)?) {
    rows.filterNotNull().forEachIndexed { i, row ->
        if (i > 0) SettingsDivider()
        row()
    }
}

@Composable
private fun DishSection(d: CardDesign, more: Boolean, edit: ((CardDesign) -> CardDesign) -> Unit) {
    SettingsGroup(stringResource(R.string.settings_cards_section_dish)) {
        Rows(
            {
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_framing), d.framing,
                    listOf(
                        CardDesign.Framing.CENTRED to stringResource(R.string.settings_cards_framing_centred),
                        CardDesign.Framing.CLOSEUP to stringResource(R.string.settings_cards_framing_closeup),
                        CardDesign.Framing.SIDE to stringResource(R.string.settings_cards_framing_side),
                    ),
                    { v ->
                        edit { x ->
                            var y = x.copy(framing = v)
                            if (v == CardDesign.Framing.CLOSEUP && y.size < 110) y = y.copy(size = 121.0, rotation = -14.0)
                            if (v == CardDesign.Framing.CENTRED && y.size > 110) y = y.copy(size = 92.0, rotation = 0.0)
                            y
                        }
                    },
                )
            },
            { SliderRow(stringResource(R.string.settings_cards_size), if (d.kind == CardDesign.Kind.DESIGNED) d.size else 92.0, 70.0..150.0, 1.0, ::percent) { v -> edit { it.copy(size = v) } } },
            { SettingsSwitchRow(stringResource(R.string.settings_cards_pop_out), d.popOut, { v -> edit { it.copy(popOut = v) } }) },
            { SettingsSwitchRow(stringResource(R.string.settings_cards_outline), d.outline, { v -> edit { it.copy(outline = v) } }) },
            if (more && d.outline) ({
                SliderRow(stringResource(R.string.settings_cards_outline_width), d.outlineWidth, 0.5..5.0, 0.1, { "%.1f %%".format(it) }) { v -> edit { it.copy(outlineWidth = v) } }
            }) else null,
            if (more && d.outline) ({
                SwatchesRow(stringResource(R.string.settings_cards_outline_color), CardPalette.OUTLINE_COLORS, d.outlineColor) { v -> edit { it.copy(outlineColor = v) } }
            }) else null,
            {
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_shadow), d.shadow,
                    listOf(
                        CardDesign.Shadow.NONE to stringResource(R.string.settings_cards_shadow_none),
                        CardDesign.Shadow.SOFT to stringResource(R.string.settings_cards_shadow_soft),
                        CardDesign.Shadow.HARD to stringResource(R.string.settings_cards_shadow_hard),
                    ),
                    { v -> edit { it.copy(shadow = v) } },
                )
            },
            if (more && d.shadow != CardDesign.Shadow.NONE) ({
                SliderRow(stringResource(R.string.settings_cards_shadow_strength), (d.shadowStrength * 100).roundToInt().toDouble(), 0.0..100.0, 1.0, ::percent) { v -> edit { it.copy(shadowStrength = v / 100) } }
            }) else null,
            if (more) ({ SliderRow(stringResource(R.string.settings_cards_position_x), d.offsetX, -40.0..40.0, 1.0, ::plain) { v -> edit { it.copy(offsetX = v) } } }) else null,
            if (more) ({ SliderRow(stringResource(R.string.settings_cards_position_y), d.offsetY, -40.0..40.0, 1.0, ::plain) { v -> edit { it.copy(offsetY = v) } } }) else null,
            if (more) ({ SliderRow(stringResource(R.string.settings_cards_rotation), d.rotation, -45.0..45.0, 1.0, { "${it.roundToInt()}°" }) { v -> edit { it.copy(rotation = v) } } }) else null,
            if (more && d.popOut) ({ SliderRow(stringResource(R.string.settings_cards_overflow), d.overflow, 0.0..30.0, 1.0, ::percent) { v -> edit { it.copy(overflow = v) } } }) else null,
        )
    }
}

@Composable
private fun BackgroundSection(d: CardDesign, more: Boolean, edit: ((CardDesign) -> CardDesign) -> Unit) {
    SettingsGroup(stringResource(R.string.settings_cards_section_background)) {
        Rows(
            {
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_background),
                    if (d.kind == CardDesign.Kind.AURA) CardDesign.Background.AURA else d.background,
                    listOf(
                        CardDesign.Background.SOLID to stringResource(R.string.settings_cards_background_solid),
                        CardDesign.Background.GRADIENT to stringResource(R.string.settings_cards_background_gradient),
                        CardDesign.Background.AURA to stringResource(R.string.settings_cards_background_aura),
                    ),
                    { v -> edit { it.copy(background = v) } },
                )
            },
            {
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_color), d.colorSource,
                    listOf(
                        CardDesign.ColorSource.AUTO to stringResource(R.string.settings_cards_color_auto),
                        CardDesign.ColorSource.FIXED to stringResource(R.string.settings_cards_color_fixed),
                    ),
                    { v -> edit { it.copy(colorSource = v) } },
                )
            },
            if (d.colorSource == CardDesign.ColorSource.AUTO) ({
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_palette), d.palette,
                    listOf(
                        CardDesign.Palette.PASTEL to stringResource(R.string.settings_cards_palette_pastel),
                        CardDesign.Palette.NATURAL to stringResource(R.string.settings_cards_palette_natural),
                        CardDesign.Palette.VIVID to stringResource(R.string.settings_cards_palette_vivid),
                        CardDesign.Palette.NEUTRAL to stringResource(R.string.settings_cards_palette_neutral),
                    ),
                    { v -> edit { it.copy(palette = v) } },
                )
            }) else ({
                SwatchesRow(stringResource(R.string.settings_cards_color), CardPalette.FIXED_COLORS, d.fixedColor) { v -> edit { it.copy(fixedColor = v) } }
            }),
            {
                SettingsChoiceRow(
                    stringResource(R.string.settings_cards_pattern), d.pattern,
                    listOf(
                        CardDesign.Pattern.NONE to stringResource(R.string.settings_cards_pattern_none),
                        CardDesign.Pattern.TABLECLOTH to stringResource(R.string.settings_cards_pattern_tablecloth),
                        CardDesign.Pattern.STRIPES to stringResource(R.string.settings_cards_pattern_stripes),
                        CardDesign.Pattern.DOTS to stringResource(R.string.settings_cards_pattern_dots),
                        CardDesign.Pattern.GRID to stringResource(R.string.settings_cards_pattern_grid),
                    ),
                    { v -> edit { it.copy(pattern = v) } },
                )
            },
            if (more && d.pattern != CardDesign.Pattern.NONE) ({
                SliderRow(stringResource(R.string.settings_cards_pattern_scale), d.patternScale, 6.0..30.0, 1.0, ::percent) { v -> edit { it.copy(patternScale = v) } }
            }) else null,
            if (more && d.pattern != CardDesign.Pattern.NONE) ({
                SliderRow(stringResource(R.string.settings_cards_pattern_opacity), (d.patternOpacity * 100).roundToInt().toDouble(), 0.0..100.0, 1.0, ::percent) { v -> edit { it.copy(patternOpacity = v / 100) } }
            }) else null,
            if (more && d.pattern != CardDesign.Pattern.NONE) ({
                SliderRow(stringResource(R.string.settings_cards_pattern_fade), d.patternFade, 30.0..100.0, 1.0, ::percent) { v -> edit { it.copy(patternFade = v) } }
            }) else null,
            if (more) ({
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_scheme), d.scheme,
                    listOf(
                        CardDesign.Scheme.SYSTEM to stringResource(R.string.settings_theme_system),
                        CardDesign.Scheme.LIGHT to stringResource(R.string.settings_theme_light),
                        CardDesign.Scheme.DARK to stringResource(R.string.settings_theme_dark),
                    ),
                    { v -> edit { it.copy(scheme = v) } },
                )
            }) else null,
        )
    }
}

@Composable
private fun CardSection(d: CardDesign, more: Boolean, edit: ((CardDesign) -> CardDesign) -> Unit) {
    SettingsGroup(stringResource(R.string.settings_cards_section_card)) {
        Rows(
            {
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_card_style), d.cardStyle,
                    listOf(
                        CardDesign.CardStyle.FLAT to stringResource(R.string.settings_cards_card_style_flat),
                        CardDesign.CardStyle.KEY to stringResource(R.string.settings_cards_card_style_key),
                    ),
                    { v -> edit { it.copy(cardStyle = v) } },
                )
            },
            {
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_align), d.align,
                    listOf(
                        CardDesign.Align.START to stringResource(R.string.settings_cards_align_start),
                        CardDesign.Align.CENTER to stringResource(R.string.settings_cards_align_center),
                    ),
                    { v -> edit { it.copy(align = v) } },
                )
            },
            if (more) ({
                SliderRow(stringResource(R.string.settings_cards_text_size), (d.textScale * 100).roundToInt().toDouble(), 85.0..130.0, 5.0, ::percent) { v -> edit { it.copy(textScale = v / 100) } }
            }) else null,
            if (more) ({
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_text_color), d.textColor,
                    listOf(
                        CardDesign.TextColor.AUTO to stringResource(R.string.settings_cards_text_color_auto),
                        CardDesign.TextColor.LIGHT to stringResource(R.string.settings_cards_text_color_light),
                        CardDesign.TextColor.DARK to stringResource(R.string.settings_cards_text_color_dark),
                    ),
                    { v -> edit { it.copy(textColor = v) } },
                )
            }) else null,
            if (more) ({ SettingsSwitchRow(stringResource(R.string.settings_cards_show_servings), d.showServings, { v -> edit { it.copy(showServings = v) } }) }) else null,
            if (more) ({ SettingsSwitchRow(stringResource(R.string.settings_cards_show_time), d.showTime, { v -> edit { it.copy(showTime = v) } }) }) else null,
            if (more) ({ SettingsSwitchRow(stringResource(R.string.settings_cards_show_cooked), d.showCooked, { v -> edit { it.copy(showCooked = v) } }) }) else null,
            if (more) ({
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_aspect),
                    if (d.aspect == 0.8) 0.8 else if (d.aspect == 0.75) 0.75 else 1.0,
                    listOf(
                        1.0 to stringResource(R.string.settings_cards_aspect_square),
                        0.8 to stringResource(R.string.settings_cards_aspect_portrait),
                        0.75 to stringResource(R.string.settings_cards_aspect_tall),
                    ),
                    { v -> edit { it.copy(aspect = v) } },
                )
            }) else null,
            if (more) ({
                SettingsSegmentedRow(
                    stringResource(R.string.settings_cards_corners), d.corners,
                    listOf(
                        CardDesign.Corners.NONE to stringResource(R.string.settings_cards_corners_none),
                        CardDesign.Corners.SMALL to stringResource(R.string.settings_cards_corners_small),
                        CardDesign.Corners.MEDIUM to stringResource(R.string.settings_cards_corners_medium),
                        CardDesign.Corners.LARGE to stringResource(R.string.settings_cards_corners_large),
                    ),
                    { v -> edit { it.copy(corners = v) } },
                )
            }) else null,
            if (more) ({ SettingsSwitchRow(stringResource(R.string.settings_cards_border), d.border, { v -> edit { it.copy(border = v) } }) }) else null,
        )
    }
}

private fun percent(v: Double) = "${v.roundToInt()} %"
private fun plain(v: Double) = "${v.roundToInt()}"

/** A slider with its title and value; values snap to [step]. */
@Composable
private fun SliderRow(
    title: String,
    value: Double,
    range: ClosedFloatingPointRange<Double>,
    step: Double,
    format: (Double) -> String,
    onChange: (Double) -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Text(format(value), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Slider(
            value = value.toFloat(),
            onValueChange = { v ->
                val snapped = ((v / step).roundToInt() * step).coerceIn(range.start, range.endInclusive)
                // one decimal at most (0.1 steps), so presets compare equal
                val clean = (snapped * 10).roundToInt() / 10.0
                if (clean != value) onChange(clean)
            },
            valueRange = range.start.toFloat()..range.endInclusive.toFloat(),
        )
    }
}

/** A row of colour swatches; the chosen one gets a ring. */
@Composable
private fun SwatchesRow(title: String, colors: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = {
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for ((id, hex) in colors) {
                    val on = value.equals(hex, ignoreCase = true)
                    val name = swatchName(id)
                    Box(
                        Modifier.size(34.dp).clip(CircleShape)
                            .then(if (on) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, CircleShape) else Modifier)
                            .selectable(selected = on, role = Role.RadioButton) { onChange(hex) }
                            .semantics { contentDescription = name },
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            Modifier.size(26.dp).clip(CircleShape).background(com.panko.ui.components.hex(hex))
                                .border(1.dp, MaterialTheme.colorScheme.onSurface.copy(alpha = 0.15f), CircleShape),
                        )
                    }
                }
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
}

@Composable
private fun swatchName(id: String): String = stringResource(
    when (id) {
        "cream" -> R.string.settings_cards_swatch_cream
        "sand" -> R.string.settings_cards_swatch_sand
        "sage" -> R.string.settings_cards_swatch_sage
        "blush" -> R.string.settings_cards_swatch_blush
        "sky" -> R.string.settings_cards_swatch_sky
        "charcoal" -> R.string.settings_cards_swatch_charcoal
        else -> R.string.settings_cards_swatch_white
    },
)
