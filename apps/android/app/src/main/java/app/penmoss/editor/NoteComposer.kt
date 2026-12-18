package app.penmoss.editor

import app.penmoss.data.NoteStore
import app.penmoss.engine.api.PenmossApi
import app.penmoss.engine.api.TemplateContent
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.ComposerBridge
import app.penmoss.engine.bridge.ComposerFromEditor
import app.penmoss.engine.bridge.ComposerToEditor
import app.penmoss.engine.bridge.LeaveBehind
import app.penmoss.engine.bridge.OutgoingLink
import app.penmoss.engine.bridge.OutgoingMention
import app.penmoss.engine.bridge.TemplateQuestion
import app.penmoss.sync.NoteSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** A plugin's questions before it fills a template (Templater's `{{prompt:…}}`): the Fill in Template dialog. */
data class TemplateQuestionsAsk(val request: Int, val plugin: String, val questions: List<TemplateQuestion>)

/** What Extract to New Note… would take, titled [title]: the Extract dialog. */
data class ExtractAsk(val request: Int, val title: String)

/** The Links tab's Outgoing Links, as the page last sent them. */
data class OutgoingState(val links: List<OutgoingLink>, val mentions: List<OutgoingMention>)

/**
 * Templates and Note Composer for one open note (PEN-363, PEN-373), as the Mac has them: a
 * template put in at the caret or into a new note, a plugin's questions, a folder's template
 * (Templater's), Extract to New Note… and the Links tab's Outgoing Links. The page fills and
 * edits the note (Kotlin never reads Yjs, A11); this class fetches templates from the notebook's
 * engine, stores the note Extract makes, and holds what the note screen shows.
 */
