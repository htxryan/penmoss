package app.penmoss.ui

import android.content.Context
import android.net.Uri
import android.view.Window
import androidx.activity.compose.BackHandler
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import app.penmoss.BuildConfig
import app.penmoss.NotebookGraph
import app.penmoss.capture.Captures
import app.penmoss.engine.api.NewBaseChoice
import app.penmoss.engine.api.PluginKindSummary
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.engine.search.SearchNavCore
import app.penmoss.engine.settings.Bookmark
import app.penmoss.engine.settings.Bookmarks
import app.penmoss.feedback.NoteExtras
import app.penmoss.feedback.feedbackActivity
import app.penmoss.ui.bases.NewBaseAsk
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.LocalNoteSelection
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteSelection
import app.penmoss.ui.common.Picked
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SelectionBar
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.copyText
import app.penmoss.ui.common.moveNotesToTrashWithUndo
import app.penmoss.ui.common.say
import app.penmoss.ui.folders.ClashChoice
import app.penmoss.ui.folders.FolderClash
import app.penmoss.ui.folders.TransferJob
import app.penmoss.ui.folders.folderRoutes
import app.penmoss.ui.home.homeRoutes
import app.penmoss.ui.note.AgentReference
import app.penmoss.ui.note.agentReferenceIn
import app.penmoss.ui.note.toggleQuickAccess
import app.penmoss.ui.plugins.NewItemChoice
import app.penmoss.ui.settings.SettingsRoutes
import app.penmoss.ui.tags.TAG_UNDO_MS
import app.penmoss.ui.tags.TagNotesTarget
import app.penmoss.ui.trash.moveToTrashWithUndo
import app.penmoss.ui.trash.trashRefusedMessage
import app.penmoss.updates.ReleaseNotesStore
import app.penmoss.updates.updatedNotice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * What a git notebook's screens share (A6): the navigation ([navActions]), the snackbar over every
 * screen, the lists' selection, and the app-wide sheets and dialogs ([sheets]). The routes
 * ([homeRoutes], [folderRoutes] and the rest) take it instead of a lambda for each of these;
 * [RootDialogs] draws the dialogs [sheets] holds.
 */
