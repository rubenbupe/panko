package com.panko.data

import android.util.Log
import com.panko.account.AccountCardDesign
import com.panko.account.AccountService
import com.panko.core.CardDesign
import com.panko.core.StoredCardDesign
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * The library cards' design (docs/ARCHITECTURE.md §4.7; web `state/cardDesign.ts`, iOS `CardDesignStore`): the
 * account's (`User.cardDesign`) when signed in, else this device's. Every change is uploaded with `PATCH /v1/me`; the
 * local copy ([AppPreferences.cardDesign], the same JSON as the web and iOS) always mirrors what's shown, so signing out
 * or an older server keeps it. A device whose account has no design yet uploads the one it has; a change that couldn't
 * be uploaded (offline) is kept and sent before the account's copy is adopted again. With "Use these settings only on
 * this device" ([AppPreferences.cardsDeviceOnly]) the account's design is neither shown nor written.
 */
class CardDesignStore(
    private val prefs: AppPreferences,
    private val account: AccountService,
    private val scope: CoroutineScope,
) {
    private val _stored = MutableStateFlow(prefs.cardDesign.value)

    /** What the cards show. */
    val stored: StateFlow<StoredCardDesign> = _stored.asStateFlow()

    private var sending = false
    private var edits = 0

    fun start() {
        scope.launch {
            // sign in or out, `GET /v1/me` (also on the SSE `me` event), a `PATCH` answer, the switch, a reset
            combine(account.state, prefs.cardDesign.flow, prefs.cardsDeviceOnly.flow) { _, _, _ -> }
                .collect { synchronized(this@CardDesignStore) { upload(); refresh() } }
        }
        // A session kept from before the design was synced (or changed elsewhere while the app was closed): ask once.
        if (account.state.value.signedIn) scope.launch { runCatching { account.refreshMe() }.onFailure { Log.w(TAG, "refresh", it) } }
    }

    /** The account's design: absent (signed out, device-only, or a server without the field), none yet, or a value. */
    private fun accountDesign(): AccountCardDesign {
        val user = account.state.value.user ?: return AccountCardDesign.Absent
        if (prefs.cardsDeviceOnly.value) return AccountCardDesign.Absent
        return user.cardDesign
    }

    /** Shows the account's design (mirrored into the local copy) or this device's own. */
    private fun refresh() {
        val a = accountDesign()
        if (a is AccountCardDesign.Value && !prefs.cardDesignUnsent.value) {
            val next = StoredCardDesign.read(a.json)
            if (next != prefs.cardDesign.value || !prefs.hasCardDesign()) prefs.cardDesign.set(next)
            _stored.value = next
        } else {
            _stored.value = prefs.cardDesign.value
        }
    }

    /** Uploads this device's design when the account has none yet (first run), or a change it hasn't taken yet. */
    private fun upload() {
        if (sending) return
        val state = accountDesign()
        if (state is AccountCardDesign.Absent) return
        if (!prefs.cardDesignUnsent.value) {
            // first run: only a design chosen here goes up (a fresh device leaves the account alone)
            if (state !is AccountCardDesign.None || !prefs.hasCardDesign()) return
        }
        prefs.cardDesignUnsent.set(true)
        sending = true
        val at = edits
        val value = prefs.cardDesign.value.value()
        scope.launch {
            val ok = runCatching { account.uploadCardDesign(value) }
                .onFailure { Log.w(TAG, "card design upload", it) }.isSuccess
            synchronized(this@CardDesignStore) {
                if (ok && at == edits) prefs.cardDesignUnsent.set(false)
                sending = false
                if (prefs.cardDesignUnsent.value && at != edits) upload() else refresh()
            }
        }
    }

    @Synchronized
    fun set(next: StoredCardDesign) {
        if (next == _stored.value) return
        prefs.cardDesign.set(next)
        _stored.value = next
        if (accountDesign() is AccountCardDesign.Absent) return
        edits++
        prefs.cardDesignUnsent.set(true)
        upload()
    }

    fun choose(preset: CardDesign.Preset) = set(StoredCardDesign(preset))

    /** A control changed (turns the design into custom unless it still equals a preset). */
    fun edit(change: (CardDesign) -> CardDesign) = set(StoredCardDesign.edit(_stored.value.design, change))

    fun reset() = set(StoredCardDesign.DEFAULT)

    /** Before the device-only switch turns on: what's shown becomes this device's own copy (nothing changes on screen). */
    @Synchronized
    fun keepShown() {
        prefs.cardDesign.set(_stored.value)
    }

    /** After the device-only switch changed: off, the account's design is adopted (or this one uploaded if it has none). */
    @Synchronized
    fun deviceOnlyChanged() {
        prefs.cardDesignUnsent.set(false)
        if (!prefs.cardsDeviceOnly.value) upload()
        refresh()
    }

    private companion object {
        const val TAG = "PankoCardDesign"
    }
}
