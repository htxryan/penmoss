package app.penmoss.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.transform

/** How soon a list over the whole notes table is read again after the table changes. */
const val LIST_REREAD_MS = 250L

/** How many times a read's own time the pause after it lasts, at the least. */
const val LIST_PAUSE_PER_READ = 4

/**
 * [read] now, and again when [tables] change, at most once every [every] ms (PEN-292): a sync
 * writing a notebook of 10,000 notes, batch after batch, had Room read every such list again
 * after each batch, and those reads took most of the phone's time while the sync ran. Changes
 * during a read or the pause after it are read together, once. A slow read pauses longer, four
 * times its own time: the 10,000-row list still took 13% of Room's time while a first sync ran
 * with a pause of 250 ms (PEN-298).
 */
fun <T> PenmossDatabase.throttled(vararg tables: String, every: Long = LIST_REREAD_MS, read: suspend () -> T): Flow<T> =
    invalidationTracker.createFlow(*tables, emitInitialState = true)
        .conflate()
        .transform {
            val started = System.nanoTime()
            val value = read()
            val took = (System.nanoTime() - started) / 1_000_000
            emit(value)
            delay(maxOf(every, took * LIST_PAUSE_PER_READ))
        }