@Stable
internal class RootUi(
    val graph: NotebookGraph,
    val nav: NavHostController,
    val context: Context,
    /** The lists' selection mode (T42 on Android, NT26, A652), which their rows join. */
    val selection: NoteSelection,
    /** The window feedback captures (A801). */
    window: Window?,
    /**
     * The screens' own scope (A6): work they start only to show something (a folder looked up for
     * the picker, a copy, feedback's context) ends with them. Work the person asked for that must
     * finish if they leave meanwhile goes on the notebook's process scope ([keep]).
     */
    private val screenScope: CoroutineScope,
) {
    /** Says what happened to a note over every screen, with Undo (Move to Trash, NT12). */
    val snackbar = SnackbarHostState()

    /**
     * A write the person asked for, which finishes even if they leave the screen meanwhile: on
     * the notebook's process scope with its failure reported (A1467), on the main thread. What
     * it did is said on the screens' snackbar ([say]).
     */
    private fun keep(block: suspend CoroutineScope.() -> Unit) {
        graph.device.launchReporting(Dispatchers.Main.immediate, block)
    }

    /** Navigation and feedback actions shared across screens (PEN-412). */
    val navActions = RootNav(graph, nav, window, screenScope, ::keep, ::say)

    /** App-wide dialog and sheet state and actions (PEN-412). */
    val sheets = RootSheets(
        graph = graph,
        selection = selection,
        snackbar = snackbar,
        screenScope = screenScope,
        keep = ::keep,
        say = ::say,
        openNote = navActions::openNote,
        newNote = navActions::newNote,
    )

    var choosing: Choosing?
        get() = sheets.choosing
        set(value) { sheets.choosing = value }
    var acting: NoteItem?
        get() = sheets.acting
        set(value) { sheets.acting = value }
    var folderActing: FolderItem?
        get() = sheets.folderActing
        set(value) { sheets.folderActing = value }

    /** The folder's menu from its own screen, whose ⋮ it is. */
    fun openFolderMenu(folder: FolderItem, canReorder: Boolean) {
        sheets.folderMenu = FolderMenu(folder, ofScreen = true, canReorder = canReorder)
    }
    var folderKeyCounter: FolderItem?
        get() = sheets.folderKeyCounter
        set(value) { sheets.folderKeyCounter = value }
    var folderMigratingKeys: FolderItem?
        get() = sheets.folderMigratingKeys
        set(value) { sheets.folderMigratingKeys = value }
    var tagging: TagNotesTarget?
        get() = sheets.tagging
        set(value) { sheets.tagging = value }
    var folderNaming: FolderNaming?
        get() = sheets.folderNaming
        set(value) { sheets.folderNaming = value }
    var folderDeleting: FolderItem?
        get() = sheets.folderDeleting
        set(value) { sheets.folderDeleting = value }
    var folderClash: FolderClash?
        get() = sheets.folderClash
        set(value) { sheets.folderClash = value }
    var transferring: TransferJob?
        get() = sheets.transferring
        set(value) { sheets.transferring = value }
    var homeReordering: Boolean
        get() = sheets.homeReordering
        set(value) { sheets.homeReordering = value }
    var folderReordering: String?
        get() = sheets.folderReordering
        set(value) { sheets.folderReordering = value }
    var templatePick: TemplatePick?
        get() = sheets.templatePick
        set(value) { sheets.templatePick = value }
    var newBaseAsk: NewBaseAsk?
        get() = sheets.newBaseAsk
        set(value) { sheets.newBaseAsk = value }
    var creatable: List<PluginKindSummary>
        get() = sheets.creatable
        set(value) { sheets.creatable = value }
    var newItemAsk: NewItemAsk?
        get() = sheets.newItemAsk
        set(value) { sheets.newItemAsk = value }

    fun openNote(id: String) = navActions.openNote(id)
    fun openNoteAt(id: String, heading: String?) = navActions.openNoteAt(id, heading)
    fun newNote(folder: String?) = navActions.newNote(folder)
    fun newNoteFromTemplate(folder: String?, templateId: String) = navActions.newNoteFromTemplate(folder, templateId)
    fun openRandomNote(folderId: String? = null) = navActions.openRandomNote(folderId)
    fun openPeriodic(kind: PeriodKind, day: String?) = navActions.openPeriodic(kind, day)
    fun openTag(tag: String) = navActions.openTag(tag)
    fun openFolderFromNote(folder: String?) = navActions.openFolderFromNote(folder)
    fun openFeedback(from: String, noteId: String?, extras: NoteExtras?, panel: String?, settle: Long) =
        navActions.openFeedback(from, noteId, extras, panel, settle)

    fun tagSelected(picked: List<Picked>, add: Boolean) = sheets.tagSelected(picked, add)
    fun tagFolder(folder: FolderItem, add: Boolean) = sheets.tagFolder(folder, add)
    suspend fun applyTag(target: TagNotesTarget, tag: String): String? = sheets.applyTag(target, tag)
    fun moveFromList(note: NoteItem) = sheets.moveFromList(note)
    fun moveSelected(picked: List<Picked>) = sheets.moveSelected(picked)
    fun newNoteBeside(noteId: String) = sheets.newNoteBeside(noteId)
    fun newFolderBeside(noteId: String) = sheets.newFolderBeside(noteId)
    fun setFolderAi(id: String, value: String) = sheets.setFolderAi(id, value)
    fun describeAll(folderId: String?) = sheets.describeAll(folderId)
    fun createFolder(name: String, parent: String?) = sheets.createFolder(name, parent)
    fun renameFolder(id: String, name: String) = sheets.renameFolder(id, name)
    fun moveFolder(id: String, parent: String?) = sheets.moveFolder(id, parent)
    fun resolveClash(clash: FolderClash, choice: ClashChoice) = sheets.resolveClash(clash, choice)
    fun sortFolder(id: String?, mode: String) = sheets.sortFolder(id, mode)
    fun reorderFolder(id: String, before: String?, after: String?) = sheets.reorderFolder(id, before, after)
    fun reorderNote(id: String, before: String?, after: String?) = sheets.reorderNote(id, before, after)
    fun deleteFolder(folder: FolderItem) = sheets.deleteFolder(folder)
    fun duplicate(noteId: String) = sheets.duplicate(noteId)
    fun newBase(folderId: String?) = sheets.newBase(folderId)
    fun makeBase(folderId: String?, title: String? = null, choice: NewBaseChoice? = null) = sheets.makeBase(folderId, title, choice)
    fun refreshPlugins() = sheets.refreshPlugins()
    fun newItem(folderId: String?, kind: PluginKindSummary) = sheets.newItem(folderId, kind)
    fun makeItem(ask: NewItemAsk, choice: NewItemChoice) = sheets.makeItem(ask, choice)
    fun newPage(folderId: String?) = sheets.newPage(folderId)
    fun transferNote(note: NoteItem, move: Boolean) = sheets.transferNote(note, move)
    fun transferSelected(picked: List<Picked>, move: Boolean) = sheets.transferSelected(picked, move)
    fun transferFolder(folder: FolderItem, move: Boolean) = sheets.transferFolder(folder, move)
    fun transfer(job: TransferJob, toLocalId: String, folder: String?, tags: Boolean) = sheets.transfer(job, toLocalId, folder, tags)
    fun moveNote(noteId: String, folder: String?) = sheets.moveNote(noteId, folder)
    fun moveNotes(picked: List<Picked>, folder: String?) = sheets.moveNotes(picked, folder)

    /** A long press on a note in a list starts selection mode (T42 on Android, NT26, A652). */
    fun startSelection(note: NoteItem) = selection.start(note)

    /** Adds the folder [folderId] to Quick Access, or removes it (PEN-370), saying so. */
    fun bookmarkFolder(folderId: String) {
        val now = graph.device.settings.value
        val said = if (!now.known) {
            "Quick Access can be changed once the phone has synced with Penmoss." to SnackbarTone.Error
        } else {
            val there = Bookmarks.flat(now.settings.bookmarks)
                .firstOrNull { it is Bookmark.Folder && it.folderId == folderId }
            val ok = graph.device.changeBookmarks { list ->
                if (there != null) Bookmarks.removed(list, there.id)
                else Bookmarks.added(list, Bookmark.Folder(Bookmarks.newId("folder"), folderId))
            }
            when {
                !ok -> "Quick Access is full: it holds ${SearchNavCore.MAX_BOOKMARKS} bookmarks. Remove one to add this folder." to SnackbarTone.Error
                there != null -> "Removed from Quick Access." to SnackbarTone.Done
                else -> "Added to Quick Access." to SnackbarTone.Done
            }
        }
        graph.device.scope.launch { snackbar.say(said.first, said.second) }
    }

    // Outlives the screen: the move to Trash the person asked for, and its Undo, over every screen.
    fun trashNote(id: String) = graph.device.scope.moveToTrashWithUndo(graph.store, { graph.sync.requestSync() }, snackbar, id)

    // Outlives the screen, as one note's move to Trash does.
    fun trashNotes(ids: List<String>) = graph.device.scope.moveNotesToTrashWithUndo(graph.store, { graph.sync.requestSync() }, snackbar, ids)

    /** Copy Agent Reference from a list (T52 item 4): read from Room, said over every screen. */
    fun copyAgentReference(id: String) {
        screenScope.launch {
            val said = agentReferenceIn(graph, id)?.let { AgentReference.copy(context, it) }
                ?: "This note isn’t on this phone any more"
            snackbar.currentSnackbarData?.dismiss()
            snackbar.say(said, if (said == AgentReference.COPIED) SnackbarTone.Done else SnackbarTone.Error)
        }
    }

    /**
     * Says what an action did on the snackbar over every screen (A1535), in place of the one
     * showing, as the web's toasts replace each other. On the screens' scope: with the screens
     * gone there is no snackbar to show, and nothing waits on one.
     */
    fun say(said: Said) {
        screenScope.launch {
            snackbar.currentSnackbarData?.dismiss()
            snackbar.say(said.text, said.tone)
        }
    }

    /**
     * [said] with Undo for [TAG_UNDO_MS], as the Mac's toast (a base's Set Property…); a press
     * runs [undo], and what it says, if anything, is said next.
     */
    fun sayUndoable(said: Said, undo: suspend () -> Said?) {
        screenScope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val undone = withTimeoutOrNull(TAG_UNDO_MS) {
                snackbar.say(said.text, said.tone, actionLabel = "Undo", duration = SnackbarDuration.Indefinite)
            } == SnackbarResult.ActionPerformed
            if (!undone) {
                snackbar.currentSnackbarData?.dismiss()
                return@launch
            }
            val back = undo() ?: return@launch
            snackbar.say(back.text, back.tone)
        }
    }

    /** Puts refused captures' text on the clipboard, one after another (A345), and says so. */
    fun copyCaptures(captures: List<Captures.Refused>) {
        val text = captures.joinToString("\n\n---\n\n") { it.text }
        context.copyText("Penmoss captures", text)
        say(Said(if (captures.size == 1) "Copied the capture." else "Copied ${captures.size} captures.", SnackbarTone.Done))
    }
}

