package app.penmoss.ui.properties

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.PropertyNote
import app.penmoss.engine.api.PropertyRow
import app.penmoss.engine.api.PropertySchemaEntry
import app.penmoss.engine.attempt
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.say
import app.penmoss.ui.note.OptionsEdit
import app.penmoss.ui.tags.TAG_UNDO_MS
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * State holder for the Properties screen (PEN-377, PEN-412): owns the property rows, option uses,
 * note lists, and schema/rename/delete/undo engine calls so [PropertiesRoute] stays pure UI.
 */
@Stable
internal class PropertiesModel(
    private val graph: NotebookGraph,
    private val scope: CoroutineScope,
    val snackbar: SnackbarHostState,
) {
    var rows by mutableStateOf<List<PropertyRow>?>(null)
        private set

    /** The notebook did not answer yet: not the same as having no properties. */
    var unread by mutableStateOf(false)
        private set
    var menu by mutableStateOf<PropertyRow?>(null)
    var typing by mutableStateOf<PropertyRow?>(null)
    var showing by mutableStateOf<PropertyRow?>(null)
    var showingNotes by mutableStateOf<List<PropertyNote>?>(null)
        private set
    var editing by mutableStateOf<PropertyRow?>(null)
    var uses by mutableStateOf<Map<String, Int>>(emptyMap())
        private set
    var renaming by mutableStateOf<PropertyRow?>(null)
    var deleting by mutableStateOf<PropertyRow?>(null)

    suspend fun load() {
        attempt { graph.api.listProperties() }
            .onSuccess { rows = it }
            .onFailure { unread = rows == null }
    }

    fun openNotes(row: PropertyRow) {
        menu = null
        showing = row
        showingNotes = null
        scope.launch {
            attempt { graph.api.propertyNotes(row.name) }
                .onSuccess { showingNotes = it }
                .onFailure {
                    showing = null
                    failed("show the notes with ${row.name}", it)
                }
        }
    }

    fun openEditOptions(row: PropertyRow) {
        menu = null
        editing = row
        scope.launch {
            uses = attempt {
                graph.api.propertySchema().firstOrNull { it.name == row.name }?.options.orEmpty().associate { it.value to it.notes }
            }.getOrDefault(emptyMap())
        }
    }

    fun changeType(row: PropertyRow, type: String) {
        typing = null
        if (type == row.type) return
        scope.launch {
            attempt {
                val set = graph.api.setPropertySchema(row.name, type)
                graph.store.settings.setPropertySchemaLocally(row.name, set.type?.let { PropertySchemaEntry(it, set.options) })
                graph.sync.requestSync()
            }.onSuccess {
                say("${row.name} is ${typeName(type)} in every note.", SnackbarTone.Done)
                load()
            }.onFailure { failed("change ${row.name}’s type", it) }
        }
    }

    fun saveOptions(row: PropertyRow, edit: OptionsEdit) {
        editing = null
        scope.launch {
            attempt {
                val set = graph.api.setPropertySchema(row.name, row.type, edit.options, edit.renames)
                graph.store.settings.setPropertySchemaLocally(row.name, set.type?.let { PropertySchemaEntry(it, set.options) })
                graph.sync.requestSync()
            }.onSuccess { load() }.onFailure { failed("change ${row.name}’s options", it) }
        }
    }

    suspend fun rename(row: PropertyRow, to: String): String? =
        attempt {
            attempt { graph.sync.syncNow() }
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

    fun delete(row: PropertyRow) {
        deleting = null
        scope.launch {
            attempt {
                attempt { graph.sync.syncNow() }
                val done = graph.api.deleteProperty(row.name)
                graph.store.settings.setPropertySchemaLocally(row.name, null)
                graph.sync.requestSync()
                done
            }.onSuccess {
                sayUndoable(PropertyWords.deleted(row.name, it.notes.size), it.undo)
                load()
            }.onFailure { failed("delete ${row.name}", it) }
        }
    }

    private fun say(text: String, tone: SnackbarTone) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            snackbar.say(text, tone)
        }
    }

    private fun failed(what: String, problem: Throwable) {
        say("Couldn’t $what: ${problem.message ?: "the notebook didn’t answer."}", SnackbarTone.Error)
    }

    private fun sayUndoable(text: String, undo: String) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val undone = withTimeoutOrNull(TAG_UNDO_MS) {
                snackbar.say(text, SnackbarTone.Done, actionLabel = "Undo", duration = SnackbarDuration.Indefinite)
            } == SnackbarResult.ActionPerformed
            if (!undone) {
                snackbar.currentSnackbarData?.dismiss()
                return@launch
            }
            attempt {
                val back = graph.api.undoPropertyChange(undo)
                graph.sync.requestSync()
                back
            }.onSuccess { back ->
                snackbar.say(PropertyWords.undone(back.notes.size), SnackbarTone.Done, duration = SnackbarDuration.Long)
                load()
            }.onFailure { failed("undo", it) }
        }
    }
}
