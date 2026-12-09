package app.penmoss.ui.note

import app.penmoss.analytics.Analytics
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * A plug-in's block chosen in Search's actions (PEN-296 T5), the phone's palette: Search closes,
 * and the note it opened over inserts it at its caret, as the Mac's palette's `Insert: …` does.
 */
object NoteInserts {
    /** A block to insert: the note it goes in, and its slash item. */
    data class Pending(val noteId: String, val item: String)

    private val wanted = MutableStateFlow<Pending?>(null)
    val pending: StateFlow<Pending?> = wanted.asStateFlow()

    fun ask(noteId: String, item: String) {
        wanted.value = Pending(noteId, item)
    }

    /** The note took it: inserted ([ran]) or not, counted as a plug-in's command from the palette (P9). */
    fun taken(pending: Pending, ran: Boolean) {
        if (wanted.compareAndSet(pending, null)) Analytics.command("plugin.command", "palette", ran)
    }
}
