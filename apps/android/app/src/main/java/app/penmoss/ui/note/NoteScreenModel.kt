package app.penmoss.ui.note

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.view.View
import android.webkit.WebView
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.data.BacklinkSource
import app.penmoss.data.FolderEntity
import app.penmoss.data.NoteEntity
import app.penmoss.editor.EditorPageServices
import app.penmoss.editor.EditorUiState
import app.penmoss.editor.EditorWebView
import app.penmoss.editor.LinkedBases
import app.penmoss.editor.LinkedNotes
import app.penmoss.editor.NewNoteRequest
import app.penmoss.editor.NoteClipboard
import app.penmoss.editor.NoteComposer
import app.penmoss.editor.NoteEditorController
import app.penmoss.editor.PeriodicNoteRequest
import app.penmoss.editor.SelectionHooks
import app.penmoss.engine.api.AiNoteStatus
import app.penmoss.engine.api.PropertyName
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.api.PropertySchemaEntry
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.BlockPurpose
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.CopyFormat
import app.penmoss.engine.bridge.CopyScope
import app.penmoss.engine.bridge.DraftSource
import app.penmoss.engine.bridge.DrawingFromEditor
import app.penmoss.engine.bridge.FormatCommand
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PageNote
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.settings.LineSymbol
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.git.setAsHomepage
import app.penmoss.ui.bases.NoteBaseLayouts
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.Items
import app.penmoss.ui.folders.moveNoteAndSay
import app.penmoss.ui.history.HISTORY_FAILURE
import app.penmoss.ui.keys.saveVersionNow
import app.penmoss.ui.settings.folderTemplateIdFor
import app.penmoss.ui.trash.trashAfterClosing
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** How long a new note waits for its notebook's settings before it starts without a folder's template. */
private const val SETTINGS_WAIT_MS = 5_000L

/** Where the move picker starts: the folder the note is in or going to (null: the top level). */
internal data class MovePick(val current: String?)

/** Navigation callbacks for [NoteRoute] (PEN-412). */
data class NoteNav(
    val onBack: () -> Unit,
    val onOpenNote: (String) -> Unit,
    /** A `#tag` tapped in the note (T40 P6, TG5): its notes. */
    val onOpenTag: (String) -> Unit = {},
    /** The sync icon's explanation offers Sync and storage (PL10). */
    val onSyncStorage: () -> Unit = {},
    /** Move to Trash (T40 P3a, NT12): the screen leaves, then the note goes, with Undo. */
    val onTrash: () -> Unit = {},
    /** The breadcrumb's folder (T40 P4, NT11): null is the top level, Home. */
    val onOpenFolder: (String?) -> Unit = {},
    /** A neighbour of the open periodic note (T40 P5, JR4): its kind and an explicit day. */
    val onOpenPeriodic: (PeriodKind, String) -> Unit = { _, _ -> },
    /** A link followed to a heading (T40 P7, LK3): the note, at the heading when there is one. */
    val onOpenNoteAt: (String, String?) -> Unit = { id, _ -> onOpenNote(id) },
    /** The note's whole local graph on its own screen (T40 P7, LK8; T51, A936). */
    val onLocalGraph: () -> Unit = {},
)

/** One-shot launch options for [NoteRoute] (new note, periodic note, initial focus/heading). */
data class NoteLaunch(
    /** A new note this screen makes (T38). */
    val create: NewNoteRequest? = null,
    /** The new note [create] asked for is stored: this screen must never make it again (S4). */
    val onMade: () -> Unit = {},
    /** Rename from a list (T40 P4, NT10): the caret starts in the title. */
    val focusTitle: Boolean = false,
    /** A daily or weekly note to make as this screen opens (T40 P5, JR1, JR2). */
    val periodic: PeriodicNoteRequest? = null,
    /** The note [periodic] asked for is stored (or was held): open it instead of this screen. */
    val onPeriodicMade: (String) -> Unit = {},
    /** The heading a link opened this note at (T40 P7, LK3): scrolled to once it shows. */
    val heading: String? = null,
)

/**
 * State holder and action orchestrator for an open note (A6, PEN-412).
 *
 * Replaces the 45-parameter `NoteScreenState` and takes property-schema, AI-description,
 * note-key, and WebView message orchestration out of `NoteScreen` and `NotePanels`.
 */
