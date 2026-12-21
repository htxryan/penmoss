package app.penmoss.editor

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The copies of notes that open editors may still send edits of (A309). An
 * editor holds the copy it has open, a copy it is reopening away from until
 * the page says `opened` (its last edits of the old copy come first), and the
 * copy of any edit it is still storing. Edits kept apart from a copy one holds
 * are not made into a conflict copy yet, and the base rows they build on stay,
 * so a restore's last seconds of typing land in the same copy as the rest.
 *
 * Also retains the latest plain text reported by an open editor page in memory
 * only (never persisted to Room, A1997) so Send Feedback can count it and drop
 * recent errors quoting it without a local full-text table.
 */
class OpenEditors {
    private val _held = MutableStateFlow<Map<Any, Held>>(emptyMap())
    private val plainTexts = ConcurrentHashMap<Any, Pair<String, String>>()

    /** Changes whenever an editor holds a different set of copies. */
    val held: StateFlow<Map<Any, Held>> = _held.asStateFlow()

    /** The copies (epochs, null for one with none known) one editor holds of its note. */
    data class Held(val noteId: String, val epochs: Set<String?>)

    fun set(owner: Any, noteId: String, epochs: Set<String?>) {
        if (epochs.isEmpty()) plainTexts.remove(owner)
        _held.update { current ->
            if (epochs.isEmpty()) current - owner else current + (owner to Held(noteId, epochs))
        }
    }

    fun remove(owner: Any) {
        plainTexts.remove(owner)
        _held.update { it - owner }
    }

    /** Records the open editor's latest plain text in memory for feedback counting and redaction. */
    fun setPlainText(owner: Any, noteId: String, text: String) {
        plainTexts[owner] = noteId to text
    }

    /** Clears any retained plain text for [owner] when its editor closes or crashes. */
    fun clearPlainText(owner: Any) {
        plainTexts.remove(owner)
    }

    /** The latest plain text of [noteId] if an editor currently has it open, else null. */
    fun plainText(noteId: String): String? = plainTexts.values.firstOrNull { it.first == noteId }?.second

    /** Whether an open editor may still send edits of this copy of the note. */
    fun holds(noteId: String, epoch: String?): Boolean =
        _held.value.values.any { it.noteId == noteId && epoch in it.epochs }
}
