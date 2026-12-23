package app.penmoss.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.flow

/** How soon a list over the whole notes table is read again after the table changes. */
const val LIST_REREAD_MS = 250L

/** How many times a read's own time the pause after it lasts, at the least. */
const val LIST_PAUSE_PER_READ = 4

/** How many times over the pause doubles while the tables keep changing: up to 2 s from 250 ms. */
private const val MAX_DOUBLINGS = 3

/** A change met this soon after a pause was there before it ended. */
private const val WAITING_NS = 20_000_000L

/**
 * [read] now, and again when [tables] change, at most once every [every] ms (PEN-292): a sync
 * writing a notebook of 10,000 notes, batch after batch, had Room read every such list again
 * after each batch, and those reads took most of the phone's time while the sync ran. Changes
 * during a read or the pause after it are read together, once. A slow read pauses longer, four
 * times its own time: the 10,000-row list still took 13% of Room's time while a first sync ran
 * with a pause of 250 ms (PEN-298). While changes keep coming the pause doubles too ([ReadPace]).
 */
fun <T> PenmossDatabase.throttled(vararg tables: String, every: Long = LIST_REREAD_MS, read: suspend () -> T): Flow<T> {
    val changes = invalidationTracker.createFlow(*tables, emitInitialState = true).conflate()
    return flow {
        val pace = ReadPace(every)
        var pauseEnded: Long? = null
        changes.collect {
            val started = System.nanoTime()
            val waiting = pauseEnded?.let { ended -> started - ended < WAITING_NS } ?: false
            val value = read()
            val took = (System.nanoTime() - started) / 1_000_000
            emit(value)
            delay(pace.pause(took, waiting))
            pauseEnded = System.nanoTime()
        }
    }
}

/**
 * How long to leave a list after reading it. A change that was already waiting when the last pause
 * ended means many are coming, as in a first sync: each pause is then twice the last, up to eight
 * times [every]. The first change after a quiet pause is read at once, and the next pause is short
 * again. Seven lists read four times a second took about 40% of Room's time in a first sync.
 */
internal class ReadPace(private val every: Long) {
    private var doublings = 0

    fun pause(readMs: Long, waiting: Boolean): Long {
        doublings = if (waiting) minOf(doublings + 1, MAX_DOUBLINGS) else 0
        return maxOf(every shl doublings, readMs * LIST_PAUSE_PER_READ)
    }
}
