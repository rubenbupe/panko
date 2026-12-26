package com.panko.account

import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.net.HttpURLConnection
import kotlin.random.Random

/** `import` stream event (progress of import jobs). */
data class ImportEvent(val jobId: String, val status: String, val stage: String?, val progress: Double?)

/**
 * SSE stream `GET /v1/events` (docs/ARCHITECTURE.md §7.1), open while the app is in the foreground with a session.
 * Reconnects with exponential backoff 1 s → 60 s (±20 %), reset after 60 s connected. No Firebase: with the app closed
 * sync is done by the periodic job (SyncJobService).
 */
class EventStream(private val account: AccountService, private val scope: CoroutineScope) {
    private var job: Job? = null
    @Volatile private var conn: HttpURLConnection? = null
    private val _imports = MutableSharedFlow<ImportEvent>(extraBufferCapacity = 16)
    val imports: SharedFlow<ImportEvent> = _imports

    @Volatile var connected = false
        private set

    @Synchronized
    fun start() {
        if (job?.isActive == true) return
        job = scope.launch(Dispatchers.IO) { loop() }
    }

    @Synchronized
    fun stop() {
        job?.cancel()
        job = null
        runCatching { conn?.disconnect() }
        conn = null
        connected = false
    }

    private suspend fun loop() {
        var backoff = 1_000L
        while (scope.isActive && job?.isActive != false) {
            val client = account.client() ?: return
            val opened = System.currentTimeMillis()
            try {
                val c = client.openStream("/v1/events", "text/event-stream")
                conn = c
                connected = true
                c.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                    var event = "message"
                    val data = StringBuilder()
                    while (true) {
                        val line = reader.readLine() ?: break
                        when {
                            line.isEmpty() -> {
                                if (data.isNotEmpty()) dispatch(event, data.toString())
                                event = "message"
                                data.clear()
                            }
                            line.startsWith(":") -> Unit // ping
                            line.startsWith("event:") -> event = line.substring(6).trim()
                            line.startsWith("data:") -> {
                                if (data.isNotEmpty()) data.append('\n')
                                data.append(line.substring(5).trimStart())
                            }
                        }
                    }
                }
            } catch (e: ApiException) {
                if (e.status == 401) {
                    account.handleRevoked()
                    return
                }
                Log.w(TAG, "sse ${e.code}")
            } catch (e: Exception) {
                if (job?.isActive == false) return
                Log.i(TAG, "sse dropped: ${e.javaClass.simpleName}")
            } finally {
                connected = false
                runCatching { conn?.disconnect() }
                conn = null
            }
            if (System.currentTimeMillis() - opened > 60_000) backoff = 1_000L
            val jitter = 1.0 + (Random.nextDouble() * 0.4 - 0.2)
            delay((backoff * jitter).toLong())
            backoff = minOf(backoff * 2, 60_000L)
        }
    }

    private suspend fun dispatch(event: String, data: String) {
        val json = runCatching { ApiJson.parseToJsonElement(data).jsonObject }.getOrNull() ?: JsonObject(emptyMap())
        val sync = account.sync
        when (event) {
            "hello" -> {
                // Sync the spaces with seq > cursor or a different epoch (or all of them, if the list changed).
                sync.requestSync(300)
                if (json["spaces"]?.jsonArray?.size != null) runCatching { account.refreshSpaces() }
            }
            "space" -> {
                val seq = json["seq"]?.jsonPrimitive?.longOrNull ?: 0
                val spaceId = json["spaceId"]?.jsonPrimitive?.contentOrNull
                val cursor = spaceId?.let { account.cursorOf(it) } ?: -1
                if (seq > cursor) sync.requestSync(300)
            }
            "spaces" -> { runCatching { account.refreshSpaces() }; sync.requestSync(300) }
            "capabilities" -> runCatching { account.refreshCapabilities() }
            // The account's settings changed on another device (card style, cutout method…).
            "me" -> runCatching { account.refreshMe() }
            "import" -> {
                val id = json["jobId"]?.jsonPrimitive?.contentOrNull ?: return
                _imports.tryEmit(
                    ImportEvent(
                        id, json["status"]?.jsonPrimitive?.contentOrNull ?: "", json["stage"]?.jsonPrimitive?.contentOrNull,
                        json["progress"]?.jsonPrimitive?.contentOrNull?.toDoubleOrNull(),
                    ),
                )
            }
            "revoked" -> account.handleRevoked()
        }
    }

    companion object {
        private const val TAG = "PankoEvents"
    }
}
