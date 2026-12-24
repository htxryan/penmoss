package app.penmoss.ui.note

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.editor.NoteEditorController
import app.penmoss.engine.api.AiNoteStatus
import app.penmoss.engine.api.PropertyName
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.api.PropertySchemaEntry
import app.penmoss.engine.attempt
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * What the Metadata tab changes on a note or a plugin's item, beside the document itself, which
 * [controller]'s page changes: its key, its AI Description, and its properties' types and
 * options. One for both, as the Mac's Metadata tab is ([NoteDetailsSheet] draws it).
 */
@Stable
internal class NoteDetailsModel(
    val graph: NotebookGraph,
    val noteId: String,
    val controller: NoteEditorController,
    private val context: Context,
    private val scope: CoroutineScope,
    private val say: (Said) -> Unit,
) {
    var propertySchema by mutableStateOf<Map<String, PropertySchemaEntry>>(emptyMap())
        private set
    var conflictingKeys by mutableStateOf<List<String>>(emptyList())
        private set

    /** The tag sheet is open, from the Metadata tab or the note's menu. */
    var tagging by mutableStateOf(false)

    // Note key dialog state (shared by the conflict banner and the Metadata tab).
    var editingKey by mutableStateOf(false)
    var keyBusy by mutableStateOf(false)
        private set

    var aiEffective by mutableStateOf<AiNoteStatus?>(null)
        private set
    var describing by mutableStateOf(false)
        private set
    var describeSaid by mutableStateOf<String?>(null)
        private set
    var aiOpen by mutableStateOf(PanelMemory.aiOpen(context))
        private set

    init {
        scope.launch { graph.store.settings.observePropertySchema().collect { propertySchema = it } }
        scope.launch { graph.store.editor.observeConflictingKeys().collect { conflictingKeys = it } }
    }

    // --- Note Keys orchestration (PEN-389) ---

    fun copyKey(key: String) {
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        clipboard?.setPrimaryClip(ClipData.newPlainText("Note Key", key))
        say(Said("Copied $key", SnackbarTone.Done))
    }

    fun reassignKey() {
        keyBusy = true
        scope.launch {
            attempt {
                val reply = graph.api.setNoteKey(noteId, reassign = true)
                graph.database.notes().updateNoteKey(noteId, reply.key)
                graph.sync.syncNow()
                reply.key
            }.onSuccess { nextKey ->
                if (nextKey != null) say(Said("Reassigned to $nextKey", SnackbarTone.Done))
            }.onFailure { err ->
                say(Said(err.message ?: "Couldn’t reassign the key.", SnackbarTone.Error))
            }
            keyBusy = false
        }
    }

    fun saveNoteKey(next: String?) {
        keyBusy = true
        scope.launch {
            attempt {
                val reply = graph.api.setNoteKey(noteId, key = next)
                graph.database.notes().updateNoteKey(noteId, reply.key)
                graph.sync.syncNow()
            }.onFailure { err ->
                say(Said(err.message ?: "Couldn’t change the key.", SnackbarTone.Error))
            }
            keyBusy = false
            editingKey = false
        }
    }

    // --- AI Descriptions orchestration (PEN-161) ---

    suspend fun refreshAiStatus() {
        aiEffective = attempt { graph.api.aiNote(noteId) }.getOrNull()
    }

    fun describeNow() {
        scope.launch {
            describing = true
            describeSaid = null
            val answer = attempt { graph.api.describeNow(noteId) }.getOrNull()
            describing = false
            describeSaid = when {
                answer == null -> "Couldn’t reach the notebook. Try again."
                answer.ok -> "Described just now"
                else -> answer.message ?: "The description failed."
            }
        }
    }

    fun toggleAiOpen(open: Boolean) {
        aiOpen = open
        PanelMemory.rememberAiOpen(context, open)
    }

    // --- Property Schema orchestration (PEN-267) ---

    suspend fun knownPropertyNames(): List<PropertyName> = graph.api.propertyNames()

    suspend fun propertyOptionUses(name: String): Map<String, Int> =
        graph.api.propertySchema().firstOrNull { it.name == name }?.options.orEmpty().associate { it.value to it.notes }

    private suspend fun setSchema(
        name: String,
        type: String?,
        options: List<PropertyOption>?,
        renames: Map<String, String>,
    ) {
        val set = graph.api.setPropertySchema(name, type, options, renames)
        graph.store.settings.setPropertySchemaLocally(
            name,
            set.type?.let { PropertySchemaEntry(it, set.options) },
        )
    }

    private fun choosePropertyOptions(name: String, type: String, values: List<String>) {
        scope.launch {
            attempt {
                if (propertySchema[name]?.type != type) setSchema(name, type, null, emptyMap())
                if (values.isNotEmpty()) {
                    graph.api.addPropertyOptions(name, values)
                    graph.api.propertySchema().firstOrNull { it.name == name }?.let { now ->
                        graph.store.settings.setPropertySchemaLocally(
                            name,
                            PropertySchemaEntry(now.type, now.options.map { PropertyOption(it.value, it.colour) }),
                        )
                    }
                }
            }
        }
    }

    fun setProperty(name: String, type: String, input: String, items: List<String>) {
        controller.setProperty(name, type, input, items)
        if (isChoice(type)) {
            choosePropertyOptions(name, type, if (type == "multiselect") items else listOfNotNull(input.trim().ifEmpty { null }))
        }
    }

    fun retypeProperty(name: String, type: String) {
        controller.retypeProperty(name, type)
        val held = controller.info.value?.properties?.firstOrNull { it.name == name }?.let(::chosenOf).orEmpty()
        when {
            isChoice(type) -> choosePropertyOptions(name, type, held)
            isChoice(propertySchema[name]?.type) -> scope.launch { attempt { setSchema(name, null, null, emptyMap()) } }
        }
    }

    fun createPropertyOption(name: String, value: String) {
        choosePropertyOptions(name, propertySchema[name]?.type ?: "select", listOf(value))
    }

    fun editPropertyOptions(name: String, edit: OptionsEdit) {
        scope.launch {
            attempt { setSchema(name, propertySchema[name]?.type, edit.options, edit.renames) }
                .onFailure { say(Said("Couldn’t save the options for $name. Try again.", SnackbarTone.Error)) }
        }
    }
}