@Stable
internal class NoteScreenModel(
    val graph: NotebookGraph,
    val noteId: String,
    private val context: Context,
    private val screenScope: CoroutineScope,
    val nav: NoteNav,
    val launch: NoteLaunch,
) {
    val channel = EditorWebView.Channel()
    val snackbar = SnackbarHostState()
    val holder: Array<View?> = arrayOfNulls(1)
    val copies = MutableSharedFlow<Pair<PageNote, Boolean>>(extraBufferCapacity = 4)

    /** Opens the photo picker, and the document picker (T40 P8, ED12); wired by [rememberNoteScreenModel]. */
    var pickPictures: () -> Unit = {}
    var pickFiles: () -> Unit = {}

    val controller = NoteEditorController(
        noteId,
        graph.store,
        graph.sync,
        graph.device.scope,
        channel::send,
        nav.onOpenNote,
        onOpenTag = nav.onOpenTag,
        pictures = graph.attachments,
        openEditors = graph.openEditors,
        create = launch.create,
        onCreated = {
            launch.onMade()
            graph.sync.requestSync()
        },
        periodic = launch.periodic,
        onPeriodicMade = launch.onPeriodicMade,
        onPageError = { graph.device.errors.report(it) },
        folds = graph.folds,
        files = graph.attachments,
        webPictures = graph.device.webPictures::mode,
        onOpenAt = nav.onOpenNoteAt,
        onOpenDay = { day -> nav.onOpenPeriodic(PeriodKind.DAILY, day) },
        heading = launch.heading,
        // Send to… (T60, A1078): the notebook syncs at once, no push delay.
        onCommentSent = graph::syncNotebookNow,
        periodicSalt = graph.salt,
    )

    val linked = LinkedNotes(graph.store, graph.sync, graph.device.scope, channel::send)
    val baseLayouts = NoteBaseLayouts(graph, noteId, graph.device.scope, { holder[0] }, channel::send, nav.onOpenNote, controller::notify)
    val linkedBases = LinkedBases(graph.store, { graph.api }, graph.device.scope, noteId, channel::send, layouts = baseLayouts::layouts)
    val composer = NoteComposer(noteId, graph.store, graph.sync, { graph.api }, graph.device.scope, channel::send, controller::notify)
    val backlinks = BacklinksModel(noteId, graph.store, graph.api, screenScope)

    var ownCopy by mutableStateOf<PageNote?>(null)

    val services = EditorPageServices(
        graph.store,
        graph.device.scope,
        channel::send,
        onCopied = { source, copy, merged ->
            graph.sync.noteEdited(copy.id)
            if (source == noteId) ownCopy = copy else copies.tryEmit(copy to merged)
        },
        openEditors = graph.openEditors,
    )

    // Reactive streams from controller, Room, and settings — collected on screenScope.
    var editor by mutableStateOf(controller.state.value)
        private set
    var format by mutableStateOf(controller.format.value)
        private set
    var tags by mutableStateOf(controller.tags.value)
        private set
    var info by mutableStateOf(controller.info.value)
        private set
    var periodicNav by mutableStateOf(controller.periodicNav.value)
        private set
    var source by mutableStateOf(controller.tools.source.value)
        private set
    var counts by mutableStateOf(controller.tools.counts.value)
        private set
    var choices by mutableStateOf(controller.tools.choices.value)
        private set
    var found by mutableStateOf(controller.tools.found.value)
        private set
    var syncStatus by mutableStateOf(graph.sync.status.value)
        private set
    var unsent by mutableStateOf(0)
        private set
    var picturesWaiting by mutableStateOf(0)
        private set
    var picturesFailed by mutableStateOf<Int?>(null)
        private set
    var folders by mutableStateOf<List<FolderEntity>>(emptyList())
        private set
    var placed by mutableStateOf<NoteEntity?>(null)
        private set
    var linkingHere by mutableStateOf<List<BacklinkSource>>(emptyList())
        private set
    var quickAccess by mutableStateOf<List<String>>(emptyList())
        private set
    var symbols by mutableStateOf<List<LineSymbol>>(emptyList())
        private set
    var previewOpen by mutableStateOf(EditorWebView.previewOpen.value)
        private set
    var propertySchema by mutableStateOf<Map<String, PropertySchemaEntry>>(emptyMap())
        private set
    var conflictingKeys by mutableStateOf<List<String>>(emptyList())
        private set

    // UI overlay state.
    var explaining by mutableStateOf(false)
    var linking by mutableStateOf(false)
    var menu by mutableStateOf(false)
    var panelName by mutableStateOf<String?>(null)
    var moving by mutableStateOf<MovePick?>(null)
    var tagging by mutableStateOf(false)
    var finding by mutableStateOf(false)
    var findRequest by mutableStateOf(FindRequest())
    var counting by mutableStateOf(false)
    var sheet by mutableStateOf<BlockPurpose?>(null)
    var headingChoices by mutableStateOf<List<String>?>(null)
    var rendererGone by mutableStateOf(false)
    var lightbox by mutableStateOf(false)
    var drawing by mutableStateOf<String?>(null)
    var drawingSaving by mutableStateOf(false)
    var blockLink by mutableStateOf<FromPlugin.OpenLink?>(null)
    var pickingTemplate by mutableStateOf(false)
    var mergePicking by mutableStateOf(false)
    var mergeInto by mutableStateOf<Pair<String, String>?>(null)
    var merging by mutableStateOf(false)

    // Note key dialog state (shared by the conflict banner and the Info tab).
    var editingKey by mutableStateOf(false)
    var keyBusy by mutableStateOf(false)
        private set

    // AI description panel state (owned here instead of NoteInfoTab).
    var aiEffective by mutableStateOf<AiNoteStatus?>(null)
        private set
    var describing by mutableStateOf(false)
        private set
    var describeSaid by mutableStateOf<String?>(null)
        private set
    var aiOpen by mutableStateOf(PanelMemory.aiOpen(context))
        private set

    val create: NewNoteRequest? get() = launch.create
    val periodic: PeriodicNoteRequest? get() = launch.periodic
    val tools get() = controller.tools
    val comments get() = controller.comments
    val noteSync: NoteSync get() = noteSyncState(syncStatus, unsent, picturesWaiting, picturesFailed ?: 0)
    val crumbs: List<FolderItem> by derivedStateOf { Items.folderPath(folders, placed?.folderId) }
    val pinned: Boolean get() = noteId in quickAccess
    val makingPeriodic: Boolean get() = periodic != null
    val ready: Boolean get() = editor.phase == EditorUiState.Phase.READY
    val editable: Boolean get() = ready && !editor.readOnly
    val canPaste: Boolean get() = editable && !source
    val panel: PanelTab? get() = panelName?.let { name -> PanelTab.entries.firstOrNull { it.name == name } }
    val copyAgentReference: (() -> Unit)? get() = if (placed == null) null else ::copyReference

    val hooks: SelectionHooks = object : SelectionHooks {
        override fun copyAs(format: CopyFormat) = tools.copy(format, CopyScope.SELECTION)
        override fun pastePlain() {
            screenScope.launch { tools.pastePlain(withContext(Dispatchers.IO) { NoteClipboard.text(context) }) }
        }
        override fun menuShown() = tools.capture()
        override fun comment() = controller.comments.startDraft(DraftSource.SELECTION)
        override fun hiddenComment() = controller.format(FormatCommand.HIDDEN_COMMENT)
        override val canComment: Boolean get() = canPaste
        override fun find() {
            finding = true
        }
        override val editable: Boolean get() = canPaste
    }

    init {
        collectStreams()
    }

    private fun collectStreams() {
        screenScope.launch { controller.state.collect { editor = it } }
        screenScope.launch { controller.format.collect { format = it } }
        screenScope.launch { controller.tags.collect { tags = it } }
        screenScope.launch { controller.info.collect { info = it } }
        screenScope.launch { controller.periodicNav.collect { periodicNav = it } }
        screenScope.launch { tools.source.collect { source = it } }
        screenScope.launch { tools.counts.collect { counts = it } }
        screenScope.launch { tools.choices.collect { choices = it } }
        screenScope.launch { tools.found.collect { found = it } }
        screenScope.launch { graph.sync.status.collect { syncStatus = it } }
        screenScope.launch { graph.store.editor.observeUnsentCount(noteId).collect { unsent = it } }
        screenScope.launch { graph.attachments.observeWaiting(noteId).collect { picturesWaiting = it } }
        screenScope.launch { graph.attachments.observeFailed(noteId).collect { picturesFailed = it } }
        screenScope.launch { graph.store.folders.observeFolders().collect { folders = it } }
        screenScope.launch { graph.store.editor.observeNote(noteId).collect { placed = it } }
        screenScope.launch { graph.store.index.observeBacklinkSources(noteId).collect { linkingHere = it } }
        screenScope.launch {
            graph.device.settings.map { it.settings.quickAccess }.distinctUntilChanged().collect { quickAccess = it }
        }
        screenScope.launch {
            combine(
                graph.device.settings.map { it.settings.symbols },
                graph.featureOn(PluginFeatures.LINE_SYMBOLS),
            ) { list, on -> if (on) list else emptyList() }.distinctUntilChanged().collect { symbols = it }
        }
        screenScope.launch { EditorWebView.previewOpen.collect { previewOpen = it } }
        screenScope.launch { graph.store.settings.observePropertySchema().collect { propertySchema = it } }
        screenScope.launch { graph.database.notes().observeConflictingKeys().collect { conflictingKeys = it } }
    }

    /** Routes a message from the editor WebView across all note-screen listeners. */
    fun onPageMessage(raw: String, onDrawingKept: () -> Unit) {
        if (raw.contains("\"type\":\"ui\"")) {
            (PluginProtocol.decodeFromPlugin(raw) as? FromPlugin.OpenLink)?.let { blockLink = it }
            return
        }
        if (raw.contains("\"lightbox\"")) {
            (BridgeProtocol.decodeFromEditor(raw) as? FromEditor.Lightbox)?.let { lightbox = it.open }
        }
        if (raw.contains("\"drawing\"")) {
            (BridgeProtocol.decodeFromEditor(raw) as? DrawingFromEditor.Shown)?.let {
                if (it.title == null && it.kept) onDrawingKept()
                drawingSaving = it.saving
                controller.blockSaving = it.saving && it.title != null
                drawing = it.title
            }
        }
        val heldKey = drawing != null && raw.contains("\"command\"") &&
            BridgeProtocol.decodeFromEditor(raw) is FromEditor.Command
        if (!heldKey) controller.onPageMessage(raw)
        services.onPageMessage(raw)
        linked.onPageMessage(raw)
        linkedBases.onPageMessage(raw)
        composer.onPageMessage(raw)
        baseLayouts.onPageMessage(raw)
    }

    /** Tears down page listeners when the WebView renderer dies (A312). */
    fun onRendererGone() {
        rendererGone = true
        lightbox = false
        drawing = null
        drawingSaving = false
        services.stop()
        linked.stop()
        linkedBases.stop()
        baseLayouts.stop()
        controller.pageGone()
    }

    /** Stops screen listeners and flushes/closes the editor on dispose. */
    fun dispose() {
        services.stop()
        linked.stop()
        linkedBases.stop()
        composer.stop()
        baseLayouts.stop()
        graph.device.launchReporting(Dispatchers.Main.immediate) {
            val closed = controller.close()
            holder[0]?.let { graph.device.notePages.release(it, closed) }
        }
    }

    fun openFind(replace: Boolean = false, step: Int = 0) {
        val again = finding
        findRequest = FindRequest(
            replace = replace || (step != 0 && findRequest.replace),
            step = if (again) step else 0,
            seq = findRequest.seq + 1,
        )
        finding = true
    }

    fun startHeadingBookmark() {
        graph.device.scope.launch {
            val headings = controller.latestHeadings
                ?: attempt {
                    graph.api.batch(listOf(app.penmoss.engine.api.BatchEntry(id = noteId, text = true))).notes.firstOrNull()?.headings
                }.getOrNull()
            headingChoices = headings?.lines()?.map { it.trim() }?.filter { it.isNotEmpty() }?.distinct().orEmpty()
        }
    }

    fun addHeadingBookmark(heading: String) {
        headingChoices = null
        controller.notify(bookmarkHeading(graph, noteId, heading))
    }

    fun openPanel(tab: PanelTab) {
        panelName = tab.name
        PanelMemory.remember(context, tab)
    }

    fun togglePanel(tab: PanelTab) {
        if (panel == tab) panelName = null else openPanel(tab)
    }

    fun closePanel() {
        panelName = null
    }

    fun focusPage() {
        holder[0]?.requestFocus()
    }

    fun webView(): WebView? = holder[0] as? WebView

    fun retryPictures() {
        graph.device.launchReporting(Dispatchers.Main.immediate) {
            graph.attachments.retryFailed()
            graph.sync.requestSync()
        }
    }

    private fun copyReference() {
        screenScope.launch {
            val reference = agentReferenceIn(graph, noteId)
            controller.notify(reference?.let { AgentReference.copy(context, it) } ?: "This note isn't on this phone any more")
        }
    }

    fun startMove() {
        screenScope.launch { moving = MovePick(graph.store.placement.folderOf(noteId)) }
    }

    fun moveTo(folder: String?) {
        graph.device.launchReporting(Dispatchers.Main.immediate) { controller.notify(moveNoteAndSay(graph, noteId, folder).text) }
    }

    fun trash() = graph.device.scope.trashAfterClosing(controller::close, nav.onTrash)

    fun saveVersion() {
        graph.device.launchReporting(Dispatchers.Main.immediate) {
            controller.notify(
                saveVersionNow(
                    flush = controller::flushAndWait,
                    exchange = { graph.sync.syncNote(noteId) },
                    save = { graph.api.saveVersion(noteId) },
                    failure = { HISTORY_FAILURE },
                ),
            )
        }
    }

    fun pin() = controller.notify(toggleQuickAccess(graph, noteId))

    fun setHomepage() = controller.notify(setAsHomepage(context, graph.localId, noteId))

    fun insertTemplate(templateId: String) {
        pickingTemplate = false
        focusPage()
        composer.insertTemplate(templateId, fresh = false)
    }

    /** Applies the new note's explicit or folder template once the editor is ready (PEN-363). */
    fun applyNewNoteTemplate(asked: NewNoteRequest) {
        val template = asked.templateId
        if (template != null) {
            composer.insertTemplate(template, fresh = true)
            return
        }
        graph.device.scope.launch {
            val settings = withTimeoutOrNull(SETTINGS_WAIT_MS) { graph.settings.first { it.known } } ?: return@launch
            val byId = folders.associateBy { it.id }
            val id = folderTemplateIdFor(settings.settings.values, asked.folderId) { byId[it]?.parentId } ?: return@launch
            val listed = attempt { graph.api.templates() }.getOrNull() ?: return@launch
            if (listed.templates.any { it.id == id }) composer.insertTemplate(id, fresh = true)
        }
    }

    fun merge(start: Boolean) {
        val (into, _) = mergeInto ?: return
        merging = true
        graph.device.launchReporting(Dispatchers.Main.immediate) {
            val merged = attempt {
                controller.flushAndWait()
                graph.sync.syncNote(noteId)
                graph.sync.syncNote(into)
                graph.api.mergeNotes(noteId, into, start)
            }.getOrElse { error ->
                merging = false
                mergeInto = null
                controller.notify("Couldn’t merge: ${error.message?.trimEnd('.') ?: "the notebook didn’t answer"}.")
                return@launchReporting
            }
            controller.close()
            graph.sync.syncNow()
            merging = false
            mergeInto = null
            nav.onBack()
            nav.onOpenNote(merged.id)
        }
    }

    fun startExtract() = composer.askExtract()

    // --- Note Keys orchestration (PEN-389) ---

    fun copyKey(key: String) {
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        clipboard?.setPrimaryClip(ClipData.newPlainText("Note Key", key))
        screenScope.launch { snackbar.showSnackbar("Copied $key") }
    }

    fun reassignKey() {
        keyBusy = true
        screenScope.launch {
            attempt {
                val reply = graph.api.setNoteKey(noteId, reassign = true)
                graph.database.notes().updateNoteKey(noteId, reply.key)
                graph.sync.syncNow()
                reply.key
            }.onSuccess { nextKey ->
                if (nextKey != null) snackbar.showSnackbar("Reassigned to $nextKey")
            }.onFailure { err ->
                snackbar.showSnackbar(err.message ?: "Could not reassign key.")
            }
            keyBusy = false
        }
    }

    fun saveNoteKey(next: String?) {
        keyBusy = true
        screenScope.launch {
            attempt {
                val reply = graph.api.setNoteKey(noteId, key = next)
                graph.database.notes().updateNoteKey(noteId, reply.key)
                graph.sync.syncNow()
            }.onFailure { err ->
                snackbar.showSnackbar(err.message ?: "Could not update key.")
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
        screenScope.launch {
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
        screenScope.launch {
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
        val held = info?.properties?.firstOrNull { it.name == name }?.let(::chosenOf).orEmpty()
        when {
            isChoice(type) -> choosePropertyOptions(name, type, held)
            isChoice(propertySchema[name]?.type) -> screenScope.launch { attempt { setSchema(name, null, null, emptyMap()) } }
        }
    }

    fun createPropertyOption(name: String, value: String) {
        choosePropertyOptions(name, propertySchema[name]?.type ?: "select", listOf(value))
    }

    fun editPropertyOptions(name: String, edit: OptionsEdit) {
        screenScope.launch {
            attempt { setSchema(name, propertySchema[name]?.type, edit.options, edit.renames) }
        }
    }
}
