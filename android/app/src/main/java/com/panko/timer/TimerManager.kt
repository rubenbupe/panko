package com.panko.timer

import android.content.Context
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.UUID

/**
 * App-level cooking timers (recipe detail, cook mode, "Create timer").
 *
 * - State persisted in SharedPreferences ([TimerCodec]): after the process is killed the app's strip,
 *   ongoing notifications and exact alarms are rebuilt.
 * - Each timer has its ongoing notification with the system countdown and +1 min,
 *   Pause/Resume and Cancel actions ([TimerActionReceiver]); on Android 16+ promotion to Live Update is requested.
 * - The end is scheduled with AlarmManager ([TimerAlarmReceiver]): with the screen locked the process is frozen or
 *   dies and the in-memory loop would never fire. On finish: alarm notification with an insistent sound.
 */
class TimerManager(
    private val context: Context,
    private val scope: CoroutineScope,
    /** Settings → Notifications → Timers. Off: no notifications; the finish rings from the app, as without permission. */
    private val notificationsEnabled: StateFlow<Boolean> = MutableStateFlow(true),
) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val notifier = TimerNotifications(context) { notificationsEnabled.value }

    private val _timers = MutableStateFlow<List<RunningTimer>>(emptyList())
    val timers: StateFlow<List<RunningTimer>> = _timers.asStateFlow()

    private val _finished = MutableStateFlow<RunningTimer?>(null)
    /** Last finished timer not yet dismissed (the UI shows an alert). */
    val finished: StateFlow<RunningTimer?> = _finished.asStateFlow()

    private val _done = MutableStateFlow<List<RunningTimer>>(emptyList())
    /** Finished timers the app keeps showing (green card) until they're dismissed with ✕. */
    val done: StateFlow<List<RunningTimer>> = _done.asStateFlow()

    private var ticker: Job? = null
    private var ticking = false
    /** Ids already alerted in this process (the alarm and the loop don't alert twice). */
    private val finishedIds = mutableSetOf<String>()
    private var ringtone: Ringtone? = null

    init {
        restore()
        // Toggling the setting removes or reposts the running timers' notifications.
        scope.launch {
            notificationsEnabled.drop(1).collect { on ->
                _timers.value.forEach { t -> if (on) notifier.showRunning(t) else notifier.cancel(t.id) }
            }
        }
    }

    /** Restores the saved state: reschedules alarms and reposts notifications (e.g. after a force-stop). */
    private fun restore() {
        val now = System.currentTimeMillis()
        val (alive, recent) = TimerCodec.partitionOnLoad(TimerCodec.decode(prefs.getString(KEY, null)), now)
        _timers.value = alive
        persist()
        alive.forEach { t ->
            if (!t.isPaused) TimerAlarmReceiver.schedule(context, t)
            notifier.showRunning(t)
        }
        recent.forEach(::onFinished)
        if (alive.any { !it.isPaused }) ensureTicker()
    }

    private fun persist() {
        prefs.edit().putString(KEY, TimerCodec.encode(_timers.value)).apply()
    }

    @Synchronized
    private fun mutate(transform: (List<RunningTimer>) -> List<RunningTimer>) {
        _timers.value = transform(_timers.value)
        persist()
    }

    private fun find(id: String) = _timers.value.firstOrNull { it.id == id }

    fun start(label: String, seconds: Int, link: String? = null): RunningTimer {
        val t = RunningTimer.start(UUID.randomUUID().toString(), label, seconds, link = link)
        mutate { it + t }
        notifier.showRunning(t)
        TimerAlarmReceiver.schedule(context, t)
        ensureTicker()
        return t
    }

    fun cancel(id: String) {
        mutate { list -> list.filterNot { it.id == id } }
        notifier.cancel(id)
        TimerAlarmReceiver.cancel(context, id)
    }

    fun pause(id: String) = replace(id) { it.pause() }?.also { TimerAlarmReceiver.cancel(context, id) }

    fun resume(id: String) = replace(id) { it.resume() }?.also {
        TimerAlarmReceiver.schedule(context, it)
        ensureTicker()
    }

    fun togglePause(id: String) {
        val t = find(id) ?: return
        if (t.isPaused) resume(id) else pause(id)
    }

    fun addMinute(id: String) = addMinutes(id, 1)

    /** "+N min". On an already finished timer, counts N minutes again with the same label. */
    fun addMinutes(id: String, minutes: Int): RunningTimer? {
        restartIfDone(id, minutes * 60)?.let { return it }
        return replace(id) { it.addTime(minutes * 60_000L) }?.also {
            if (!it.isPaused) TimerAlarmReceiver.schedule(context, it)
        }
    }

    /** "Edit": sets the remaining time (the ring starts over). On a finished one, restarts it. */
    fun setRemaining(id: String, seconds: Int): RunningTimer? {
        if (seconds <= 0) return null
        restartIfDone(id, seconds)?.let { return it }
        return replace(id) { it.withRemaining(seconds * 1000L) }?.also {
            if (!it.isPaused) TimerAlarmReceiver.schedule(context, it)
        }
    }

    private fun restartIfDone(id: String, seconds: Int): RunningTimer? {
        val finished = _done.value.firstOrNull { it.id == id } ?: return null
        dismissFinished(id)
        return start(finished.label, seconds, finished.link)
    }

    private fun replace(id: String, transform: (RunningTimer) -> RunningTimer): RunningTimer? {
        var updated: RunningTimer? = null
        mutate { list -> list.map { if (it.id == id) transform(it).also { n -> updated = n } else it } }
        updated?.let(notifier::showRunning)
        return updated
    }

    /** Dismisses the finish alert ([id] null = the one the app shows) and silences the alarm. */
    fun dismissFinished(id: String? = null) {
        val target = id ?: _finished.value?.id
        if (target != null) notifier.cancel(target)
        if (target != null) _done.value = _done.value.filterNot { it.id == target }
        if (id == null || _finished.value?.id == id) _finished.value = null
        ringtone?.stop()
        ringtone = null
    }

    /** "+1 min" from the alarm: counts one more minute with the same label. */
    fun snooze(id: String, label: String, link: String?) {
        val previous = _finished.value?.takeIf { it.id == id }
        dismissFinished(id)
        start(previous?.label ?: label, 60, previous?.link ?: link)
    }

    /** Under the same lock as the loop exit: a start() right when the loop ends doesn't miss its tick. */
    @Synchronized
    private fun ensureTicker() {
        if (ticking) return
        ticking = true
        ticker = scope.launch {
            while (isActive) {
                val now = System.currentTimeMillis()
                val done = _timers.value.filter { it.isDone(now) }
                if (done.isNotEmpty()) {
                    mutate { list -> list.filterNot { t -> done.any { it.id == t.id } } }
                    done.forEach(::onFinished)
                }
                delay(250)
                synchronized(this@TimerManager) {
                    if (_timers.value.none { !it.isPaused }) {
                        ticking = false
                        return@launch
                    }
                }
            }
        }
    }

    /** Called by [TimerAlarmReceiver] when the alarm fires (also if the process just started). */
    fun onAlarm(id: String, label: String, totalSeconds: Int, link: String?) {
        val t = find(id) ?: RunningTimer(id, label, totalSeconds, System.currentTimeMillis(), link = link)
        if (t.isPaused) return // old alarm that never got cancelled
        mutate { list -> list.filterNot { it.id == id } }
        onFinished(t)
    }

    @Synchronized
    private fun markFinished(id: String): Boolean = finishedIds.add(id)

    private fun onFinished(t: RunningTimer) {
        if (!markFinished(t.id)) return
        TimerAlarmReceiver.cancel(context, t.id)
        _finished.value = t
        _done.value = _done.value.filterNot { it.id == t.id } + t
        val posted = notifier.showFinished(t)
        // Without notification permission, the alarm rings from the process (as before).
        if (!posted && ringtone == null) {
            ringtone = runCatching {
                val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                RingtoneManager.getRingtone(context, uri)?.also {
                    it.audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
                    it.play()
                }
            }.getOrNull()
        }
    }

    private companion object {
        const val PREFS = "panko_timers"
        const val KEY = "timers"
    }
}
