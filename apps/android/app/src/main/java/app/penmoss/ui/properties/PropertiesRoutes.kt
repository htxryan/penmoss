package app.penmoss.ui.properties

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.PropertyNote
import app.penmoss.engine.api.PropertyRow
import app.penmoss.engine.api.PropertySchemaEntry
import app.penmoss.ui.RootUi
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.say
import app.penmoss.ui.leave
import app.penmoss.ui.note.EditOptionsSheet
import app.penmoss.ui.tags.TAG_UNDO_MS
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Properties' route (PEN-377). */
internal const val PROPERTIES_ROUTE = "properties"

/**
 * Properties' route (PEN-377): the rows from the notebook's engine page, read again whenever the
 * phone's notes or the property schema change; each change is made there and said in a snackbar,
 * as the Mac's toast. Rename… and Delete… send this phone's edits first, so none still names the
 * old property, and sync after, so the notes changed come back.
 */
@OptIn(FlowPreview::class)
@Composable
internal fun PropertiesRoute(graph: NotebookGraph, onBack: () -> Unit, onOpenNote: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    var rows by remember { mutableStateOf<List<PropertyRow>?>(null) }
    var menu by remember { mutableStateOf<PropertyRow?>(null) }
    var typing by remember { mutableStateOf<PropertyRow?>(null) }
    var showing by remember { mutableStateOf<PropertyRow?>(null) }
    var showingNotes by remember { mutableStateOf<List<PropertyNote>?>(null) }
    var editing by remember { mutableStateOf<PropertyRow?>(null) }
    var uses by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }
    var renaming by remember { mutableStateOf<PropertyRow?>(null) }
    var deleting by remember { mutableStateOf<PropertyRow?>(null) }

    suspend fun load() {
        runCatching { graph.api.listProperties() }.onSuccess { rows = it }.onFailure { if (rows == null) rows = emptyList() }
    }
    LaunchedEffect(graph) {
        combine(graph.store.editor.observeList(), graph.store.settings.observePropertySchema()) { _, _ -> Unit }
            .debounce(RELOAD_DEBOUNCE_MS)
            .collect { load() }
    }
    val say: (String, SnackbarTone) -> Unit = { text, tone ->
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            snackbar.say(text, tone)
        }
    }
    val failed: (String, Throwable) -> Unit = { what, problem -> say("Couldn’t $what: ${problem.message ?: "the notebook didn’t answer."}", SnackbarTone.Error) }
    // A rename's or delete's snackbar offers Undo (B3), as the Mac's toast and the Tags screen's.
    val sayUndoable: (String, String) -> Unit = { text, undo ->
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val undone = withTimeoutOrNull(TAG_UNDO_MS) {
                snackbar.say(text, SnackbarTone.Done, actionLabel = "Undo", duration = SnackbarDuration.Indefinite)
            } == SnackbarResult.ActionPerformed
            if (!undone) {
                snackbar.currentSnackbarData?.dismiss()
                return@launch
            }
            runCatching {
                val back = graph.api.undoPropertyChange(undo)
                graph.sync.requestSync()
                back
            }.onSuccess { back ->
                snackbar.say(PropertyWords.undone(back.notes.size), SnackbarTone.Done, duration = SnackbarDuration.Long)
                load()
            }.onFailure { failed("undo", it) }
        }
    }

    PropertiesScreen(rows, onBack, onMenu = { menu = it }, snackbar = snackbar)

    menu?.let { row ->
        PropertyMenuSheet(
            row = row,
            onChangeType = { menu = null; typing = row },
            onShowNotes = {
                menu = null
                showing = row
                showingNotes = null
                scope.launch { showingNotes = runCatching { graph.api.propertyNotes(row.name) }.getOrDefault(emptyList()) }
            },
            onEditOptions = {
                menu = null
                editing = row
                scope.launch {
                    uses = runCatching { graph.api.propertySchema().firstOrNull { it.name == row.name }?.options.orEmpty().associate { it.value to it.notes } }.getOrDefault(emptyMap())
                }
            },
            onRename = { menu = null; renaming = row },
            onDelete = { menu = null; deleting = row },
            onDismiss = { menu = null },
        )
    }
    typing?.let { row ->
        PropertyTypeSheet(
            row = row,
            onPick = { type ->
                typing = null
                if (type != row.type) {
                    scope.launch {
                        runCatching {
                            val set = graph.api.setPropertySchema(row.name, type)
                            graph.store.settings.setPropertySchemaLocally(row.name, set.type?.let { PropertySchemaEntry(it, set.options) })
                            graph.sync.requestSync()
                        }.onSuccess { say("${row.name} is ${typeName(type)} in every note.", SnackbarTone.Done); load() }
                            .onFailure { failed("change ${row.name}’s type", it) }
                    }
                }
            },
            onDismiss = { typing = null },
        )
    }
    // Opened once its notes are in: a sheet measures its height as it opens, so one that grows later stays clipped.
    val notesOf = showing
    val notesShown = showingNotes
    if (notesOf != null && notesShown != null) {
        PropertyNotesSheet(
            row = notesOf,
            notes = notesShown,
            onOpen = { id -> showing = null; onOpenNote(id) },
            onDismiss = { showing = null },
        )
    }
    editing?.let { row ->
        EditOptionsSheet(
            name = row.name,
            notebook = graph.name,
            options = row.options,
            uses = uses,
            onSave = { edit ->
                editing = null
                scope.launch {
                    runCatching {
                        val set = graph.api.setPropertySchema(row.name, row.type, edit.options, edit.renames)
                        graph.store.settings.setPropertySchemaLocally(row.name, set.type?.let { PropertySchemaEntry(it, set.options) })
                        graph.sync.requestSync()
                    }.onSuccess { load() }.onFailure { failed("change ${row.name}’s options", it) }
                }
            },
            onDismiss = { editing = null },
        )
    }
    renaming?.let { row ->
        RenamePropertyDialog(
            row = row,
            taken = rows.orEmpty().map { it.name }.toSet(),
            onRename = { to ->
                runCatching {
                    runCatching { graph.sync.syncNow() }
                    val done = graph.api.renameProperty(row.name, to)
                    graph.store.settings.setPropertySchemaLocally(row.name, null)
                    graph.sync.requestSync()
                    done
                }.fold(
                    onSuccess = { done ->
                        renaming = null
                        sayUndoable(PropertyWords.renamed(row.name, to, done.notes.size, done.bases.size, done.kept.size), done.undo)
                        load()
                        null
                    },
                    onFailure = { it.message ?: "The notebook didn’t answer." },
                )
            },
            onDismiss = { renaming = null },
        )
    }
    deleting?.let { row ->
        ConfirmDialog(
            title = "Delete ${row.name}?",
            body = "Removes ${row.name} and its value from ${noteCount(row.notes)}, Trash included. The notes stay.",
            confirmLabel = "Delete Property",
            confirmEvent = "properties.delete.confirm",
            cancelEvent = "properties.delete.cancel",
            destructive = true,
            dialog = "propertiesDelete",
            confirmTag = "propertyDeleteConfirm",
            onConfirm = {
                deleting = null
                scope.launch {
                    runCatching {
                        runCatching { graph.sync.syncNow() }
                        val done = graph.api.deleteProperty(row.name)
                        graph.store.settings.setPropertySchemaLocally(row.name, null)
                        graph.sync.requestSync()
                        done
                    }.onSuccess { sayUndoable(PropertyWords.deleted(row.name, it.notes.size), it.undo); load() }
                        .onFailure { failed("delete ${row.name}", it) }
                }
            },
            onDismiss = { deleting = null },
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
