package app.penmoss.git

import android.content.SharedPreferences
import androidx.core.content.edit
import app.penmoss.engine.attempt
import app.penmoss.engine.git.GitNotebooks
import app.penmoss.engine.git.GitRecovery
import app.penmoss.engine.git.GitRefusal
import app.penmoss.engine.git.WithheldCopy
import java.io.OutputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Recovery notices and withheld copies for git notebooks whose engine store was cleared by
 * Android (A886): tracks per-notebook notices in preferences and coordinates export, drop, and
 * keep-and-sync actions against [RoomOldCopies].
 */
internal class GitNotebookRecovery(
    private val prefs: SharedPreferences,
    private val notebooks: GitNotebooks,
    private val io: CoroutineScope,
    private val sourceOf: (String) -> GitSource,
    private val openedSourceOf: (String) -> GitSource?,
) {
    private val recoveryMap = MutableStateFlow(readRecoveries())

    /** Notes brought back after Android cleared a notebook's engine store (A886), by local id. */
    val recoveries: StateFlow<Map<String, GitRecoveryNotice>> = recoveryMap.asStateFlow()

    private val withheldMap = MutableStateFlow<Map<String, List<WithheldView>>>(emptyMap())

    /** Copies withheld from the push (A886), by local id. */
    val withheld: StateFlow<Map<String, List<WithheldView>>> = withheldMap.asStateFlow()

    /** Reads the withheld copies of [localId] again, for Settings and Sync. */
    suspend fun readWithheld(localId: String) {
        val source = openedSourceOf(localId) ?: return
        val copies = attempt { RoomOldCopies(source.graph.database).withheld() }.getOrNull() ?: return
        val views = copies.map { WithheldView(it.noteId, it.title) }
        withheldMap.update { if (views.isEmpty()) it - localId else it + (localId to views) }
    }

    private suspend fun withheldCopy(localId: String, noteId: String): Pair<GitSource, WithheldCopy> {
        val source = sourceOf(localId)
        val copy = RoomOldCopies(source.graph.database).withheld().firstOrNull { it.noteId == noteId }
            ?: throw GitRefusal("not_found", "That copy is no longer kept on this phone.")
        return source to copy
    }

    /** Save their text (A886): every withheld copy, what was typed on it included, as markdown into [out]. */
    suspend fun saveWithheld(localId: String, out: OutputStream) {
        val source = sourceOf(localId)
        val engine = source.engine()
        val copies = RoomOldCopies(source.graph.database).withheld()
        out.write(GitRecovery(engine, RoomOldCopies(source.graph.database)).exportWithheld(copies).toByteArray(Charsets.UTF_8))
    }

    /** Delete for good of a withheld copy (A886): the owner check names it; then it is gone from the phone. */
    suspend fun dropWithheld(localId: String, noteId: String) {
        val (source, copy) = withheldCopy(localId, noteId)
        notebooks.confirmDropCopy(localId, noteId, copy.title)
        RoomOldCopies(source.graph.database).drop(noteId)
        attempt { source.opened()?.forgetCopy(noteId) }
        readWithheld(localId)
    }

    /** Keep and sync (A886): the owner check names the copy; then it goes back in the notebook and syncs. */
    suspend fun keepWithheld(localId: String, noteId: String) {
        val (source, copy) = withheldCopy(localId, noteId)
        notebooks.confirmKeepCopy(localId, noteId, copy.title)
        source.engine().keepCopy(copy)
        // The page has it whole now: Room's rows of it go, and Room lists it afresh.
        RoomOldCopies(source.graph.database).drop(noteId)
        readWithheld(localId)
        io.launch { source.syncNow() }
    }

    /** One more note brought back (A886), kept with the notebook's notice. */
    fun recovered(localId: String, title: String) =
        notice(localId) { it.copy(titles = it.titles + title, quiet = false) }

    /** The copies a pass could not bring back (A886): the notice names them, again if they changed. */
    fun unrecovered(localId: String, titles: List<String>) = notice(localId) {
        if (it.unrecovered == titles) it else it.copy(unrecovered = titles, quiet = false)
    }

    /** The person read the notice: copies still kept stay named, quietly, until something changes. */
    fun dismissRecovery(localId: String) =
        notice(localId) { if (it.unrecovered.isEmpty()) null else it.copy(titles = emptyList(), quiet = true) }

    /** Clears recovery and withheld state when a notebook is removed. */
    fun clear(localId: String) {
        notice(localId) { null }
        withheldMap.update { it - localId }
    }

    /** Save their text (A886): Room's old copies and withheld copies exported as markdown into [out]. */
    suspend fun saveUnrecovered(localId: String, out: OutputStream) {
        val source = sourceOf(localId)
        val engine = source.engine()
        val copies = RoomOldCopies(source.graph.database)
        val old = copies.before(engine.epoch ?: throw GitRefusal("not_open", "The notebook is not open."))
        val recovery = GitRecovery(engine, copies)
        out.write(recovery.export(old).toByteArray(Charsets.UTF_8))
        // And the copies kept on this phone only (A886): Remove loses them too.
        val withheld = copies.withheld()
        if (withheld.isNotEmpty()) out.write(("\n" + recovery.exportWithheld(withheld)).toByteArray(Charsets.UTF_8))
    }

    private fun readRecoveries(): Map<String, GitRecoveryNotice> =
        prefs.all.filterKeys { it.startsWith(RECOVERED) }.mapNotNull { (key, value) ->
            val notice = (value as? String)?.let { runCatching { GitRecoveryNotice.decode(it) }.getOrNull() } ?: return@mapNotNull null
            key.removePrefix(RECOVERED) to notice
        }.toMap()

    private fun notice(localId: String, change: (GitRecoveryNotice) -> GitRecoveryNotice?) {
        synchronized(recoveryMap) {
            val next = change(recoveryMap.value[localId] ?: GitRecoveryNotice(System.currentTimeMillis(), emptyList()))
            if (next == null || (next.titles.isEmpty() && next.unrecovered.isEmpty())) {
                prefs.edit { remove(RECOVERED + localId) }
                recoveryMap.update { it - localId }
            } else {
                prefs.edit { putString(RECOVERED + localId, next.encode()) }
                recoveryMap.update { it + (localId to next) }
            }
        }
    }

    companion object {
        private const val RECOVERED = "recovered."
    }
}
