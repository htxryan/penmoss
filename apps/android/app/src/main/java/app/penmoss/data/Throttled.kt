package app.penmoss.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.transform

/** How soon a list over the whole notes table is read again after the table changes. */
const val LIST_REREAD_MS = 250L

/**
 * [read] now, and again when [tables] change, at most once every [every] ms (PEN-292): a sync
 * writing a notebook of 10,000 notes, batch after batch, had Room read every such list again
 * after each batch, and those reads took most of the phone's time while the sync ran. Changes
 * during a read or the pause after it are read together, once.
 */
fun <T> PenmossDatabase.throttled(vararg tables: String, every: Long = LIST_REREAD_MS, read: suspend () -> T): Flow<T> =
    invalidationTracker.createFlow(*tables, emitInitialState = true)
        .conflate()
        .transform {
            emit(read())
            delay(every)
        }
