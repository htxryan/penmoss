package app.penmoss.editor

import app.penmoss.data.NoteStore
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.ToEditor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The bases a note shows (PEN-375), one per editor WebView: `![[Name.base#View]]` and ```base
 * blocks. The page asks with `baseEmbed`; the notebook's engine page answers with core's
 * `BaseEmbed`, which goes back to the page as it is (Kotlin never reads it). Whenever the
 * notebook's notes change, from this phone or a sync, the page is told `basesChanged` and asks
 * again for the embeds it shows.
 */
@OptIn(FlowPreview::class)
class LinkedBases(
    private val store: NoteStore,
    private val api: () -> NotebookApi,
    private val scope: CoroutineScope,
    private val noteId: String,
    /** Posts one JSON message to the page. */
    private val send: (String) -> Unit,
    /** The plugin layouts on here, with their options (PEN-375 B6): a view of one comes with its rows. */
    private val layouts: suspend () -> Map<String, List<JsonObject>> = { emptyMap() },
) {
    private var stopped = false
    private var asked = false
    private var watch: Job? = null

    /** A message from the page; only `baseEmbed` is this class's. */
    fun onPageMessage(raw: String) {
        val message = BridgeProtocol.decodeFromEditor(raw) as? FromEditor.BaseEmbed ?: return
        if (stopped) return
        if (!asked) {
            asked = true
            watchNotes()
        }
        scope.launch {
            val embed = attempt {
                api().baseEmbed(message.target, message.yaml, message.view, message.noteId.ifEmpty { noteId }, layouts())
            }.getOrElse { problem ->
                JsonObject(
                    mapOf(
                        "kind" to JsonPrimitive("invalid"),
                        "problems" to JsonArray(listOf(JsonPrimitive(problem.message ?: "The base can’t be read."))),
                    ),
                )
            }
            if (!stopped) send(BridgeProtocol.encode(ToEditor.BaseEmbed(message.noteId, message.request, embed)))
        }
    }

    /** The page is gone: nothing more is sent to it. */
    fun stop() {
        stopped = true
        watch?.cancel()
        watch = null
    }

    /** Started at the first embed, so a note without one follows nothing. */
    private fun watchNotes() {
        watch = scope.launch {
            store.editor.observeList().drop(1).debounce(CHANGE_DEBOUNCE_MS).collect {
                if (!stopped) send(BridgeProtocol.encode(ToEditor.BasesChanged(noteId)))
            }
        }
    }

    companion object {
        /** As the base screen waits for a burst of changes to settle. */
        const val CHANGE_DEBOUNCE_MS = 300L
    }
}
