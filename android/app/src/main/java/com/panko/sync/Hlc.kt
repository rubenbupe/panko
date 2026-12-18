package com.panko.sync

import java.security.SecureRandom

/**
 * Hybrid Logical Clock (docs/ARCHITECTURE.md §5.2; vectors shared/vectors/hlc.json).
 * Format `<wall 13 digits>-<counter 4 hex>-<node 16 hex>`; the total order is the string's lexicographic order.
 */
class Hlc(val node: String, initial: String? = null, var maxRemote: String = ZERO) {
    var wall: Long = 0
        private set
    var counter: Int = 0
        private set

    init {
        require(NODE.matches(node)) { "invalid HLC node: $node" }
        if (initial != null) {
            val p = parse(initial)
            wall = p.wall
            counter = p.counter
        }
    }

    fun current(): String = format(wall, counter, node)

    /** New HLC for a local write with physical time [pt] (ms). */
    @Synchronized
    fun now(pt: Long): String {
        var w = maxOf(wall, pt)
        val c: Int
        if (w == wall) {
            var next = counter + 1
            if (next > MAX_COUNTER) {
                w += 1
                next = 0
            }
            c = next
        } else {
            c = 0
        }
        wall = w
        counter = c
        return format(w, c, node)
    }

    /** Observes a remote HLC (doesn't increment). */
    @Synchronized
    fun observe(remote: String) {
        val r = parseOrNull(remote) ?: return
        if (r.wall > wall || (r.wall == wall && r.counter > counter)) {
            wall = r.wall
            counter = r.counter
        }
        if (remote > maxRemote) maxRemote = remote
    }

    /** After `clock_skew`: state = max((pt, 0), maxRemote) (AR §5.8). */
    @Synchronized
    fun reset(pt: Long) {
        val mr = parse(maxRemote)
        if (pt > mr.wall || (pt == mr.wall && 0 >= mr.counter)) {
            wall = pt
            counter = 0
        } else {
            wall = mr.wall
            counter = mr.counter
        }
    }

    /** Restores the persisted state. */
    @Synchronized
    fun restore(wall: Long, counter: Int) {
        this.wall = wall
        this.counter = counter
    }

    data class Parts(val wall: Long, val counter: Int, val node: String)

    companion object {
        const val ZERO = "0000000000000-0000-0000000000000000"
        private const val MAX_COUNTER = 0xffff
        private val RE = Regex("^[0-9]{13}-[0-9a-f]{4}-[0-9a-f]{16}$")
        private val NODE = Regex("^[0-9a-f]{16}$")

        fun isValid(s: String?): Boolean = s != null && RE.matches(s)

        fun parse(s: String): Parts = parseOrNull(s) ?: throw IllegalArgumentException("invalid HLC: $s")

        fun parseOrNull(s: String): Parts? {
            if (!RE.matches(s)) return null
            return Parts(s.substring(0, 13).toLong(), s.substring(14, 18).toInt(16), s.substring(19))
        }

        fun format(wall: Long, counter: Int, node: String): String =
            wall.toString().padStart(13, '0') + "-" + counter.toString(16).padStart(4, '0') + "-" + node

        fun fromMs(ms: Long, node: String): String = format(ms, 0, node)

        fun compare(a: String, b: String): Int = a.compareTo(b).coerceIn(-1, 1)

        fun wallOf(t: String): Long = t.take(13).toLongOrNull() ?: 0L

        fun randomNode(): String {
            val bytes = ByteArray(8)
            SecureRandom().nextBytes(bytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }
}
