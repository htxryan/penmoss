package app.penmoss.ui.properties

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import app.penmoss.NotebookGraph
import app.penmoss.ui.RootUi
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.leave
import app.penmoss.ui.note.EditOptionsSheet
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce

/** Properties' route (PEN-377). */
internal const val PROPERTIES_ROUTE = "properties"

/**
 * Properties' route (PEN-377): UI wired to [PropertiesModel] (PEN-412).
 */
@OptIn(FlowPreview::class)
@Composable
internal fun PropertiesRoute(graph: NotebookGraph, onBack: () -> Unit, onOpenNote: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val model = remember(graph) { PropertiesModel(graph, scope, snackbar) }

    LaunchedEffect(graph) {
        combine(graph.store.editor.observeList(), graph.store.settings.observePropertySchema()) { _, _ -> Unit }
            .debounce(RELOAD_DEBOUNCE_MS)
            .collect { model.load() }
    }

    PropertiesScreen(model.rows, onBack, onMenu = { model.menu = it }, snackbar = model.snackbar, unread = model.unread)

    model.menu?.let { row ->
        PropertyMenuSheet(
            row = row,
            onChangeType = { model.menu = null; model.typing = row },
            onShowNotes = { model.openNotes(row) },
            onEditOptions = { model.openEditOptions(row) },
            onRename = { model.menu = null; model.renaming = row },
            onDelete = { model.menu = null; model.deleting = row },
            onDismiss = { model.menu = null },
        )
    }
    model.typing?.let { row ->
        PropertyTypeSheet(
            row = row,
            onPick = { type -> model.changeType(row, type) },
            onDismiss = { model.typing = null },
        )
    }
    val notesOf = model.showing
    val notesShown = model.showingNotes
    if (notesOf != null && notesShown != null) {
        PropertyNotesSheet(
            row = notesOf,
            notes = notesShown,
            onOpen = { id -> model.showing = null; onOpenNote(id) },
            onDismiss = { model.showing = null },
        )
    }
    model.editing?.let { row ->
        EditOptionsSheet(
            name = row.name,
            notebook = graph.name,
            options = row.options,
            uses = model.uses,
            onSave = { edit -> model.saveOptions(row, edit) },
            onDismiss = { model.editing = null },
        )
    }
    model.renaming?.let { row ->
        RenamePropertyDialog(
            row = row,
            taken = model.rows.orEmpty().map { it.name }.toSet(),
            onRename = { to -> model.rename(row, to) },
            onDismiss = { model.renaming = null },
        )
    }
    model.deleting?.let { row ->
        ConfirmDialog(
            title = "Delete ${row.name}?",
            body = "Removes ${row.name} and its value from ${noteCount(row.notes)}, Trash included. The notes stay.",
            confirmLabel = "Delete Property",
            confirmEvent = "properties.delete.confirm",
            cancelEvent = "properties.delete.cancel",
            destructive = true,
            dialog = "propertiesDelete",
            confirmTag = "propertyDeleteConfirm",
            onConfirm = { model.delete(row) },
            onDismiss = { model.deleting = null },
        )
    }
}

/** What Rename…, Delete… and their Undo say: the Mac's toast's words (B3, B4). */
internal object PropertyWords {
    fun renamed(from: String, to: String, notes: Int, bases: Int, kept: Int) =
        "Renamed $from to $to in ${noteCount(notes)}" +
            (if (bases > 0) " and ${counted(bases, "base")}." else ".") +
            (if (kept > 0) " ${noteCount(kept)} already had a different $to, and kept it." else "")

    fun deleted(name: String, notes: Int) = "Deleted $name from ${noteCount(notes)}."

    fun undone(notes: Int) = "Undone: ${if (notes == 1) "1 note is" else "$notes notes are"} as they were."
}

/** As the base screen waits for a burst of changes to settle before it reads again. */
private const val RELOAD_DEBOUNCE_MS = 300L

/** Properties (PEN-377): the palette's Properties opens it. */
internal fun NavGraphBuilder.propertyRoutes(root: RootUi) {
    composable(PROPERTIES_ROUTE) { entry ->
        PropertiesRoute(root.graph, onBack = { root.nav.leave(entry) }, onOpenNote = root::openNote)
    }
}
