package app.penmoss.ui

import android.net.Uri
import android.view.Window
import androidx.navigation.NavHostController
import app.penmoss.NotebookGraph
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.feedback.FeedbackRoutes
import app.penmoss.feedback.FeedbackWhere
import app.penmoss.feedback.NoteExtras
import app.penmoss.feedback.WhereFacts
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Navigation and feedback actions shared across every git-notebook screen (A6, PEN-412).
 * Plain action class composed by [RootUi] so routes do not carry navigation lambdas.
 */
internal class RootNav(
    private val graph: NotebookGraph,
    val nav: NavHostController,
    /** The window feedback captures (A801). */
    private val window: Window?,
    private val screenScope: CoroutineScope,
    private val keep: (suspend CoroutineScope.() -> Unit) -> Unit,
    private val say: (Said) -> Unit,
) {
    fun openNote(id: String) = nav.open("note/$id")

    /** A link followed to a heading (T40 P7, LK3): the note opens there. */
    fun openNoteAt(id: String, heading: String?) = nav.open(noteRouteAt(id, heading))

    /** New note (T38): named here, made by the editor as its screen opens, offline too. */
    fun newNote(folder: String?) = nav.startNewNote(folder)

    /** A note from a template (PEN-363), made like New note and filled in by its page. */
    fun newNoteFromTemplate(folder: String?, templateId: String) = nav.startNewNote(folder, templateId)

    /**
     * Open Random Note (PEN-373): a note of the notebook, or of [folderId] and its subfolders,
     * picked by its engine, never the one in front.
     */
    fun openRandomNote(folderId: String? = null) {
        val front = nav.currentBackStackEntry?.takeIf { it.destination.route == NOTE_ROUTE }?.arguments?.getString("id")
        keep {
            val picked = attempt { graph.api.randomNote(except = front, folderId = folderId) }.getOrElse {
                say(Said("Couldn’t pick a note: the notebook didn’t answer.", SnackbarTone.Error))
                return@keep
            }
            val id = picked.id
            if (id != null) openNote(id)
            else say(Said(if (folderId == null) "No other note to open." else "No note in this folder yet.", SnackbarTone.Error))
        }
    }

    /** Opens Today, a calendar day or a week's note: made by the editor page, offline too (T40 P5). */
    fun openPeriodic(kind: PeriodKind, day: String?) {
        // Today and This week go to the Journal notebook (T50 G7, A827): a git one opens there.
        nav.open(periodicNoteRoute(kind.wire, day))
    }

    /** A tag's notes (T40 P6, TG2): from Tags, and from a `#tag` tapped in a note (TG5). */
    fun openTag(tag: String) = nav.open("tag/${Uri.encode(tag)}")

    /** The breadcrumb's folder (T40 P4, NT11): back to Home for the top level, else the folder, leaving the note behind as the web navigates. */
    fun openFolderFromNote(folder: String?) {
        if (folder == null) nav.popBackStack("home", false)
        else nav.navigate("folder/$folder") { popUpTo("home") }
    }

    /**
     * Send feedback (T49, D41): the screen in front and its context are captured first, then
     * the form opens over it (A801). [settle] waits for a screen closing to go first. On the
     * screens' scope: the form opens over them, so with them gone there is nothing to open.
     */
    fun openFeedback(from: String, noteId: String?, extras: NoteExtras?, panel: String?, settle: Long) {
        screenScope.launch {
            if (settle > 0) delay(settle)
            val entry = nav.currentBackStackEntry
            val pattern = entry?.destination?.route
            val args = entry?.arguments
            val folderId = if (pattern?.startsWith("folder/") == true) args?.getString("id") else noteId?.let { graph.store.placement.folderOf(it) }
            val where = WhereFacts(
                route = FeedbackWhere.route(pattern) { args?.getString(it) },
                screen = FeedbackWhere.screen(pattern),
                panel = panel,
                openedFrom = from,
                folderPath = graph.feedback.collector.folderPath(folderId),
            )
            graph.feedback.open(where, noteId, extras, window) { nav.open(FeedbackRoutes.FORM) }
        }
    }
}