/** The screens' shared state (A6), for as long as [nav] shows [graph]'s screens. */
@Composable
internal fun rememberRootUi(graph: NotebookGraph, nav: NavHostController): RootUi {
    val context = LocalContext.current
    val selection = LocalNoteSelection.current ?: remember { NoteSelection() }
    val screenScope = rememberCoroutineScope()
    val root = remember(graph, nav, context, selection) { RootUi(graph, nav, context, selection, context.feedbackActivity()?.window, screenScope) }
    // The plugins on here (PEN-296), for New <Kind>…: again whenever their state changes.
    LaunchedEffect(root) { graph.store.settings.observePluginStates().collect { root.refreshPlugins() } }
    return root
}

/**
 * What the screens hear over every screen (A6): a move to Trash or a folder change a restore or
 * the engine overruled, the version having changed, and feedback once sent.
 */
@Composable
internal fun RootNotices(root: RootUi) {
    val graph = root.graph
    val context = root.context
    // A move to Trash a restore elsewhere overruled (409 `restored_since`, A430): said once,
    // also when a background pass met it while the app was closed (kept in the database).
    LaunchedEffect(graph.store) {
        graph.store.trash.observeTrashNotices().collect { notices ->
            val notice = notices.firstOrNull() ?: return@collect
            graph.store.trash.trashNoticeShown(notice.id)
            root.snackbar.say(trashRefusedMessage(notice.title), SnackbarTone.Error, duration = SnackbarDuration.Long)
        }
    }
    // After the version changed (PEN-109): once, when this version has notes for Android, a
    // snackbar says so, with What's New. A fresh install records its version and says nothing.
    LaunchedEffect(Unit) {
        val version = BuildConfig.VERSION_NAME
        val (store, updatedFrom) = withContext(Dispatchers.IO) { ReleaseNotesStore.get(context).let { it to it.updatedFrom(version) } }
        val from = updatedFrom ?: return@LaunchedEffect
        store.load()
        store.refresh(version)
        val label = updatedNotice(store.notes.value, version, from) ?: return@LaunchedEffect
        val result = root.snackbar.showSnackbar("Updated to $label", actionLabel = "What’s New", duration = SnackbarDuration.Long)
        store.acknowledge(version)
        if (result == SnackbarResult.ActionPerformed) root.nav.open(SettingsRoutes.WHATS_NEW)
    }
    // A folder change the engine refused because the folder is gone there (dropped, A443): said
    // once, also when a background pass met it while the app was closed (kept in the database).
    LaunchedEffect(graph.store) {
        graph.store.folders.observeFolderNotices().collect { notices ->
            val notice = notices.firstOrNull() ?: return@collect
            graph.store.folders.dismissFolderNotice(notice)
            root.snackbar.say(notice, SnackbarTone.Error, duration = SnackbarDuration.Long)
        }
    }
    // Once sent, wherever the app is: "Sent as #123" with a link to the issue (A796).
    LaunchedEffect(graph.feedbackOutbox) {
        graph.feedbackOutbox.sent.collect { filed ->
            val result = root.snackbar.say("Sent as #${filed.number}", SnackbarTone.Info, actionLabel = "Open", dismissEvent = "toast.feedback.dismiss", duration = SnackbarDuration.Long)
            if (result == SnackbarResult.ActionPerformed) {
                attempt { CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(filed.url)) }
            }
        }
    }
}

