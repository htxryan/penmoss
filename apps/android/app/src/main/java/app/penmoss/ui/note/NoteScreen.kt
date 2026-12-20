package app.penmoss.ui.note

import android.content.ClipData
import android.content.ClipboardManager
import android.view.View
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.TrackNotePanel
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.editor.EditorUiState
import app.penmoss.editor.EditorWebView
import app.penmoss.editor.NewNoteRequest
import app.penmoss.editor.NotePages
import app.penmoss.editor.PeriodicNoteRequest
import app.penmoss.editor.SelectionWebView
import app.penmoss.engine.bridge.BlockPurpose
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.CopyFormat
import app.penmoss.engine.bridge.CopyScope
import app.penmoss.engine.bridge.DraftSource
import app.penmoss.engine.bridge.DrawingAction
import app.penmoss.engine.bridge.DrawingFromEditor
import app.penmoss.engine.bridge.DrawingToEditor
import app.penmoss.engine.bridge.FormatCommand
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.notes.DeepLinks
import app.penmoss.engine.notes.Tags
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.FilledTonalButton
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.LocalNoteKeys
import app.penmoss.ui.common.PenmossSnackbar
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.folders.BreadcrumbBar
import app.penmoss.ui.folders.EditNoteKeyDialog
import app.penmoss.ui.folders.FolderPickerFor
import app.penmoss.ui.folders.TagSheet
import app.penmoss.ui.folders.refreshTagList
import app.penmoss.ui.journal.JournalMarks
import app.penmoss.ui.journal.journalMarksOf
import app.penmoss.ui.keys.LocalAppCommands
import app.penmoss.ui.keys.NoteActions
import app.penmoss.ui.keys.NoteCommands
import app.penmoss.ui.open
import app.penmoss.ui.plugins.OpenLinkDialog
import app.penmoss.ui.plugins.rememberFeatureOn
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * An open note (T32; the writing screen, T33): the native top bar, the editor
 * WebView, and the formatting bar, which moves up with the keyboard while the
 * WebView shrinks above it, so the caret stays in view (A301, A307). Back first
 * closes a menu the editor has open (A302); otherwise it leaves the note, and
 * its last edits are stored before the WebView goes.
 *
 * The top bar's menu (T38) moves the note to another folder and shows its tags;
 * with [create], the screen opens on a new note the editor makes, offline too.
 * What it shows and does is [NoteScreenState]'s (A6); this draws it.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun NoteRoute(
    graph: NotebookGraph,
    noteId: String,
    onBack: () -> Unit,
    onOpenNote: (String) -> Unit,
    /** A `#tag` tapped in the note (T40 P6, TG5): its notes. */
    onOpenTag: (String) -> Unit = {},
    create: NewNoteRequest? = null,
    /** The new note [create] asked for is stored: this screen must never make it again (S4). */
    onMade: () -> Unit = {},
    /** The sync icon's explanation offers Sync and storage (PL10). */
    onSyncStorage: () -> Unit = {},
    /** Move to Trash (T40 P3a, NT12): the screen leaves, then the note goes, with Undo. */
    onTrash: () -> Unit = {},
    /** Rename from a list (T40 P4, NT10): the caret starts in the title. */
    focusTitle: Boolean = false,
    /** The breadcrumb's folder (T40 P4, NT11): null is the top level, Home. */
    onOpenFolder: (String?) -> Unit = {},
    /**
     * A daily or weekly note to make as this screen opens (T40 P5, JR1, JR2): the editor page
     * makes it with the synced time zone and template, offline too; the screen is transient
     * and the note itself opens once made ([onPeriodicMade]).
     */
    periodic: PeriodicNoteRequest? = null,
    /** The note [periodic] asked for is stored (or was held): open it instead of this screen. */
    onPeriodicMade: (String) -> Unit = {},
    /** A neighbour of the open periodic note (T40 P5, JR4): its kind and an explicit day. */
    onOpenPeriodic: (PeriodKind, String) -> Unit = { _, _ -> },
    /** The heading a link opened this note at (T40 P7, LK3): scrolled to once it shows. */
    heading: String? = null,
    /** A link followed to a heading (T40 P7, LK3): the note, at the heading when there is one. */
    onOpenNoteAt: (String, String?) -> Unit = { id, _ -> onOpenNote(id) },
    /**
     * The note's whole local graph on its own screen (T40 P7, LK8), from the Local Graph tab's
     * Open Full Graph (T51, A936). Send Feedback left the note's menu (A937): Home's ⋮ and
     * Settings → About have it.
     */
    onLocalGraph: () -> Unit = {},
) {
    val note = rememberNoteScreenState(graph, noteId, onOpenNote, onOpenTag, create, onMade, focusTitle, periodic, onPeriodicMade, heading, onOpenNoteAt, onOpenDay = { day -> onOpenPeriodic(PeriodKind.DAILY, day) })
    // Set as Homepage while the Homepage plugin is on in the Primary Notebook (PEN-389).
    val homepageOn = rememberFeatureOn(graph, PluginFeatures.HOMEPAGE)
    // Show or Hide the Note's Footnotes while the Footnotes Tab plugin is on here (PEN-389).
    val footnotesOn = rememberFeatureOn(graph, PluginFeatures.FOOTNOTES_TAB)
    // Its panel open or closed, in the layout usage analytics records (PEN-174).
    TrackNotePanel(note.panel != null)
    val controller = note.controller
    val tools = note.tools
    val state = note.editor
    val format = note.format
    val source = note.source
    // Back closes the editor's own menu first, as Escape does on the web (A302).
    BackHandler(enabled = format.menu && state.phase == EditorUiState.Phase.READY) { controller.dismissMenu() }
    BackHandler(enabled = note.finding) { note.finding = false }
    BackHandler(enabled = note.lightbox && !note.rendererGone) { note.channel.send(BridgeProtocol.encode(ToEditor.CloseLightbox)) }
    // The drawing editor (PEN-189): Back keeps the drawing, as Done does and the Mac's Back does.
    val finishDrawing = { action: DrawingAction -> note.channel.send(BridgeProtocol.encode(DrawingToEditor.Finish(action))) }
    BackHandler(enabled = note.drawing != null && !note.rendererGone) { if (!note.drawingSaving) finishDrawing(DrawingAction.DONE) }
    // Counted as the Mac's drawing dialog is: done when Done kept a drawing, cancel otherwise.
    val drawingDialog = rememberTrackedDialog("drawing", open = note.drawing != null)
    val appCommands = LocalAppCommands.current
    val screenContext = LocalContext.current
    val notebookSettings by graph.settings.collectAsStateWithLifecycle()
    val openInBrowser: (() -> Unit)? = notebookSettings.settings.relayUrl?.let { origin ->
        {
            EditorWebView.openExternally(
                screenContext,
                android.net.Uri.parse(DeepLinks.relayNoteUrl(origin, noteId)),
                forceBrowser = true,
            )
        }
    }
    // A hardware keyboard's commands for this note, and the page's dispatcher (T40 P9, A493, A494).
    NoteCommands(
        controller,
        // Held while the drawing editor is open: a keyboard's keys are the drawing's (PEN-189).
        ready = note.ready && note.drawing == null,
        editable = note.editable,
        launcherNote = if (!note.makingPeriodic && note.ready) noteId to state.title else null,
        nav = if (note.makingPeriodic) null else note.periodicNav,
        actions = NoteActions(
            trash = { note.trash(onTrash) },
            move = note::startMove,
            history = { note.togglePanel(PanelTab.HISTORY) },
            saveVersion = note::saveVersion,
            tags = { note.tagging = true },
            openPeriodic = onOpenPeriodic,
            copyMarkdown = { tools.copy(CopyFormat.MARKDOWN, CopyScope.NOTE) },
            copyRich = { tools.copy(CopyFormat.RICH, CopyScope.NOTE) },
            toggleSource = { tools.setSource(!source) },
            info = { note.togglePanel(PanelTab.METADATA) },
            backlinks = { note.togglePanel(PanelTab.BACKLINKS) },
            footnotes = { if (footnotesOn) note.togglePanel(PanelTab.FOOTNOTES) },
            localGraph = { note.togglePanel(PanelTab.GRAPH) },
            comments = { note.togglePanel(PanelTab.COMMENTS) },
            pinQuickAccess = note::pin,
            bookmarkHeading = note::startHeadingBookmark,
            copyAgentReference = note.copyAgentReference,
            openInBrowser = openInBrowser,
            setHomepage = (note::setHomepage).takeIf { homepageOn },
            addNoteComment = {
                note.openPanel(PanelTab.COMMENTS)
                note.comments.startDraft(DraftSource.NOTE)
            },
            find = note::openFind,
            insertTemplate = { note.pickingTemplate = true },
            extract = note::startExtract,
            merge = { note.mergePicking = true },
        ),
    )
    val background = MaterialTheme.colorScheme.background.toArgb()
    val commentsState by note.comments.state.collectAsStateWithLifecycle()
    // Plugin blocks (PEN-296 T10): the page offers those of the plugins on here.
    val blockPlugins = rememberNoteBlocks(graph, note.channel, note.ready)
    // One chosen in Search's actions over this note (PEN-296 T5) goes in once the editor shows.
    val inserting by NoteInserts.pending.collectAsStateWithLifecycle()
    LaunchedEffect(inserting, note.ready) {
        val pending = inserting ?: return@LaunchedEffect
        if (pending.noteId != noteId || !note.ready) return@LaunchedEffect
        NoteInserts.taken(pending, note.tools.insert(pending.item))
    }
    // A layout over a base's embed (PEN-375 B6) goes while the page draws over the note's text.
    LaunchedEffect(note.baseLayouts, note.drawing, note.lightbox) { note.baseLayouts.hide(note.drawing != null || note.lightbox) }
    note.baseLayouts.link?.let { (plugin, url) ->
        val context = LocalContext.current
        OpenLinkDialog(
            plugin,
            url,
            onOpen = {
                note.baseLayouts.link = null
                EditorWebView.openExternally(context, android.net.Uri.parse(url))
            },
        ) { note.baseLayouts.link = null }
    }
    note.blockLink?.let { link ->
        val context = LocalContext.current
        OpenLinkDialog(
            link.pluginId?.let(blockPlugins::get) ?: "A plugin",
            link.url,
            onOpen = {
                note.blockLink = null
                EditorWebView.openExternally(context, android.net.Uri.parse(link.url))
            },
        ) { note.blockLink = null }
    }

    Scaffold(
        topBar = {
            val drawing = note.drawing
            if (drawing != null) {
                DrawingBar(
                    drawing,
                    saving = note.drawingSaving,
                    onCancel = { finishDrawing(DrawingAction.CANCEL) },
                    onDone = { finishDrawing(DrawingAction.DONE) },
                )
            } else if (!note.lightbox) TopAppBar(
                title = {
                    // A periodic screen names what it makes; a note shows its folder path (T40 P4,
                    // NT11): a tap opens the folder, a long press lists levels.
                    if (note.makingPeriodic) {
                        Text(periodicTitle(periodic))
                    } else {
                        // A top-level note names its notebook (T52, as the web's phone app bar):
                        // the git notebook's.
                        BreadcrumbBar(
                            path = note.crumbs,
                            onOpenFolder = onOpenFolder,
                            notebook = graph.name,
                        )
                    }
                },
                navigationIcon = {
                    BackButton(onBack)
                },
                actions = {
                    if (!note.makingPeriodic) {
                        InfoButton(linked = note.linkingHere.size, onClick = { note.openPanel(PanelTab.METADATA) })
                        // Comments left the bar (T53 item 9, A985): the ⋮ menu and the panel's strip open it.
                        NoteSyncIcon(note.noteSync, onClick = { note.explaining = true })
                        val ready = note.ready
                        NoteMenu(
                            open = note.menu,
                            onOpen = { note.menu = it },
                            ready = ready,
                            onPanel = note::openPanel,
                            source = source,
                            onSource = tools::setSource,
                            onCopy = { tools.copy(it, CopyScope.NOTE) },
                            onFind = { note.openFind() },
                            onFindReplace = { note.openFind(replace = true) },
                            onFoldAll = { controller.format(FormatCommand.FOLD_ALL) },
                            onUnfoldAll = { controller.format(FormatCommand.UNFOLD_ALL) },
                            onCount = { note.counting = true },
                            pinned = note.pinned,
                            onPin = note::pin,
                            onBookmarkHeading = note::startHeadingBookmark,
                            // A new note can be moved once it is made (until then it is nowhere).
                            canMove = state.phase != EditorUiState.Phase.GONE && (create == null || ready),
                            onMove = note::startMove,
                            onTrash = { note.trash(onTrash) },
                            openComments = commentsState.open.takeIf { commentsState.known },
                            onCopyAgentReference = note.copyAgentReference,
                            onOpenInBrowser = openInBrowser,
                            onSetHomepage = (note::setHomepage).takeIf { homepageOn },
                            // Templates and Note Composer (PEN-363, PEN-373); a new note can merge once made.
                            onInsertTemplate = { note.pickingTemplate = true }.takeIf { note.editable },
                            onExtract = { note.startExtract() }.takeIf { note.editable },
                            onMerge = { note.mergePicking = true }.takeIf { create == null || ready },
                        )
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(note.snackbar) { PenmossSnackbar(it) } },
    ) { padding ->
        // The keyboard pushes the bar up and shrinks the editor above it (the T2 spike's layout).
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val noteRow by remember(noteId) { graph.database.notes().observe(noteId) }.collectAsStateWithLifecycle(null)
        // No key, chip or duplicate banner while the Note Keys plugin is off (PEN-389).
        val noteKey = noteRow?.noteKey?.takeIf { LocalNoteKeys.current }
        val colliding by remember(noteKey, noteId) {
            if (noteKey != null) graph.database.notes().observeNotesWithKey(noteKey).map { rows -> rows.filter { it.id != noteId } }
            else flowOf(emptyList())
        }.collectAsStateWithLifecycle(emptyList())
        var editingKey by remember(noteId) { mutableStateOf(false) }
        var keyBusy by remember(noteId) { mutableStateOf(false) }

        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding()) {
            note.ownCopy?.takeIf { note.drawing == null }?.let { copy ->
                CopyNotice(copy.title, onOpen = { onOpenNote(copy.id) }, onDismiss = { note.ownCopy = null })
            }
            if (!note.makingPeriodic && noteKey != null && !note.lightbox && note.drawing == null) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    KeyChip(
                        key = noteKey,
                        conflict = colliding.isNotEmpty(),
                        event = "note.key.copy",
                        modifier = Modifier.testTag("noteKeyChip"),
                        onClick = {
                            val clipboard = context.getSystemService(ClipboardManager::class.java)
                            clipboard?.setPrimaryClip(ClipData.newPlainText("Note Key", noteKey))
                            scope.launch { note.snackbar.showSnackbar("Copied $noteKey") }
                        },
                    )
                }
            }
            if (!note.makingPeriodic && noteKey != null && colliding.isNotEmpty() && !note.lightbox && note.drawing == null) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.errorContainer)
                        .padding(horizontal = 16.dp, vertical = 10.dp)
                        .testTag("noteKeyConflictBanner"),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        "Duplicate key $noteKey — also used by ${colliding.joinToString(", ") { Items.noteTitle(it.title) }}",
                        style = MaterialTheme.roles.item,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        FilledTonalButton(
                            enabled = !keyBusy,
                            onClick = trackedClick("note.key.conflict-reassign") {
                                keyBusy = true
                                scope.launch {
                                    runCatching {
                                        val reply = graph.api.setNoteKey(noteId, reassign = true)
                                        graph.database.notes().updateNoteKey(noteId, reply.key)
                                        graph.sync.syncNow()
                                        reply.key
                                    }.onSuccess { nextKey ->
                                        if (nextKey != null) note.snackbar.showSnackbar("Reassigned to $nextKey")
                                    }.onFailure { err ->
                                        note.snackbar.showSnackbar(err.message ?: "Could not reassign key.")
                                    }
                                    keyBusy = false
                                }
                            },
                            modifier = Modifier.testTag("noteKeyConflictReassign"),
                        ) {
                            Text("Reassign to Next")
                        }
                        TextButton(
                            enabled = !keyBusy,
                            onClick = trackedClick("note.key.conflict-edit") { editingKey = true },
                            modifier = Modifier.testTag("noteKeyConflictEdit"),
                        ) {
                            Text("Edit Key…")
                        }
                        colliding.firstOrNull()?.let { other ->
                            TextButton(
                                onClick = trackedClick("note.key.conflict-open") { onOpenNote(other.id) },
                            ) {
                                Text("Open Duplicate")
                            }
                        }
                    }
                }
            }
            if (editingKey) {
                EditNoteKeyDialog(
                    currentKey = noteKey,
                    busy = keyBusy,
                    onSave = { next ->
                        keyBusy = true
                        scope.launch {
                            runCatching {
                                val reply = graph.api.setNoteKey(noteId, key = next)
                                graph.database.notes().updateNoteKey(noteId, reply.key)
                                graph.sync.syncNow()
                            }.onFailure { err ->
                                note.snackbar.showSnackbar(err.message ?: "Could not update key.")
                            }
                            keyBusy = false
                            editingKey = false
                        }
                    },
                    onDismiss = { editingKey = false },
                )
            }
            // On a periodic note, the row under the top bar: the previous and next, the period's
            // name, and the week (or the week's days), as the web shows them (T40 P5, JR4).
            val nav = note.periodicNav
            if (!note.makingPeriodic && nav != null && !note.lightbox && note.drawing == null) {
                // Its Week and day chips marked where the phone holds the note (T40 P9, N4).
                val marks by remember { graph.store.periodic.observeJournalMarks().map(::journalMarksOf).distinctUntilChanged() }
                    .collectAsStateWithLifecycle(JournalMarks())
                PeriodNavRow(nav, onOpenPeriodic = onOpenPeriodic, marks = marks)
            }
            if (note.finding && note.drawing == null) {
                FindBar(
                    remember(noteId) { EditorFind(tools) },
                    state = note.found,
                    onClose = { note.finding = false },
                    request = note.findRequest,
                    refresh = source,
                )
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                NoteBody(state, editorAlive = !note.rendererGone, onRetry = controller::retry, previewOpen = note.previewOpen) { visible ->
                    AndroidView(
                        factory = { context ->
                            graph.device.notePages.create(
                                context,
                                noteId,
                                note.channel,
                                NotePages.Hooks(
                                    onMessage = onMessage@{ raw ->
                                        // A block editor's link (PEN-296 T10): asked about first, never the note's.
                                        if (raw.contains("\"type\":\"ui\"")) {
                                            (PluginProtocol.decodeFromPlugin(raw) as? FromPlugin.OpenLink)?.let { note.blockLink = it }
                                            return@onMessage
                                        }
                                        if (raw.contains("\"lightbox\"")) {
                                            (BridgeProtocol.decodeFromEditor(raw) as? FromEditor.Lightbox)?.let { note.lightbox = it.open }
                                        }
                                        if (raw.contains("\"drawing\"")) {
                                            (BridgeProtocol.decodeFromEditor(raw) as? DrawingFromEditor.Shown)?.let {
                                                if (it.title == null && it.kept) drawingDialog.done()
                                                note.drawingSaving = it.saving
                                                // A note closed now waits for the save to land (PEN-296 T5).
                                                controller.blockSaving = it.saving && it.title != null
                                                note.drawing = it.title
                                            }
                                        }
                                        // A keyboard's keys are the drawing's while it is open (PEN-189).
                                        val heldKey = note.drawing != null && raw.contains("\"command\"") &&
                                            BridgeProtocol.decodeFromEditor(raw) is FromEditor.Command
                                        if (!heldKey) controller.onPageMessage(raw)
                                        note.services.onPageMessage(raw)
                                        note.linked.onPageMessage(raw)
                                        note.linkedBases.onPageMessage(raw)
                                        note.composer.onPageMessage(raw)
                                        note.baseLayouts.onPageMessage(raw)
                                    },
                                    onRendererGone = {
                                        note.rendererGone = true
                                        note.lightbox = false
                                        note.drawing = null
                                        note.drawingSaving = false
                                        note.services.stop()
                                        note.linked.stop()
                                        note.linkedBases.stop()
                                        note.baseLayouts.stop()
                                        controller.pageGone()
                                    },
                                    onBytes = controller::onPageBytes,
                                    picture = { sha, ext ->
                                        graph.attachments.fileFor(sha, ext)?.let { EditorWebView.pictureResponse(it, ext) }
                                    },
                                    onPickImages = note.pickPictures,
                                    onPickFiles = note.pickFiles,
                                    remote = graph.device.webPictures::respond,
                                ),
                            ).also {
                                it.setBackgroundColor(background)
                                (it as? SelectionWebView)?.hooks = note.hooks
                                note.holder[0] = it
                            }
                        },
                        update = {
                            it.setBackgroundColor(background)
                            it.visibility = if (visible) View.VISIBLE else View.INVISIBLE
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
            if (!note.lightbox && note.drawing == null && showsFormatBar(note.editable, source, format)) {
                FormatBar(
                    format,
                    onCommand = controller::format,
                    onLink = { note.linking = true },
                    onPicture = note.pickPictures,
                    onAttach = note.pickFiles,
                    onInsert = { note.sheet = BlockPurpose.INSERT },
                    onBlock = tools::block,
                    onPluginAction = tools::pluginAction,
                    onTurnInto = { note.sheet = BlockPurpose.TURN_INTO },
                    symbols = note.symbols,
                    onSymbol = controller::toggleSymbol,
                    // Settings → Symbols, as the web picker's Edit symbols… (T44, A747).
                    onEditSymbols = { appCommands.run("app.symbols", source = "button") },
                )
            }
        }
    }

    NoteDialogs(note, onSyncStorage)
    NoteComposerDialogs(note, onLeave = onBack, onOpenNote = onOpenNote, onTemplatesFolder = { appCommands.run("app.templates", source = "button") })
    note.panel?.let { tab ->
        NotePanelHost(note, tab, openComments = if (commentsState.known) commentsState.open else 0, onOpenNote = onOpenNote, onLocalGraph = onLocalGraph)
    }
}

/** What opens over the note (A6): Word Count, the block sheet, the sync icon's explanation, the move picker, tags and a link. */
@Composable
private fun NoteDialogs(note: NoteScreenState, onSyncStorage: () -> Unit) {
    val graph = note.graph
    val noteId = note.noteId
    val controller = note.controller
    val tools = note.tools
    if (note.counting) WordCountDialog(note.counts, onDismiss = { note.counting = false })
    note.headingChoices?.let { headings ->
        HeadingBookmarkSheet(headings, onPick = note::addHeadingBookmark, onDismiss = { note.headingChoices = null })
    }
    note.sheet?.let { purpose ->
        BlockSheet(
            purpose,
            note.choices,
            onQuery = { tools.requestBlocks(purpose, it) },
            onPick = { entry ->
                note.sheet = null
                note.focusPage()
                if (purpose == BlockPurpose.INSERT) tools.insert(entry.id) else tools.turnInto(entry.id)
            },
            onDismiss = {
                note.sheet = null
                note.focusPage()
                controller.refocus()
            },
        )
    }
    if (note.explaining) NoteSyncExplanation(note.noteSync, onSyncStorage, onRetryPictures = note::retryPictures, onDismiss = { note.explaining = false })
    note.moving?.let { pick ->
        FolderPickerFor(
            graph,
            title = "Move “${note.editor.title.ifBlank { Items.UNTITLED }}” To…",
            current = pick.current,
            onPick = { folder ->
                note.moving = null
                note.moveTo(folder)
            },
            onDismiss = { note.moving = null },
        )
    }

    if (note.tagging) {
        // Every tag on any note (A577, A656): the phone's index, then what `/api/tags` adds; never
        // the note's own, frontmatter or inline.
        val known by remember(noteId) {
            combine(graph.store.index.observeTagCounts(), graph.store.index.observeTagList(), graph.store.index.observeTagsOf(noteId)) { indexed, listed, ownTags ->
                val own = ownTags.toSet()
                Tags.everyTag(indexed.map { it.tag to it.notes }, listed.map { it.name to it.notes }).filter { it.first !in own }
            }
        }.collectAsStateWithLifecycle(emptyList())
        LaunchedEffect(Unit) { refreshTagList(graph) }
        TagSheet(
            tags = note.tags,
            editable = note.editable,
            known = known,
            onAdd = { tag -> tagRefused(controller.setTag(tag, on = true))?.let(controller::notify) },
            onRemove = { tag -> tagRefused(controller.setTag(tag, on = false))?.let(controller::notify) },
            onDismiss = { note.tagging = false },
        )
    }

    if (note.linking) {
        LinkDialog(
            current = note.format.href,
            onApply = { address ->
                note.linking = false
                note.focusPage()
                controller.format(FormatCommand.LINK, address)
            },
            onDismiss = {
                note.linking = false
                note.focusPage()
                controller.refocus()
            },
        )
    }
}

/**
 * Templates and Note Composer over the note (PEN-363, PEN-373): Insert Template…'s picker (from
 * the ⋮ menu or the + sheet's Template…), a plugin's questions, Extract to New Note… and Merge
 * Into Note….
 */
@Composable
private fun NoteComposerDialogs(note: NoteScreenState, onLeave: () -> Unit, onOpenNote: (String) -> Unit, onTemplatesFolder: () -> Unit) {
    val graph = note.graph
    val composer = note.composer
    LaunchedEffect(composer) { composer.picking.collect { note.pickingTemplate = true } }
    if (note.pickingTemplate) {
        TemplatePickerSheet(
            graph,
            TemplatePickerMode.INSERT,
            onPick = { note.insertTemplate(it.id) },
            onChooseFolder = {
                note.pickingTemplate = false
                onTemplatesFolder()
            },
            onDismiss = {
                note.pickingTemplate = false
                note.focusPage()
            },
        )
    }
    val questions by composer.questions.collectAsStateWithLifecycle()
    questions?.let { ask -> TemplateQuestionsDialog(ask, onAnswer = composer::answer) }
    val extract by composer.extract.collectAsStateWithLifecycle()
    extract?.let { ask ->
        ExtractDialog(
            graph,
            ask,
            startFolder = note.placed?.folderId,
            onExtract = { title, folder, leave ->
                note.focusPage()
                composer.extractTo(title, folder, leave)
            },
            onDismiss = {
                composer.cancelExtract()
                note.focusPage()
            },
        )
    }
    if (note.mergePicking) {
        MergePickerSheet(
            graph,
            note.noteId,
            note.editor.title,
            onPick = { id, title ->
                note.mergePicking = false
                note.mergeInto = id to title
            },
            onDismiss = { note.mergePicking = false },
        )
    }
    note.mergeInto?.let { (_, into) ->
        MergeDialog(
            note.editor.title,
            into,
            busy = note.merging,
            onMerge = { start -> note.merge(start, leave = onLeave, open = onOpenNote) },
            onDismiss = { note.mergeInto = null },
        )
    }
}
