package app.penmoss.ui.note

import android.net.Uri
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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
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
import app.penmoss.editor.NotePages
import app.penmoss.editor.SelectionWebView
import app.penmoss.engine.bridge.BlockPurpose
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.CopyFormat
import app.penmoss.engine.bridge.CopyScope
import app.penmoss.engine.bridge.DraftSource
import app.penmoss.engine.bridge.DrawingAction
import app.penmoss.engine.bridge.DrawingToEditor
import app.penmoss.engine.bridge.FormatCommand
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
import app.penmoss.ui.plugins.OpenLinkDialog
import app.penmoss.ui.plugins.rememberFeatureOn
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map

/**
 * An open note (T32; the writing screen, T33): the native top bar, the editor
 * WebView, and the formatting bar. State and orchestration live in [NoteScreenModel]
 * (A6, PEN-412); this draws it.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun NoteRoute(
    graph: NotebookGraph,
    noteId: String,
    nav: NoteNav,
    launch: NoteLaunch = NoteLaunch(),
) {
    val note = rememberNoteScreenModel(graph, noteId, nav, launch)
    val homepageOn = rememberFeatureOn(graph, PluginFeatures.HOMEPAGE)
    val footnotesOn = rememberFeatureOn(graph, PluginFeatures.FOOTNOTES_TAB)
    TrackNotePanel(note.panel != null)
    val controller = note.controller
    val tools = note.tools
    val state = note.editor
    val format = note.format
    val source = note.source

    BackHandler(enabled = format.menu && state.phase == EditorUiState.Phase.READY) { controller.dismissMenu() }
    BackHandler(enabled = note.finding) { note.finding = false }
    BackHandler(enabled = note.lightbox && !note.rendererGone) { note.channel.send(BridgeProtocol.encode(ToEditor.CloseLightbox)) }
    val finishDrawing = { action: DrawingAction -> note.channel.send(BridgeProtocol.encode(DrawingToEditor.Finish(action))) }
    BackHandler(enabled = note.drawing != null && !note.rendererGone) { if (!note.drawingSaving) finishDrawing(DrawingAction.DONE) }
    val drawingDialog = rememberTrackedDialog("drawing", open = note.drawing != null)
    val appCommands = LocalAppCommands.current
    val screenContext = LocalContext.current
    val notebookSettings by graph.settings.collectAsStateWithLifecycle()
    val openInBrowser: (() -> Unit)? = notebookSettings.settings.relayUrl?.let { origin ->
        {
            EditorWebView.openExternally(
                screenContext,
                Uri.parse(DeepLinks.relayNoteUrl(origin, noteId)),
                forceBrowser = true,
            )
        }
    }

    NoteCommands(
        controller,
        ready = note.ready && note.drawing == null,
        editable = note.editable,
        launcherNote = if (!note.makingPeriodic && note.ready) noteId to state.title else null,
        nav = if (note.makingPeriodic) null else note.periodicNav,
        actions = NoteActions(
            trash = note::trash,
            move = note::startMove,
            history = { note.togglePanel(PanelTab.HISTORY) },
            saveVersion = note::saveVersion,
            tags = { note.tagging = true },
            openPeriodic = nav.onOpenPeriodic,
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
    val blockPlugins = rememberNoteBlocks(graph, note.channel, note.ready)
    val inserting by NoteInserts.pending.collectAsStateWithLifecycle()
    LaunchedEffect(inserting, note.ready) {
        val pending = inserting ?: return@LaunchedEffect
        if (pending.noteId != noteId || !note.ready) return@LaunchedEffect
        NoteInserts.taken(pending, note.tools.insert(pending.item))
    }
    LaunchedEffect(note.baseLayouts, note.drawing, note.lightbox) { note.baseLayouts.hide(note.drawing != null || note.lightbox) }

    note.baseLayouts.link?.let { (plugin, url) ->
        OpenLinkDialog(
            plugin,
            url,
            onOpen = {
                note.baseLayouts.link = null
                EditorWebView.openExternally(screenContext, Uri.parse(url))
            },
        ) { note.baseLayouts.link = null }
    }
    note.blockLink?.let { link ->
        OpenLinkDialog(
            link.pluginId?.let(blockPlugins::get) ?: "A plugin",
            link.url,
            onOpen = {
                note.blockLink = null
                EditorWebView.openExternally(screenContext, Uri.parse(link.url))
            },
        ) { note.blockLink = null }
    }

    Scaffold(
        topBar = {
            NoteTopBar(
                note = note,
                commentsOpen = commentsState.open.takeIf { commentsState.known },
                openInBrowser = openInBrowser,
                homepageOn = homepageOn,
                finishDrawing = finishDrawing,
            )
        },
        snackbarHost = { SnackbarHost(note.snackbar) { PenmossSnackbar(it) } },
    ) { padding ->
        val noteKey = note.placed?.noteKey?.takeIf { LocalNoteKeys.current }
        val colliding by remember(noteKey, noteId) {
            if (noteKey != null) graph.database.notes().observeNotesWithKey(noteKey).map { rows -> rows.filter { it.id != noteId } }
            else flowOf(emptyList())
        }.collectAsStateWithLifecycle(emptyList())

        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding()) {
            note.ownCopy?.takeIf { note.drawing == null }?.let { copy ->
                CopyNotice(copy.title, onOpen = { nav.onOpenNote(copy.id) }, onDismiss = { note.ownCopy = null })
            }
            if (!note.makingPeriodic && noteKey != null && !note.lightbox && note.drawing == null) {
                NoteKeyHeader(note, noteKey, colliding.map { it.id to it.title })
            }
            val periodNav = note.periodicNav
            if (!note.makingPeriodic && periodNav != null && !note.lightbox && note.drawing == null) {
                val marks by remember { graph.store.periodic.observeJournalMarks().map(::journalMarksOf).distinctUntilChanged() }
                    .collectAsStateWithLifecycle(JournalMarks())
                PeriodNavRow(periodNav, onOpenPeriodic = nav.onOpenPeriodic, marks = marks)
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
                                    onMessage = { raw -> note.onPageMessage(raw, drawingDialog::done) },
                                    onRendererGone = note::onRendererGone,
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
                    onEditSymbols = { appCommands.run("app.symbols", source = "button") },
                )
            }
        }
    }

    if (note.editingKey) {
        val currentKey = note.placed?.noteKey?.takeIf { LocalNoteKeys.current }
        EditNoteKeyDialog(
            currentKey = currentKey,
            busy = note.keyBusy,
            onSave = note::saveNoteKey,
            onDismiss = { note.editingKey = false },
        )
    }
    NoteDialogs(note)
    NoteComposerDialogs(note, onTemplatesFolder = { appCommands.run("app.templates", source = "button") })
    note.panel?.let { tab ->
        NotePanelHost(note, tab, openComments = if (commentsState.known) commentsState.open else 0)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NoteTopBar(
    note: NoteScreenModel,
    commentsOpen: Int?,
    openInBrowser: (() -> Unit)?,
    homepageOn: Boolean,
    finishDrawing: (DrawingAction) -> Unit,
) {
    val drawing = note.drawing
    if (drawing != null) {
        DrawingBar(
            drawing,
            saving = note.drawingSaving,
            onCancel = { finishDrawing(DrawingAction.CANCEL) },
            onDone = { finishDrawing(DrawingAction.DONE) },
        )
        return
    }
    if (note.lightbox) return
    val ready = note.ready
    TopAppBar(
        title = {
            if (note.makingPeriodic) {
                Text(periodicTitle(note.periodic))
            } else {
                BreadcrumbBar(
                    path = note.crumbs,
                    onOpenFolder = note.nav.onOpenFolder,
                    notebook = note.graph.name,
                )
            }
        },
        navigationIcon = { BackButton(note.nav.onBack) },
        actions = {
            if (!note.makingPeriodic) {
                InfoButton(linked = note.linkingHere.size, onClick = { note.openPanel(PanelTab.METADATA) })
                NoteSyncIcon(note.noteSync, onClick = { note.explaining = true })
                NoteMenu(
                    open = note.menu,
                    onOpen = { note.menu = it },
                    ready = ready,
                    onPanel = note::openPanel,
                    source = note.source,
                    onSource = note.tools::setSource,
                    onCopy = { note.tools.copy(it, CopyScope.NOTE) },
                    onFind = { note.openFind() },
                    onFindReplace = { note.openFind(replace = true) },
                    onFoldAll = { note.controller.format(FormatCommand.FOLD_ALL) },
                    onUnfoldAll = { note.controller.format(FormatCommand.UNFOLD_ALL) },
                    onCount = { note.counting = true },
                    pinned = note.pinned,
                    onPin = note::pin,
                    onBookmarkHeading = note::startHeadingBookmark,
                    canMove = note.editor.phase != EditorUiState.Phase.GONE && (note.create == null || ready),
                    onMove = note::startMove,
                    onTrash = note::trash,
                    openComments = commentsOpen,
                    onCopyAgentReference = note.copyAgentReference,
                    onOpenInBrowser = openInBrowser,
                    onSetHomepage = (note::setHomepage).takeIf { homepageOn },
                    onInsertTemplate = { note.pickingTemplate = true }.takeIf { note.editable },
                    onExtract = { note.startExtract() }.takeIf { note.editable },
                    onMerge = { note.mergePicking = true }.takeIf { note.create == null || ready },
                )
            }
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NoteKeyHeader(note: NoteScreenModel, noteKey: String, colliding: List<Pair<String, String>>) {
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
            onClick = { note.copyKey(noteKey) },
        )
    }
    if (colliding.isEmpty()) return
    Column(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.errorContainer)
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag("noteKeyConflictBanner"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            "Duplicate key $noteKey — also used by ${colliding.joinToString(", ") { (_, title) -> Items.noteTitle(title) }}",
            style = MaterialTheme.roles.item,
            color = MaterialTheme.colorScheme.onErrorContainer,
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            FilledTonalButton(
                enabled = !note.keyBusy,
                onClick = trackedClick("note.key.conflict-reassign", note::reassignKey),
                modifier = Modifier.testTag("noteKeyConflictReassign"),
            ) { Text("Reassign to Next") }
            TextButton(
                enabled = !note.keyBusy,
                onClick = trackedClick("note.key.conflict-edit") { note.editingKey = true },
                modifier = Modifier.testTag("noteKeyConflictEdit"),
            ) { Text("Edit Key…") }
            colliding.firstOrNull()?.let { (otherId, _) ->
                TextButton(
                    onClick = trackedClick("note.key.conflict-open") { note.nav.onOpenNote(otherId) },
                ) { Text("Open Duplicate") }
            }
        }
    }
}

/** What opens over the note (A6): Word Count, the block sheet, the sync icon's explanation, the move picker, tags and a link. */
@Composable
private fun NoteDialogs(note: NoteScreenModel) {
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
    if (note.explaining) NoteSyncExplanation(note.noteSync, note.nav.onSyncStorage, onRetryPictures = note::retryPictures, onDismiss = { note.explaining = false })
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

/** Templates and Note Composer dialogs over the note (PEN-363, PEN-373). */
@Composable
private fun NoteComposerDialogs(note: NoteScreenModel, onTemplatesFolder: () -> Unit) {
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
            onMerge = note::merge,
            onDismiss = { note.mergeInto = null },
        )
    }
}
