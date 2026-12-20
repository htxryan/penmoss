package app.penmoss.ui

import android.content.Context
import android.net.Uri
import android.view.Window
import androidx.activity.compose.BackHandler
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import app.penmoss.NotebookGraph
import app.penmoss.capture.Captures
import app.penmoss.data.NoteStore
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.feedback.FeedbackRoutes
import app.penmoss.feedback.FeedbackWhere
import app.penmoss.feedback.NoteExtras
import app.penmoss.feedback.WhereFacts
import app.penmoss.feedback.feedbackActivity
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.LocalNoteSelection
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteSelection
import app.penmoss.ui.common.Picked
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SelectionBar
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.copyText
import app.penmoss.ui.common.moveNotesAndSay
import app.penmoss.ui.common.moveNotesToTrashWithUndo
import app.penmoss.ui.common.moveTitle
import app.penmoss.ui.common.say
import app.penmoss.ui.folders.FolderAi
import app.penmoss.ui.folders.FolderDeleteDialog
import app.penmoss.ui.folders.FolderNameDialog
import app.penmoss.ui.folders.FolderPickerFor
import app.penmoss.ui.folders.FolderPickerForMove
import app.penmoss.ui.folders.FolderSheet
import app.penmoss.ui.folders.NewFolderDialog
import app.penmoss.ui.folders.TransferJob
import app.penmoss.ui.folders.TransferPickerFor
import app.penmoss.ui.folders.TransferWords
import app.penmoss.ui.folders.createFolderAndSay
import app.penmoss.ui.folders.deleteFolderAndSay
import app.penmoss.ui.folders.duplicateNote
import app.penmoss.ui.folders.folderRoutes
import app.penmoss.ui.folders.moveFolderAndSay
import app.penmoss.ui.folders.moveNoteAndSay
import app.penmoss.ui.folders.renameFolderAndSay
import app.penmoss.ui.folders.reorderFolderAndSay
import app.penmoss.ui.folders.reorderNoteAndSay
import app.penmoss.ui.folders.sortFolderAndSay
import app.penmoss.ui.folders.transferAndSay
import app.penmoss.ui.home.homeRoutes
import app.penmoss.ui.note.AgentReference
import app.penmoss.ui.note.agentReferenceIn
import app.penmoss.ui.settings.SettingsRoutes
import app.penmoss.ui.tags.TAG_UNDO_MS
import app.penmoss.ui.trash.NoteActionsSheet
import app.penmoss.ui.trash.moveToTrashWithUndo
import app.penmoss.ui.trash.trashRefusedMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * What a git notebook's screens share (A6): the navigation, the snackbar over every screen, the
 * lists' selection, and the app-wide dialogs (the folder picker, a note's and a folder's actions,
 * naming, deleting and turning back a folder). The routes ([homeRoutes], [folderRoutes] and the
 * rest) take it instead of a lambda for each of these; [RootDialogs] draws the dialogs it holds.
 */
