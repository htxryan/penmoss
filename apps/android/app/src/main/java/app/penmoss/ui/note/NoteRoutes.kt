package app.penmoss.ui.note

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import app.penmoss.data.BASE_KIND
import app.penmoss.data.isPluginKind
import app.penmoss.editor.PeriodicNoteRequest
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.git.NotebookTab
import app.penmoss.ui.NOTE_ROUTE
import app.penmoss.ui.PERIODIC_ROUTE
import app.penmoss.ui.RootUi
import app.penmoss.ui.bases.BaseRoute
import app.penmoss.ui.graph.graphRoute
import app.penmoss.ui.leave
import app.penmoss.ui.markNoteMade
import app.penmoss.ui.newNoteRequest
import app.penmoss.ui.noteArguments
import app.penmoss.ui.open
import app.penmoss.ui.periodicArguments
import app.penmoss.ui.periodicScreenId
import app.penmoss.ui.plugins.PluginItemRoute
import app.penmoss.ui.replaceWithNote
import app.penmoss.ui.settings.SettingsRoutes
import kotlinx.coroutines.flow.map

/** A note's screen (T32, T38), and Today, a calendar day or a week's note (T40 P5). */
internal fun NavGraphBuilder.noteRoutes(root: RootUi) {
    val graph = root.graph
    val nav = root.nav
    composable(NOTE_ROUTE, arguments = noteArguments) { entry ->
        val id = entry.arguments?.getString("id") ?: return@composable
        val create = newNoteRequest(entry)
        // A base (PEN-27) opens to its own screen; a note to the editor. A new note is a note.
        val kind by remember(id) { graph.store.editor.observeNote(id).map { it?.kind ?: "note" } }
            .collectAsState(initial = if (create != null) "note" else null)
        when (kind) {
            null -> return@composable
            BASE_KIND -> {
                BaseRoute(
                    graph,
                    id,
                    onBack = { nav.leave(entry) },
                    onOpenNote = root::openNote,
                    onTrash = {
                        nav.leave(entry)
                        root.trashNote(id)
                    },
                    onTrashNotes = root::trashNotes,
                    onCopyAgentReference = { root.copyAgentReference(id) },
                    say = root::say,
                    sayUndoable = root::sayUndoable,
                )
                return@composable
            }
        }
        // A plugin's item (PEN-296) opens to its plugin's screen.
        val itemKind = kind
        if (itemKind != null && isPluginKind(itemKind)) {
            PluginItemRoute(
                graph,
                id,
                itemKind,
                onBack = { nav.leave(entry) },
                onTrash = {
                    nav.leave(entry)
                    root.trashNote(id)
                },
                onCopyAgentReference = { root.copyAgentReference(id) },
                onOpenNote = root::openNote,
                say = root::say,
            )
            return@composable
        }
        // New note (T38): the editor makes it with this id and it is filed in the folder chosen.
        NoteRoute(
            graph,
            id,
            onBack = { nav.leave(entry) },
            onOpenNote = root::openNote,
            onOpenNoteAt = root::openNoteAt,
            onLocalGraph = { nav.open(graphRoute(id)) },
            heading = entry.arguments?.getString("heading"),
            onOpenTag = root::openTag,
            create = create,
            onMade = entry::markNoteMade,
            onSyncStorage = { nav.open(SettingsRoutes.notebook(graph.localId, NotebookTab.SYNC)) },
            // Leaves the note (its last edits are stored as it goes), then moves it to Trash.
            onTrash = {
                nav.leave(entry)
                root.trashNote(id)
            },
            focusTitle = entry.arguments?.getBoolean("focusTitle") == true,
            // The breadcrumb's folder (T40 P4, NT11).
            onOpenFolder = root::openFolderFromNote,
        )
    }
    // Today, a calendar day or a week's note (T40 P5, JR1, JR2): the editor page makes
    // it with the synced time zone and template, offline too; a note held already is
    // just opened. The screen is transient: once made, the note itself opens.
    composable(PERIODIC_ROUTE, arguments = periodicArguments) { entry ->
        val kind = PeriodKind.of(entry.arguments?.getString("kind")) ?: PeriodKind.DAILY
        val day = entry.arguments?.getString("day")
        NoteRoute(
            graph,
            periodicScreenId(kind, day),
            onBack = { nav.leave(entry) },
            onOpenNote = root::openNote,
            onOpenTag = root::openTag,
            periodic = PeriodicNoteRequest(kind, day),
            onPeriodicMade = { id ->
                if (nav.replaceWithNote(entry, id)) graph.sync.requestSync()
            },
            onOpenPeriodic = { next, date -> root.openPeriodic(next, date) },
            onSyncStorage = { nav.open(SettingsRoutes.notebook(graph.localId, NotebookTab.SYNC)) },
            onOpenFolder = root::openFolderFromNote,
        )
    }
}
