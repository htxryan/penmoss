package app.penmoss.sync

import app.penmoss.data.NoteStore
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.NotebookApi
import java.io.IOException

/**
 * Sends the moves to Trash and the restores asked on this phone (T40 P3a, NT12, NT14, A430).
 * The web changes a note's deleted flag in its document and the tree in the WorkspaceDoc; the
 * phone never reads Yjs, so it asks the engine, as it files notes (A303, A352).
 *
 * - **Restores** go before the notes are exchanged, so the same pass reads the note back and
 *   files it where it was deleted from.
 * - **Moves to Trash** go after, once the note's own edits and its move to file have gone
 *   (`trashesDue`): delete wins, the edits are in Trash with it, and the engine records the
 *   folder this phone had it in.
 *
 * Each request is marked in flight, and tried, before it goes: Undo or Restore while it travels,
 * or after it got no answer, queues the opposite request rather than cancelling one the engine
 * may already have (both reviews of #94). Offline, an engine error, or a refusal that does not say
 * the note is gone: it is queued again, still tried, and the rest wait for the next pass. Only
 * one that says so (`noSuchNote`) drops the phone's copy.
 * Signing out keeps them.
 */
class TrashSender(private val store: NoteStore, private val api: NotebookApi) {
    suspend fun sendRestores() {
        // A pass that ended with a request in flight (the process stopped) left it marked.
        store.trash.requeueTrashInFlight()
        for (note in store.trash.restoresDue()) {
            if (!store.trash.restoreSending(note.id)) continue
            val restored = try {
                api.restoreNote(note.id)
            } catch (error: ApiException) {
                store.trash.restoreNotSent(note.id)
                when {
                    error.unauthorized -> throw error
                    // Deleted for good meanwhile: there is nothing to restore. Only when the
                    // engine says so: any other refusal waits for the next pass, as an error does.
                    error.noSuchNote -> {
                        store.trash.trashGone(note.id)
                        continue
                    }
                    else -> return
                }
            } catch (error: IOException) {
                store.trash.restoreNotSent(note.id)
                return
            }
            store.trash.restoreSent(note.id, restored.folderId, restored.restored, restored.seq)
        }
    }

    suspend fun sendTrashes() {
        for (note in store.trash.trashesDue()) {
            if (!store.trash.trashSending(note.id)) continue
            val trashed = try {
                // What the phone had seen when the move was asked, not what it has read since.
                api.trashNote(note.id, note.trashSeq)
            } catch (error: ApiException) {
                when {
                    error.unauthorized -> {
                        store.trash.trashNotSent(note.id)
                        throw error
                    }
                    // Restored on another device since this phone last saw it: that restore wins.
                    error.code == "restored_since" -> {
                        store.trash.trashRefused(note.id)
                        continue
                    }
                    // Not on the engine (deleted for good, or never there): only this copy goes.
                    // Only when the engine says so (second review of #94).
                    error.noSuchNote -> {
                        store.trash.trashGone(note.id)
                        continue
                    }
                    else -> {
                        store.trash.trashNotSent(note.id)
                        return
                    }
                }
            } catch (error: IOException) {
                store.trash.trashNotSent(note.id)
                return
            }
            store.trash.trashSent(note.id, trashed.deletedAt, trashed.seq)
        }
    }
}