/** Whether a note is in Quick Access, for its row's menus. */
@Composable
internal fun RootUi.pinnedNote(id: String): Boolean {
    val settings by graph.device.settings.collectAsStateWithLifecycle()
    return id in settings.settings.quickAccess
}

/** Pin to or Unpin from Quick Access, saying which. */
internal fun RootUi.pinNote(id: String) {
    say(Said(toggleQuickAccess(graph, id), SnackbarTone.Done))
}

/** Over the screen's own top bar while notes are chosen (A652); Back ends it first. */
@Composable
internal fun RootSelectionBar(root: RootUi, modifier: Modifier = Modifier) {
    val selection = root.selection
    if (!selection.active) return
    BackHandler { selection.clear() }
    SelectionBar(
        picked = selection.picked,
        onClose = selection::clear,
        onMove = { root.moveSelected(selection.picked) },
        onTrash = {
            val picked = selection.picked
            selection.clear()
            if (picked.size == 1) root.trashNote(picked.single().id)
            else root.trashNotes(picked.map { it.id })
        },
        onRename = {
            val note = selection.picked.single()
            selection.clear()
            root.nav.open("note/${note.id}?focusTitle=true")
        },
        modifier = modifier,
        // Beside the one note chosen, in its folder (T53 item 12).
        onNewNoteHere = {
            val note = selection.picked.single()
            selection.clear()
            root.newNoteBeside(note.id)
        },
        onNewFolderHere = {
            val note = selection.picked.single()
            selection.clear()
            root.newFolderBeside(note.id)
        },
        onCopyAgentReference = {
            val note = selection.picked.single()
            selection.clear()
            root.copyAgentReference(note.id)
        },
        onDuplicate = { root.duplicate(selection.picked.single().id) },
        onTag = { add -> root.tagSelected(selection.picked, add) },
        pinned = selection.picked.singleOrNull()?.let { root.pinnedNote(it.id) },
        onPin = {
            val note = selection.picked.single()
            selection.clear()
            root.pinNote(note.id)
        },
        onTransfer = transferOffer(root)?.let { { move -> root.transferSelected(selection.picked, move) } },
    )
}

/**
 * Whether Move to Notebook… and Copy to Notebook… are offered (PEN-217): only with another
 * notebook on this phone, as the Mac offers them only with another notebook open. Null: not.
 */
@Composable
internal fun transferOffer(root: RootUi): List<GitNotebookView>? {
    val hub = remember(root.graph) { runCatching { root.graph.device.git }.getOrNull() } ?: return null
    val notebooks by hub.list.collectAsStateWithLifecycle()
    return notebooks.filter { it.localId != root.graph.localId }.takeIf { it.isNotEmpty() }
}
