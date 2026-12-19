package app.penmoss.ui

import app.penmoss.ui.keys.LauncherAction
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The note a `penmoss://note/<id>` link asked to open (T40 P7, PL5, A476), until the screens
 * open it: held until they are ready, so a link that starts the app still lands.
 * A later link replaces one not opened yet. Opening is all a link does. A launcher shortcut's note comes
 * here too, and its New note, Today and Search wait in [action] (T40 P9, PL3, A496).
 */
class DeepLinkInbox {
    private val pending = MutableStateFlow<String?>(null)
    private val fragments = java.util.concurrent.ConcurrentHashMap<String, String>()
    private val launched = MutableStateFlow<LauncherAction?>(null)

    val note: StateFlow<String?> = pending.asStateFlow()

    /** A launcher shortcut's New note, Today or Search, until the screens act on it. */
    val action: StateFlow<LauncherAction?> = launched.asStateFlow()

    fun offer(action: LauncherAction) {
        launched.value = action
    }

    /** The screens acted on [action]; a newer one offered meanwhile stays. */
    fun acted(action: LauncherAction) {
        launched.compareAndSet(action, null)
    }

    private val returning = MutableStateFlow<app.penmoss.git.LastPlace?>(null)

    /** Where the app was left, to open at launch (A1624), until the screens go there. */
    val restore: StateFlow<app.penmoss.git.LastPlace?> = returning.asStateFlow()

    fun offer(place: app.penmoss.git.LastPlace) {
        returning.value = place
    }

    /** The screens went back to [place]. */
    fun restored(place: app.penmoss.git.LastPlace) {
        returning.compareAndSet(place, null)
    }

    fun offer(noteId: String, fragment: String? = null) {
        if (fragment != null) fragments[noteId] = fragment else fragments.remove(noteId)
        pending.value = noteId
    }

    /** Optional `#fragment` carried by the pending link for [noteId] (PEN-353). */
    fun fragmentOf(noteId: String): String? = fragments[noteId]

    /** The screens opened [noteId]; a newer link offered meanwhile stays. */
    fun opened(noteId: String) {
        fragments.remove(noteId)
        pending.compareAndSet(noteId, null)
    }
}