class NoteComposer(
    private val noteId: String,
    private val store: NoteStore,
    private val sync: NoteSync,
    private val api: () -> PenmossApi,
    private val scope: CoroutineScope,
    /** Posts one JSON message to the page. */
    private val send: (String) -> Unit,
    private val notify: (String) -> Unit,
) {
    private var stopped = false

    private val _questions = MutableStateFlow<TemplateQuestionsAsk?>(null)

    /** A plugin's questions waiting for answers, or null. */
    val questions: StateFlow<TemplateQuestionsAsk?> = _questions.asStateFlow()

    private val _extract = MutableStateFlow<ExtractAsk?>(null)

    /** What Extract would take, while its dialog shows; null otherwise. */
    val extract: StateFlow<ExtractAsk?> = _extract.asStateFlow()

    private val _outgoing = MutableStateFlow<OutgoingState?>(null)

    /** The note's Outgoing Links, once asked for ([askOutgoing]). */
    val outgoing: StateFlow<OutgoingState?> = _outgoing.asStateFlow()

    private val _picking = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** The + sheet's Template…: the note screen shows the template picker. */
    val picking: SharedFlow<Unit> = _picking.asSharedFlow()

    /** A message from the page; only Templates' and Note Composer's are this class's. */
    fun onPageMessage(raw: String) {
        val decoded = BridgeProtocol.decodeFromEditor(raw)
        // A page made again holds no question or Extract it asked: they will never be answered.
        if (decoded == app.penmoss.engine.bridge.FromEditor.Ready) pageReloaded()
        val message = decoded as? ComposerFromEditor ?: return
        if (stopped || message.noteId != noteId) return
        when (message) {
            is ComposerFromEditor.PickTemplate -> _picking.tryEmit(Unit)
            is ComposerFromEditor.TemplateQuestions -> _questions.value = TemplateQuestionsAsk(message.request, message.plugin, message.questions)
            is ComposerFromEditor.TemplateWanted -> insertTemplate(message.templateId, fresh = true)
            is ComposerFromEditor.ExtractAsk -> {
                val request = message.request
                val title = message.title
                if (request == null || title == null) {
                    notify(NOTHING_TO_EXTRACT)
                } else {
                    _extract.value = ExtractAsk(request, title)
                }
            }
            is ComposerFromEditor.Extracted -> scope.launch {
                // Stored as a link's new note is (T38): offline too, filed once uploaded.
                if (store.periodic.addLocalNote(message.note, message.folderId)) sync.noteEdited(message.note.id)
            }
            is ComposerFromEditor.Outgoing -> _outgoing.value = OutgoingState(message.links, message.mentions)
        }
    }

    /**
     * Puts the template [templateId] in at the caret, or ([fresh]) makes the new note's text and
     * title from it. The template is read from the notebook's engine after this phone's edits to
     * it are sent, so a template just written here is the one used.
     */
    fun insertTemplate(templateId: String, fresh: Boolean) {
        scope.launch {
            val content = runCatching {
                sync.syncNote(templateId)
                api().templateContent(templateId)
            }.getOrElse { problem ->
                if (problem is kotlinx.coroutines.CancellationException) throw problem
                notify(TEMPLATE_UNREADABLE)
                return@launch
            }
            insert(content, fresh)
        }
    }

    /** Sends a template's [content] to the page to fill and put in. */
    fun insert(content: TemplateContent, fresh: Boolean) {
        if (stopped) return
        send(
            BridgeProtocol.encode(
                ComposerToEditor.InsertTemplate(noteId, content.title, content.markdown, content.tags, content.properties, fresh),
            ),
        )
    }

    /** A new note in [folder] (its path): the plugins that choose folder templates may pick one of [templates]. */
    fun folderTemplate(folder: String, templates: List<app.penmoss.engine.api.TemplateEntry>) {
        if (stopped || templates.isEmpty()) return
        val candidates = JsonArray(
            templates.map {
                JsonObject(mapOf("id" to JsonPrimitive(it.id), "title" to JsonPrimitive(it.title), "properties" to it.properties))
            },
        )
        send(BridgeProtocol.encode(ComposerToEditor.FolderTemplate(noteId, folder, candidates)))
    }

    /** The Fill in Template dialog's answers by name; null: cancelled (nothing is put in). */
    fun answer(answers: Map<String, String>?) {
        val asked = _questions.value ?: return
        _questions.value = null
        if (!stopped) send(BridgeProtocol.encode(ComposerToEditor.TemplateAnswers(noteId, asked.request, answers)))
    }

    /** Extract to New Note…: the page says what it would take, and the dialog shows. */
    fun askExtract() {
        if (!stopped) send(BridgeProtocol.encode(ComposerToEditor.Extract(noteId)))
    }

    /** The Extract dialog's Extract: to a new note titled [title] in [folderId], leaving [leave]. */
    fun extractTo(title: String, folderId: String?, leave: LeaveBehind) {
        val asked = _extract.value ?: return
        _extract.value = null
        val name = title.replace(Regex("[\\r\\n]+"), " ").trim().take(ComposerBridge.MAX_TITLE)
        if (!stopped) send(BridgeProtocol.encode(ComposerToEditor.ExtractTo(noteId, asked.request, name, folderId, leave)))
    }

    fun cancelExtract() {
        _extract.value = null
    }

    /** The Links tab shows: the page sends Outgoing Links now and again as the note changes. */
    fun askOutgoing() {
        if (!stopped) send(BridgeProtocol.encode(ComposerToEditor.Outgoing(noteId)))
    }

    /** Outgoing Links' Link: every mention of [target] becomes a link to it. */
    fun linkMention(target: String) {
        if (!stopped) send(BridgeProtocol.encode(ComposerToEditor.LinkMention(noteId, target)))
    }

    /** Outgoing Links' Create: the note [title] names is made, its links pointed at it, and opened. */
    fun createLinked(title: String) {
        if (!stopped && title.isNotBlank()) send(BridgeProtocol.encode(ComposerToEditor.CreateLinked(noteId, title.take(ComposerBridge.MAX_TITLE))))
    }

    /** The page is gone: nothing more is sent to it. */
    fun stop() {
        stopped = true
    }

    private fun pageReloaded() {
        _questions.value = null
        _extract.value = null
    }

    companion object {
        const val NOTHING_TO_EXTRACT = "Select some text, or put the caret under a heading, to extract it."
        const val TEMPLATE_UNREADABLE = "The template couldn’t be read. Try again once the notebook has synced."
    }
}
