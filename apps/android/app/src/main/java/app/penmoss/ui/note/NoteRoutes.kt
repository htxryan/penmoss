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
                sayUndoable = root::sayUndoable,
            )
            return@composable
        }
        NoteRoute(
            graph = graph,
            noteId = id,
            nav = NoteNav(
                onBack = { nav.leave(entry) },
                onOpenNote = root::openNote,
                onOpenNoteAt = root::openNoteAt,
                onLocalGraph = { nav.open(graphRoute(id)) },
                onOpenTag = root::openTag,
                onSyncStorage = { nav.open(SettingsRoutes.notebook(graph.localId, NotebookTab.SYNC)) },
                onTrash = {
                    nav.leave(entry)
                    root.trashNote(id)
                },
                onOpenFolder = root::openFolderFromNote,
                onOpenPeriodic = root::openPeriodic,
                say = root::say,
                sayUndoable = root::sayUndoable,
            ),
            launch = NoteLaunch(
                create = create,
                onMade = entry::markNoteMade,
                focusTitle = entry.arguments?.getBoolean("focusTitle") == true,
                heading = entry.arguments?.getString("heading"),
            ),
        )
    }
    composable(PERIODIC_ROUTE, arguments = periodicArguments) { entry ->
        val kind = PeriodKind.of(entry.arguments?.getString("kind")) ?: PeriodKind.DAILY
        val day = entry.arguments?.getString("day")
        NoteRoute(
            graph = graph,
            noteId = periodicScreenId(kind, day),
            nav = NoteNav(
                onBack = { nav.leave(entry) },
                onOpenNote = root::openNote,
                onOpenNoteAt = root::openNoteAt,
                // Only until the note is made, which then opens on its own screen: nothing to trash or graph yet.
                onLocalGraph = {},
                onTrash = {},
                onOpenTag = root::openTag,
                onOpenPeriodic = root::openPeriodic,
                onSyncStorage = { nav.open(SettingsRoutes.notebook(graph.localId, NotebookTab.SYNC)) },
                onOpenFolder = root::openFolderFromNote,
                say = root::say,
                sayUndoable = root::sayUndoable,
            ),
            launch = NoteLaunch(
                periodic = PeriodicNoteRequest(kind, day),
                onPeriodicMade = { id ->
                    if (nav.replaceWithNote(entry, id)) graph.sync.requestSync()
                },
            ),
        )
    }
}