@Stable
internal class RootUi(
    val graph: NotebookGraph,
    val nav: NavHostController,
    val context: Context,
    /** The lists' selection mode (T42 on Android, NT26, A652), which their rows join. */
    val selection: NoteSelection,
    /** The window feedback captures (A801). */
    private val window: Window?,
    /**
     * The screens' own scope (A6): work they start only to show something (a folder looked up for
     * the picker, a copy, feedback's context) ends with them. Work the person asked for that must
     * finish if they leave meanwhile goes on the notebook's process scope ([keep]).
     */
    private val screenScope: CoroutineScope,
) {
    /** Says what happened to a note over every screen, with Undo (Move to Trash, NT12). */
    val snackbar = SnackbarHostState()

    /** The folder picker over every screen: for a new note, or to move a note. */
    var choosing by mutableStateOf<Choosing?>(null)

    /** A long press on a search result (T40 P3a, NT10): Move to folder…, Rename, Move to Trash. */
    var acting by mutableStateOf<NoteItem?>(null)

    /** A long press on a folder (T40 P4, NT3–NT5): rename it, make a subfolder, move or delete it. */
    var folderActing by mutableStateOf<FolderItem?>(null)
    var folderKeyCounter by mutableStateOf<FolderItem?>(null)
    var folderMigratingKeys by mutableStateOf<FolderItem?>(null)

    /** Add Tag… or Remove Tag… open (PEN-311 item 1), and on which notes. */
    var tagging by mutableStateOf<app.penmoss.ui.tags.TagNotesTarget?>(null)

    /** Add Tag… or Remove Tag… on the notes chosen. */
    fun tagSelected(picked: List<Picked>, add: Boolean) {
        tagging = app.penmoss.ui.tags.TagNotesTarget(add, picked.map { it.id }, picked.singleOrNull()?.title, folder = false)
    }

    /** Add Tag… or Remove Tag… on a folder's notes at any depth. */
    fun tagFolder(folder: FolderItem, add: Boolean) {
        screenScope.launch {
            tagging = app.penmoss.ui.tags.TagNotesTarget(add, graph.store.folders.notesUnder(folder.id), folder.name, folder = true)
        }
    }

    /** Applies a tag to [target]'s notes in the notebook; says how many changed, or answers why not. */
    suspend fun applyTag(target: app.penmoss.ui.tags.TagNotesTarget, tag: String): String? {
        val changed = try {
            graph.api.tagNotes(target.ids, tag, target.add)
        } catch (error: kotlinx.coroutines.CancellationException) {
            throw error
        } catch (error: Exception) {
            return error.message ?: "Couldn’t change the tags. Try again."
        }
        tagging = null
        selection.clear()
        graph.sync.requestSync()
        snackbar.currentSnackbarData?.dismiss()
        graph.device.scope.launch { snackbar.say(app.penmoss.ui.tags.TagNotesWords.said(target.add, tag, changed.size), SnackbarTone.Done) }
        return null
    }

    /** Naming a folder made or renamed here (T40 P4, NT2, NT3). */
    var folderNaming by mutableStateOf<FolderNaming?>(null)

    /** Deleting a folder (T40 P4, NT4): counts what moves up. */
    var folderDeleting by mutableStateOf<FolderItem?>(null)

    /** Moving or copying to another notebook (PEN-217): what goes, while its picker shows. */
    var transferring by mutableStateOf<TransferJob?>(null)

    /** Reordering the top level's folders (T40 P4, NT7). */
    var homeReordering by mutableStateOf(false)

    /** Reordering inside a folder (T40 P4, NT7): the folder, or null when not. */
    var folderReordering by mutableStateOf<String?>(null)

    /**
     * A write the person asked for, which finishes even if they leave the screen meanwhile: on
     * the notebook's process scope with its failure reported (A1467), on the main thread. What
     * it did is said on the screens' snackbar ([say]).
     */
    private fun keep(block: suspend CoroutineScope.() -> Unit) = graph.device.launchReporting(Dispatchers.Main.immediate, block)

    fun openNote(id: String) = nav.open("note/$id")

    /** Adds the folder [folderId] to Quick Access, or removes it (PEN-370), saying so. */
    fun bookmarkFolder(folderId: String) {
        val now = graph.device.settings.value
        val said = if (!now.known) {
            "Quick Access can be changed once the phone has synced with Penmoss." to SnackbarTone.Error
        } else {
            val there = app.penmoss.engine.settings.Bookmarks.flat(now.settings.bookmarks)
                .firstOrNull { it is app.penmoss.engine.settings.Bookmark.Folder && it.folderId == folderId }
            val ok = graph.device.changeBookmarks { list ->
                if (there != null) app.penmoss.engine.settings.Bookmarks.removed(list, there.id)
                else app.penmoss.engine.settings.Bookmarks.added(list, app.penmoss.engine.settings.Bookmark.Folder(app.penmoss.engine.settings.Bookmarks.newId("folder"), folderId))
            }
            when {
                !ok -> "Quick Access is full: it holds ${app.penmoss.engine.search.SearchNavCore.MAX_BOOKMARKS} bookmarks. Remove one to add this folder." to SnackbarTone.Error
                there != null -> "Removed from Quick Access." to SnackbarTone.Done
                else -> "Added to Quick Access." to SnackbarTone.Done
            }
        }
        graph.device.scope.launch { snackbar.say(said.first, said.second) }
    }

    /** A link followed to a heading (T40 P7, LK3): the note opens there. */
    fun openNoteAt(id: String, heading: String?) = nav.open(noteRouteAt(id, heading))

    /** New note (T38): named here, made by the editor as its screen opens, offline too. */
    fun newNote(folder: String?) = nav.startNewNote(folder)

    /** A note from a template (PEN-363), made like New note and filled in by its page. */
    fun newNoteFromTemplate(folder: String?, templateId: String) = nav.startNewNote(folder, templateId)

    /** New Note from Template…'s picker (PEN-363), for a note in [TemplatePick.folderId], while open. */
    var templatePick by mutableStateOf<TemplatePick?>(null)

    /**
     * Open Random Note (PEN-373): a note of the notebook, or of [folderId] and its subfolders,
     * picked by its engine, never the one in front.
     */
    fun openRandomNote(folderId: String? = null) {
        val front = nav.currentBackStackEntry?.takeIf { it.destination.route == NOTE_ROUTE }?.arguments?.getString("id")
        keep {
            val picked = runCatching { graph.api.randomNote(except = front, folderId = folderId) }.getOrElse {
                if (it is kotlinx.coroutines.CancellationException) throw it
                say(Said("Couldn’t pick a note: the notebook didn’t answer.", SnackbarTone.Error))
                return@keep
            }
            val id = picked.id
            if (id != null) openNote(id)
            else say(Said(if (folderId == null) "No other note to open." else "No note in this folder yet.", SnackbarTone.Error))
        }
    }

    /** Opens Today, a calendar day or a week's note: made by the editor page, offline too (T40 P5). */
    fun openPeriodic(kind: PeriodKind, day: String?) {
        // Today and This week go to the Journal notebook (T50 G7, A827): a git one opens there.
        nav.open(periodicNoteRoute(kind.wire, day))
    }

    /** A tag's notes (T40 P6, TG2): from Tags, and from a `#tag` tapped in a note (TG5). */
    fun openTag(tag: String) = nav.open("tag/${Uri.encode(tag)}")

    /** The breadcrumb's folder (T40 P4, NT11): back to Home for the top level, else the folder, leaving the note behind as the web navigates. */
    fun openFolderFromNote(folder: String?) {
        if (folder == null) nav.popBackStack("home", false)
        else nav.navigate("folder/$folder") { popUpTo("home") }
    }

    /** A long press on a note in a list starts selection mode (T42 on Android, NT26, A652). */
    fun startSelection(note: NoteItem) = selection.start(note)

    /** Opens the folder picker on the folder [note] is in. */
    fun moveFromList(note: NoteItem) {
        screenScope.launch { choosing = Choosing.Move(note.id, note.title, graph.store.placement.folderOf(note.id)) }
    }

    /** Opens the folder picker for the notes chosen, marking the folder they share. */
    fun moveSelected(picked: List<Picked>) {
        screenScope.launch {
            val folders = picked.map { graph.store.placement.folderOf(it.id) }.distinct()
            choosing = Choosing.MoveMany(picked, folders.toSet())
        }
    }

    // Outlives the screen: the move to Trash the person asked for, and its Undo, over every screen.
    fun trashNote(id: String) = graph.device.scope.moveToTrashWithUndo(graph.store, { graph.sync.requestSync() }, snackbar, id)

    // Outlives the screen, as one note's move to Trash does.
    fun trashNotes(ids: List<String>) = graph.device.scope.moveNotesToTrashWithUndo(graph.store, { graph.sync.requestSync() }, snackbar, ids)

    /** Copy Agent Reference from a list (T52 item 4): read from Room, said over every screen. */
    fun copyAgentReference(id: String) {
        screenScope.launch {
            val said = agentReferenceIn(graph, id)?.let { AgentReference.copy(context, it) }
                ?: "This note isn't on this phone any more"
            snackbar.currentSnackbarData?.dismiss()
            snackbar.say(said, if (said == AgentReference.COPIED) SnackbarTone.Done else SnackbarTone.Error)
        }
    }

    /** A new note beside [noteId], in its folder (T53 item 12). */
    fun newNoteBeside(noteId: String) {
        screenScope.launch { newNote(graph.store.placement.folderOf(noteId)) }
    }

    /** A new folder beside [noteId], in its folder (T53 item 12). */
    fun newFolderBeside(noteId: String) {
        screenScope.launch { folderNaming = FolderNaming.Create(graph.store.placement.folderOf(noteId)) }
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
     * runs [undo], and what it says is said next.
     */
    fun sayUndoable(said: Said, undo: suspend () -> Said) {
        screenScope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val undone = withTimeoutOrNull(TAG_UNDO_MS) {
                snackbar.say(said.text, said.tone, actionLabel = "Undo", duration = SnackbarDuration.Indefinite)
            } == SnackbarResult.ActionPerformed
            if (!undone) {
                snackbar.currentSnackbarData?.dismiss()
                return@launch
            }
            val back = undo()
            snackbar.say(back.text, back.tone)
        }
    }

    /** Puts refused captures' text on the clipboard, one after another (A345), and says so. */
    fun copyCaptures(captures: List<Captures.Refused>) {
        val text = captures.joinToString("\n\n---\n\n") { it.text }
        context.copyText("Penmoss captures", text)
        say(Said(if (captures.size == 1) "Copied the capture." else "Copied ${captures.size} captures.", SnackbarTone.Done))
    }

    /** A folder's AI Descriptions (PEN-161), set in the notebook's engine. */
    fun setFolderAi(id: String, value: String) {
        keep {
            runCatching { graph.api.setAiSetting(id, value) }
                .onFailure { say(Said("Couldn’t change AI Descriptions for this folder.", SnackbarTone.Error)) }
        }
    }

    /** Describe Notes Now in a folder (PEN-161): how many go, or why none. */
    fun describeAll(folderId: String?) {
        keep {
            val count = runCatching { graph.api.describeAll(folderId) }.getOrNull()
            say(
                when {
                    count == null -> Said("Couldn’t start describing. Try again once the notebook is open.", SnackbarTone.Error)
                    count == 0 && !graph.device.aiDescriptions.ready -> Said("No AI provider on this phone. Set one up in Settings → AI Descriptions.", SnackbarTone.Info)
                    count == 0 -> Said("Nothing to describe: every note that’s On has a description.", SnackbarTone.Info)
                    count == 1 -> Said("Describing 1 note.", SnackbarTone.Done)
                    else -> Said("Describing $count notes.", SnackbarTone.Done)
                },
            )
        }
    }

    fun createFolder(name: String, parent: String?) {
        // Outlives the screen: a folder write the person asked for.
        keep { say(createFolderAndSay(graph, name, parent)) }
    }

    fun renameFolder(id: String, name: String) {
        // Outlives the screen: a folder write the person asked for.
        keep { say(renameFolderAndSay(graph, id, name)) }
    }

    /** A folder move held for the person's choice: one of its name is there (PEN-311 item 10). */
    var folderClash by mutableStateOf<app.penmoss.ui.folders.FolderClash?>(null)

    fun moveFolder(id: String, parent: String?) {
        // Outlives the screen: a folder write the person asked for.
        keep {
            val folders = graph.store.folders.observeFolders().first()
            val moving = folders.firstOrNull { it.id == id }
            val beside = folders.filter { it.parentId == parent && it.id != id }
            val twin = moving?.takeIf { it.parentId != parent }?.let { m -> beside.firstOrNull { it.name.trim().equals(m.name.trim(), ignoreCase = true) } }
            if (moving != null && twin != null) {
                folderClash = app.penmoss.ui.folders.FolderClash(
                    movingId = id,
                    movingName = moving.name,
                    existingId = twin.id,
                    existingName = twin.name,
                    parentId = parent,
                    destination = parent?.let { pid -> folders.firstOrNull { it.id == pid }?.name },
                    taken = beside.map { it.name },
                )
                return@keep
            }
            say(moveFolderAndSay(graph, id, parent))
        }
    }

    /** The person's choice on a name clash: merge the two, or rename one and move (PEN-311 item 10). */
    fun resolveClash(clash: app.penmoss.ui.folders.FolderClash, choice: app.penmoss.ui.folders.ClashChoice) {
        folderClash = null
        keep {
            when (choice) {
                app.penmoss.ui.folders.ClashChoice.Merge -> {
                    val ok = graph.store.folders.mergeFolder(clash.movingId, clash.existingId)
                    if (ok) graph.sync.requestSync()
                    say(
                        if (ok) Said("Merged “${clash.movingName}” into “${clash.existingName}”.", SnackbarTone.Done)
                        else Said("That folder can't move there.", SnackbarTone.Error),
                    )
                }
                is app.penmoss.ui.folders.ClashChoice.RenameMoving -> {
                    graph.store.folders.renameFolder(clash.movingId, choice.name)
                    say(moveFolderAndSay(graph, clash.movingId, clash.parentId))
                }
                is app.penmoss.ui.folders.ClashChoice.RenameThere -> {
                    graph.store.folders.renameFolder(clash.existingId, choice.name)
                    say(moveFolderAndSay(graph, clash.movingId, clash.parentId))
                }
            }
        }
    }

    fun sortFolder(id: String?, mode: String) {
        // Outlives the screen: a folder's sort order, written for the person.
        keep { say(sortFolderAndSay(graph, id, mode)) }
    }

    fun reorderFolder(id: String, before: String?, after: String?) {
        // Outlives the screen: the order dragged, written for the person.
        keep { reorderFolderAndSay(graph, id, before, after) }
    }

    fun reorderNote(id: String, before: String?, after: String?) {
        // Outlives the screen: the order dragged, written for the person.
        keep { reorderNoteAndSay(graph, id, before, after) }
    }

    /** Deletes [folder] once the person has confirmed it (T40 P4, NT4). */
    fun deleteFolder(folder: FolderItem) {
        // Outlives the screen: a delete the person confirmed.
        keep { say(deleteFolderAndSay(graph, folder.id, folder.name)) }
    }

    /** Duplicate (PEN-217): the copy just after the note, opened, as the Mac's. */
    fun duplicate(noteId: String) {
        // Outlives the screen: a copy the person asked for.
        keep {
            try {
                val copy = duplicateNote(graph, noteId)
                selection.clear()
                openNote(copy)
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                say(Said(TransferWords.duplicateFailed(error), SnackbarTone.Error))
            }
        }
    }

    /** New <Kind>… asked for (PEN-297 T6): where, and of which kind. */
    data class NewItemAsk(val folderId: String?, val path: String?, val kind: app.penmoss.engine.api.PluginKindSummary)

    /** Guided New Base's steps (PEN-274), while they are open. */
    var newBaseAsk by mutableStateOf<app.penmoss.ui.bases.NewBaseAsk?>(null)

    /**
     * New Base (PEN-27): a base in [folderId] (null: the top level), opened, as the Mac's. With
     * Guided New Base on (PEN-274) it asks first for the notes, properties, layout and name.
     */
    fun newBase(folderId: String?) {
        // The app's settings are the device's (A1014), as Settings → Note changes them.
        if (!graph.device.settings.value.settings.guidedNewBase) return makeBase(folderId)
        keep {
            val folders = graph.store.folders.observeFolders().first()
            newBaseAsk = app.penmoss.ui.bases.NewBaseAsk(folderId, app.penmoss.ui.bases.folderPathOf(folders, folderId))
        }
    }

    /** Makes the base New Base chose ([choice] and [title]; none: the blank one) and opens it. */
    fun makeBase(folderId: String?, title: String? = null, choice: app.penmoss.engine.api.NewBaseChoice? = null) {
        newBaseAsk = null
        // Outlives the screen: a base the person asked for.
        keep {
            try {
                openNote(app.penmoss.ui.bases.newBase(graph, folderId, title, choice))
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                say(Said(app.penmoss.ui.bases.newBaseFailed(error), SnackbarTone.Error))
            }
        }
    }

    /**
     * The kinds New <Kind>… makes here (PEN-296): those of the plugins on in this notebook on
     * this phone (Pages' page unless it is turned off), read again as their state changes.
     */
    var creatable by mutableStateOf<List<app.penmoss.engine.api.PluginKindSummary>>(emptyList())

    fun refreshPlugins() = keep {
        creatable = runCatching { app.penmoss.ui.plugins.PluginsModel(graph).summary() }.getOrNull()
            ?.plugins?.filter { it.status == "on" }
            ?.flatMap { plugin -> plugin.kinds.filter { it.newTitle != null } }
            ?: creatable
    }

    /** New <Kind>…'s dialog (PEN-297 T6), while it is open: the folder, its path, and the kind. */
    var newItemAsk by mutableStateOf<NewItemAsk?>(null)

    /** New <Kind>… (PEN-296, PEN-297 T6): its dialog, for an item of [kind] in [folderId] (null: the top level). */
    fun newItem(folderId: String?, kind: app.penmoss.engine.api.PluginKindSummary) = keep {
        val folders = graph.store.folders.observeFolders().first()
        newItemAsk = NewItemAsk(folderId, app.penmoss.ui.bases.folderPathOf(folders, folderId), kind)
    }

    /** Makes what New <Kind>… chose and opens it. */
    fun makeItem(ask: NewItemAsk, choice: app.penmoss.ui.plugins.NewItemChoice) = keep {
        val kind = ask.kind
        val folderId = ask.folderId
        try {
            val made = graph.api.createItem(
                folderId,
                kind.kind,
                kind.extension,
                title = choice.title.ifEmpty { null },
                describe = choice.describe.ifBlank { null },
                target = choice.target,
            )
            graph.sync.syncNow()
            openNote(made.id)
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            say(Said("Couldn’t make the ${kind.name.lowercase()}: ${error.message?.trimEnd('.') ?: "the notebook didn’t answer"}.", SnackbarTone.Error))
        }
    }

    /** New Page… (PEN-297, `page.new`): a page in [folderId], while Pages is on here. */
    fun newPage(folderId: String?) = keep {
        val kinds = creatable.takeIf { list -> list.any { it.kind == app.penmoss.ui.plugins.PAGES_KIND } }
            ?: runCatching { app.penmoss.ui.plugins.PluginsModel(graph).summary() }.getOrNull()
                ?.plugins?.filter { it.status == "on" }?.flatMap { it.kinds }.orEmpty()
        val page = kinds.firstOrNull { it.kind == app.penmoss.ui.plugins.PAGES_KIND }
        if (page == null) say(Said("Pages is turned off here.", SnackbarTone.Info)) else newItem(folderId, page)
    }

    /** Opens Move to Notebook…'s or Copy to Notebook…'s picker for one note (PEN-217). */
    fun transferNote(note: NoteItem, move: Boolean) {
        transferring = TransferJob(listOf(note.id), emptyList(), move, "“${Items.noteTitle(note.title)}”")
    }

    /** The same for the notes chosen in selection mode: one by its title, several by how many. */
    fun transferSelected(picked: List<Picked>, move: Boolean) {
        val what = picked.singleOrNull()?.let { "“${Items.noteTitle(it.title)}”" } ?: "${picked.size} Notes"
        transferring = TransferJob(picked.map { it.id }, emptyList(), move, what)
    }

    /** The same for a folder, with everything in it. */
    fun transferFolder(folder: FolderItem, move: Boolean) {
        transferring = TransferJob(emptyList(), listOf(folder.id), move, "“${Items.folderName(folder.name)}”")
    }

    /** Moves or copies [job] to another notebook's [folder] (null: its top level), and says so. */
    fun transfer(job: TransferJob, toLocalId: String, folder: String?, tags: Boolean) {
        val hub = graph.device.git
        val toName = hub.list.value.firstOrNull { it.localId == toLocalId }?.name ?: "the other notebook"
        if (job.move) selection.clear()
        // Outlives the screen: a move or copy the person asked for.
        keep {
            val to = kotlinx.coroutines.withContext(Dispatchers.IO) { hub.graph(toLocalId) }
            say(transferAndSay(graph, to, toName, job, folder, tags))
        }
    }

    /** Moves one note to [folder] (null: the top level), and says so. */
    fun moveNote(noteId: String, folder: String?) {
        // Outlives the screen: a move the person asked for.
        keep { say(moveNoteAndSay(graph, noteId, folder)) }
    }

    /** Moves the notes chosen to [folder] (null: the top level) in one pick (A652), and says so. */
    fun moveNotes(picked: List<Picked>, folder: String?) {
        // Outlives the screen: a move the person asked for.
        keep {
            val name = folder?.let { id -> graph.store.folders.observeFolders().first().firstOrNull { it.id == id }?.name?.ifBlank { null } }
                ?: if (folder == null) Items.TOP_LEVEL else "the folder"
            say(moveNotesAndSay(graph.store, picked.map { it.id }, folder, name) { graph.sync.requestSync() })
        }
    }

    /** Asks before deleting [folderId] (T40 P4, NT4), as Room has it now. */
    fun askDeleteFolder(folderId: String) {
        screenScope.launch {
            folderDeleting = graph.store.folders.observeFolders().first()
                .firstOrNull { it.id == folderId }
                ?.let { FolderItem(it.id, it.name) }
        }
    }

    /**
     * Send feedback (T49, D41): the screen in front and its context are captured first, then
     * the form opens over it (A801). [settle] waits for a screen closing to go first. On the
     * screens' scope: the form opens over them, so with them gone there is nothing to open.
     */
    fun openFeedback(from: String, noteId: String?, extras: NoteExtras?, panel: String?, settle: Long) {
        screenScope.launch {
            if (settle > 0) kotlinx.coroutines.delay(settle)
            val entry = nav.currentBackStackEntry
            val pattern = entry?.destination?.route
            val args = entry?.arguments
            val folderId = if (pattern?.startsWith("folder/") == true) args?.getString("id") else noteId?.let { graph.store.placement.folderOf(it) }
            val where = WhereFacts(
                route = FeedbackWhere.route(pattern) { args?.getString(it) },
                screen = FeedbackWhere.screen(pattern),
                panel = panel,
                openedFrom = from,
                folderPath = graph.feedback.collector.folderPath(folderId),
            )
            graph.feedback.open(where, noteId, extras, window) { nav.open(FeedbackRoutes.FORM) }
        }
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

/** What the folder picker over the screens is choosing (T38). */
/** New Note from Template…'s picker (PEN-363): the note goes in [folderId] (null: the top level). */
internal data class TemplatePick(val folderId: String?)

internal sealed interface Choosing {
    /** A folder for a new note, starting from [current] (null: the top level). */
    data class NewNote(val current: String?) : Choosing

    /** Where to move a note, starting from where it is ([current]). */
    data class Move(val noteId: String, val title: String, val current: String?) : Choosing

    /** A parent for a folder: without the folder itself and its subfolders (T40 P4, NT5). */
    data class MoveFolder(val folderId: String, val title: String) : Choosing

    /**
     * Where to move the notes chosen in selection mode (A652), all in one pick; [shared] holds
     * the folders they are in (one: that folder is marked).
     */
    data class MoveMany(val picked: List<Picked>, val shared: Set<String?>) : Choosing
}

/** Marks no folder in the picker: the notes chosen are in several. */
private const val MIXED_FOLDERS = "\u0000several"

/** Naming a folder made or renamed here (T40 P4, NT2, NT3). */
internal sealed interface FolderNaming {
    /** A folder under [parentId] (null: the top level). */
    data class Create(val parentId: String?) : FolderNaming

    /** A new name for [id], starting from [current]. */
    data class Rename(val id: String, val current: String) : FolderNaming
}

/**
 * What the screens hear over every screen (A6): a move to Trash or a folder change a restore or
 * the server overruled, the version having changed, and feedback once sent.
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
        val store = app.penmoss.updates.ReleaseNotesStore.get(context)
        val version = app.penmoss.BuildConfig.VERSION_NAME
        val from = store.updatedFrom(version) ?: return@LaunchedEffect
        store.load()
        store.refresh(version)
        val label = app.penmoss.updates.updatedNotice(store.notes.value, version, from) ?: return@LaunchedEffect
        val result = root.snackbar.showSnackbar("Updated to $label", actionLabel = "What’s New", duration = SnackbarDuration.Long)
        store.acknowledge(version)
        if (result == SnackbarResult.ActionPerformed) root.nav.open(SettingsRoutes.WHATS_NEW)
    }
    // A folder change the server refused because the folder is gone there (dropped, A443): said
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
                runCatching { androidx.browser.customtabs.CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(filed.url)) }
            }
        }
    }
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
        onTransfer = transferOffer(root)?.let { { move -> root.transferSelected(selection.picked, move) } },
    )
}

/**
 * Whether Move to Notebook… and Copy to Notebook… are offered (PEN-217): only with another
 * notebook on this phone, as the Mac offers them only with another notebook open. Null: not.
 */
@Composable
internal fun transferOffer(root: RootUi): List<app.penmoss.engine.git.GitNotebookView>? {
    val hub = remember(root.graph) { runCatching { root.graph.device.git }.getOrNull() } ?: return null
    val notebooks by hub.list.collectAsStateWithLifecycle()
    return notebooks.filter { it.localId != root.graph.localId }.takeIf { it.isNotEmpty() }
}

/** The dialogs over every screen (A6): a note's and a folder's actions, naming, deleting and the folder picker. */
@Composable
internal fun RootDialogs(root: RootUi) {
    val graph = root.graph
    val others = transferOffer(root)
    // New Note from Template… (PEN-363): a template, then the note, filled in by its page.
    root.templatePick?.let { pick ->
        app.penmoss.ui.note.TemplatePickerSheet(
            graph,
            app.penmoss.ui.note.TemplatePickerMode.NEW,
            onPick = { template ->
                root.templatePick = null
                root.newNoteFromTemplate(pick.folderId, template.id)
            },
            onChooseFolder = {
                root.templatePick = null
                root.nav.open(app.penmoss.ui.settings.SettingsRoutes.TEMPLATES)
            },
            onDismiss = { root.templatePick = null },
        )
    }
    // A folder moved beside one of its name (PEN-311 item 10): merge, or rename one, first.
    root.folderClash?.let { clash ->
        app.penmoss.ui.folders.FolderClashDialog(clash, onChoose = { root.resolveClash(clash, it) }, onDismiss = { root.folderClash = null })
    }
    // Add Tag… and Remove Tag… (PEN-311 item 1): the target's tags and every tag in use, from Room.
    root.tagging?.let { target ->
        val carried by produceState(emptyMap<String, Int>(), target) { value = graph.store.index.tagCounts(target.ids) }
        val inUse by produceState(emptyMap<String, Int>(), target) {
            value = graph.store.index.observeNoteTags().first().flatMap { it.toSet() }.groupingBy { it }.eachCount()
        }
        app.penmoss.ui.tags.TagNotesDialog(
            target,
            carried,
            inUse,
            onApply = { tag -> root.applyTag(target, tag) },
            onDismiss = { root.tagging = null },
        )
    }
    root.acting?.let { note ->
        NoteActionsSheet(
            note.title,
            onRename = {
                root.acting = null
                root.nav.open("note/${note.id}?focusTitle=true")
            },
            onMove = {
                root.acting = null
                root.moveFromList(note)
            },
            onTrash = {
                root.acting = null
                root.trashNote(note.id)
            },
            onDismiss = { root.acting = null },
            onCopyAgentReference = {
                root.acting = null
                root.copyAgentReference(note.id)
            },
            // Beside the note, in its folder (T53 item 12).
            onNewNoteHere = {
                root.acting = null
                root.newNoteBeside(note.id)
            },
            onNewFolderHere = {
                root.acting = null
                root.newFolderBeside(note.id)
            },
            onDuplicate = {
                root.acting = null
                root.duplicate(note.id)
            },
            onTransfer = others?.let {
                { move ->
                    root.acting = null
                    root.transferNote(note, move)
                }
            },
        )
    }

    root.folderActing?.let { folder ->
        // Key Counter… and Migrate Keys… only while the Note Keys plugin is on (PEN-389).
        val keysOn = app.penmoss.ui.common.LocalNoteKeys.current
        FolderSheet(
            name = folder.name,
            folderId = folder.id,
            // Note from Template… and Open Random Note (PEN-363, PEN-373), as the Mac's folder menu.
            onNewFromTemplateHere = {
                root.folderActing = null
                root.templatePick = TemplatePick(folder.id)
            },
            onRandomNote = {
                root.folderActing = null
                root.openRandomNote(folder.id)
            },
            onRename = {
                root.folderNaming = FolderNaming.Rename(folder.id, folder.name)
                root.folderActing = null
            },
            onNewSubfolder = {
                root.folderNaming = FolderNaming.Create(folder.id)
                root.folderActing = null
            },
            onMove = {
                root.choosing = Choosing.MoveFolder(folder.id, folder.name)
                root.folderActing = null
            },
            onTag = { add ->
                root.folderActing = null
                root.tagFolder(folder, add)
            },
            onKeyCounter = {
                root.folderActing = null
                root.folderKeyCounter = folder
            }.takeIf { keysOn },
            onMigrateKeys = {
                root.folderActing = null
                root.folderMigratingKeys = folder
            }.takeIf { keysOn },
            onDelete = {
                root.folderDeleting = folder
                root.folderActing = null
            },
            onDismiss = { root.folderActing = null },
            // Add to Quick Access (PEN-370): the folder as a bookmark, or out again.
            bookmarked = app.penmoss.engine.settings.Bookmarks.flat(root.graph.device.settings.value.settings.bookmarks)
                .any { it is app.penmoss.engine.settings.Bookmark.Folder && it.folderId == folder.id },
            onBookmark = {
                root.folderActing = null
                root.bookmarkFolder(folder.id)
            },
            // New Note Here (T52 item 1): made in this folder and opened, as the sidebar's menu does.
            onNewNoteHere = {
                root.folderActing = null
                root.newNote(folder.id)
            },
            // New Base Here (PEN-27): a base filtered to this folder, opened.
            onNewBaseHere = {
                root.folderActing = null
                root.newBase(folder.id)
            },
            newItems = root.creatable,
            onNewItemHere = { kind ->
                root.folderActing = null
                root.newItem(folder.id, kind)
            },
            onTransfer = others?.let {
                { move ->
                    root.folderActing = null
                    root.transferFolder(folder, move)
                }
            },
            ai = run {
                var value by remember(folder.id) { mutableStateOf<String?>(null) }
                LaunchedEffect(folder.id) { value = runCatching { root.graph.api.aiSetting(folder.id) }.getOrNull() ?: "inherit" }
                FolderAi(
                    value = value,
                    onChoose = { next ->
                        value = next
                        root.setFolderAi(folder.id, next)
                    },
                    onDescribeAll = {
                        root.folderActing = null
                        root.describeAll(folder.id)
                    },
                )
            },
        )
    }

    root.folderNaming?.let { naming ->
        when (naming) {
            is FolderNaming.Create -> NewFolderDialog(
                onConfirm = { name ->
                    root.createFolder(name, naming.parentId)
                    root.folderNaming = null
                },
                onDismiss = { root.folderNaming = null },
            )
            is FolderNaming.Rename -> FolderNameDialog(
                title = "Rename Folder",
                initial = naming.current,
                onConfirm = { name ->
                    root.renameFolder(naming.id, name)
                    root.folderNaming = null
                },
                onDismiss = { root.folderNaming = null },
            )
        }
    }

    root.transferring?.let { job ->
        val device = graph.device
        val settings by device.settings.collectAsStateWithLifecycle()
        TransferPickerFor(
            others = others.orEmpty(),
            graphOf = { graph.device.git.graph(it) },
            job = job,
            copyTagsDefault = settings.settings.values[app.penmoss.git.COPY_TAGS_SETTING] != kotlinx.serialization.json.JsonPrimitive(false),
            onPick = { localId, folder, tags ->
                root.transferring = null
                root.transfer(job, localId, folder, tags)
            },
            onDismiss = { root.transferring = null },
        )
    }

    root.newItemAsk?.let { ask ->
        app.penmoss.ui.plugins.NewItemDialog(
            ask.kind,
            goesIn = ask.path ?: "${graph.name} (Top Level)",
            sessions = graph.comments,
            onDismiss = { root.newItemAsk = null },
            onCreate = { choice -> root.makeItem(ask, choice) },
        )
    }

    root.newBaseAsk?.let { ask ->
        app.penmoss.ui.bases.NewBaseSheet(
            graph,
            ask,
            onMake = { title, choice -> root.makeBase(ask.folderId, title, choice) },
            onBlank = { root.makeBase(ask.folderId) },
            onDismiss = { root.newBaseAsk = null },
        )
    }

    root.folderDeleting?.let { folder ->
        FolderDeleteHost(root, folder) { root.folderDeleting = null }
    }

    root.folderKeyCounter?.let { folder ->
        val folderEntity by remember(folder.id) {
            graph.store.folders.observeFolders().map { list -> list.firstOrNull { it.id == folder.id } }
        }.collectAsStateWithLifecycle(null)
        var busy by remember(folder.id) { mutableStateOf(false) }
        val scope = rememberCoroutineScope()
        app.penmoss.ui.folders.FolderKeysDialog(
            folderName = folder.name,
            currentPrefix = folderEntity?.keyPrefix ?: folder.keyPrefix,
            currentFloor = folderEntity?.keyFloor ?: 0,
            currentInherit = folderEntity?.keyInherit ?: true,
            busy = busy,
            onSave = { prefix, floor, inherit ->
                busy = true
                scope.launch {
                    runCatching {
                        graph.api.setFolderKeys(folder.id, prefix, floor, inherit)
                        graph.sync.syncNow()
                    }.onFailure { err ->
                        root.snackbar.showSnackbar(err.message ?: "Could not update key counter.")
                    }
                    busy = false
                    root.folderKeyCounter = null
                }
            },
            onDismiss = { root.folderKeyCounter = null },
        )
    }

    root.folderMigratingKeys?.let { folder ->
        var busy by remember(folder.id) { mutableStateOf(false) }
        val scope = rememberCoroutineScope()
        app.penmoss.ui.folders.MigrateKeysDialog(
            folderName = folder.name,
            defaultPrefix = folder.keyPrefix,
            preview = { prefix -> graph.api.migrateFolderKeys(folder.id, prefix, apply = false) },
            busy = busy,
            onApply = { prefix ->
                busy = true
                scope.launch {
                    runCatching {
                        graph.api.migrateFolderKeys(folder.id, prefix, apply = true)
                        graph.sync.syncNow()
                    }.onFailure { err ->
                        root.snackbar.showSnackbar(err.message ?: "Could not migrate keys.")
                    }
                    busy = false
                    root.folderMigratingKeys = null
                }
            },
            onDismiss = { root.folderMigratingKeys = null },
        )
    }

    when (val choice = root.choosing) {
        null -> Unit
        is Choosing.NewNote -> FolderPickerFor(
            graph,
            title = "New Note In…",
            current = choice.current,
            onPick = { folder ->
                root.choosing = null
                root.newNote(folder)
            },
            onDismiss = { root.choosing = null },
        )
        is Choosing.Move -> FolderPickerFor(
            graph,
            title = "Move “${choice.title}” To…",
            current = choice.current,
            onPick = { folder ->
                root.choosing = null
                root.moveNote(choice.noteId, folder)
            },
            onDismiss = { root.choosing = null },
        )
        is Choosing.MoveMany -> FolderPickerFor(
            graph,
            title = moveTitle(choice.picked),
            // The folder they share is marked; notes from several folders mark none.
            current = if (choice.shared.size == 1) choice.shared.single() else MIXED_FOLDERS,
            onPick = { folder ->
                root.choosing = null
                root.selection.clear()
                root.moveNotes(choice.picked, folder)
            },
            onDismiss = { root.choosing = null },
        )
        is Choosing.MoveFolder -> {
            // The mark starts where the folder is (null: the top level).
            val parents by remember { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(emptyList())
            val current = remember(parents) { parents.firstOrNull { it.id == choice.folderId }?.parentId }
            FolderPickerForMove(
                graph,
                title = "Move “${choice.title}” To…",
                current = current,
                exclude = choice.folderId,
                onPick = { folder ->
                    root.choosing = null
                    root.moveFolder(choice.folderId, folder)
                },
                onDismiss = { root.choosing = null },
            )
        }
    }
}

/** Deletes a folder after saying what moves up (T40 P4, NT4); gone meanwhile: nothing to ask. */
@Composable
private fun FolderDeleteHost(root: RootUi, folder: FolderItem, onDone: () -> Unit) {
    val summary by produceState<NoteStore.FolderDeleteSummary?>(initialValue = null, folder.id) {
        value = root.graph.store.folders.folderDeleteSummary(folder.id)
    }
    val counted = summary ?: return
    FolderDeleteDialog(
        name = folder.name,
        notes = counted.notes,
        subfolders = counted.subfolders,
        onConfirm = {
            root.deleteFolder(folder)
            onDone()
        },
        onDismiss = onDone,
    )
}
