package com.panko.data

import android.content.Context
import com.panko.core.CookSession
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Active cook session, persisted in SharedPreferences: survives process death and is observed
 * at the same time by the cook screen and the "recipe in progress" notification (whose buttons also modify it).
 */
class CookSessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("panko_cook", Context.MODE_PRIVATE)
    private val _session = MutableStateFlow(CookSession.decode(prefs.getString(KEY, null)))
    /** null = not cooking. */
    val session: StateFlow<CookSession?> = _session.asStateFlow()

    private val _history = MutableStateFlow(prefs.getString(KEY_HISTORY, null).orEmpty().split(',').filter { it.isNotBlank() })
    /** Recipes cooked recently on this device (ids, most recent first; local only). */
    val recentlyCooked: StateFlow<List<String>> = _history.asStateFlow()

    private fun remember(ids: List<String>) {
        val next = (ids + _history.value).distinct().take(MAX_HISTORY)
        if (next == _history.value) return
        _history.value = next
        prefs.edit().putString(KEY_HISTORY, next.joinToString(",")).apply()
    }

    /**
     * Starts cooking [ids]. If there's already a session that includes them (coming back from the notification, a shortcut or
     * a timer) it's kept and only the first one is activated.
     */
    @Synchronized
    fun begin(ids: List<String>) {
        val wanted = ids.distinct().filter { it.isNotBlank() }
        if (wanted.isEmpty()) return
        val existing = _session.value
        val next = if (existing != null && existing.recipeIds.containsAll(wanted)) {
            existing.select(existing.recipeIds.indexOf(wanted.first()))
        } else {
            CookSession(wanted, startedAt = System.currentTimeMillis())
        }
        save(next)
        remember(wanted)
    }

    @Synchronized
    fun update(transform: (CookSession) -> CookSession) {
        val s = _session.value ?: return
        val next = transform(s)
        if (next != s) save(next.takeIf { it.recipeIds.isNotEmpty() })
    }

    @Synchronized
    fun end() = save(null)

    private fun save(s: CookSession?) {
        _session.value = s
        prefs.edit().apply { if (s == null) remove(KEY) else putString(KEY, CookSession.encode(s)) }.apply()
    }

    private companion object {
        const val KEY = "session"
        const val KEY_HISTORY = "history"
        const val MAX_HISTORY = 20
    }
}
