package app.penmoss.ui

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.MigrateFolderKeysReply
import app.penmoss.engine.api.NewBaseChoice
import app.penmoss.engine.api.PluginKindSummary
import app.penmoss.engine.attempt
import app.penmoss.ui.bases.NewBaseAsk
import app.penmoss.ui.bases.folderPathOf
import app.penmoss.ui.bases.newBase as createBaseInNotebook
import app.penmoss.ui.bases.newBaseFailed
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteSelection
import app.penmoss.ui.common.Picked
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SaidUndoable
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.moveNotesAndSay
import app.penmoss.ui.common.say
import app.penmoss.ui.folders.ClashChoice
import app.penmoss.ui.folders.FolderClash
import app.penmoss.ui.folders.TransferJob
import app.penmoss.ui.folders.TransferWords
import app.penmoss.ui.folders.createFolderAndSay
import app.penmoss.ui.folders.deleteFolderAndSay
import app.penmoss.ui.folders.duplicateNote
import app.penmoss.ui.folders.folderWhere
import app.penmoss.ui.folders.moveFolderAndSay
import app.penmoss.ui.folders.moveNoteAndSay
import app.penmoss.ui.folders.renameFolderAndSay
import app.penmoss.ui.folders.reorderFolderAndSay
import app.penmoss.ui.folders.reorderNoteAndSay
import app.penmoss.ui.folders.sortFolderAndSay
import app.penmoss.ui.folders.transferAndSay
import app.penmoss.ui.plugins.NewItemChoice
import app.penmoss.ui.plugins.PAGES_KIND
import app.penmoss.ui.plugins.PluginsModel
import app.penmoss.ui.tags.TagNotesTarget
import app.penmoss.ui.tags.TagNotesWords
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** New Note from Template…'s picker (PEN-363): the note goes in [folderId] (null: the top level). */
internal data class TemplatePick(val folderId: String?)

/** New <Kind>… asked for (PEN-297 T6): where, and of which kind. */
internal data class NewItemAsk(val folderId: String?, val path: String?, val kind: PluginKindSummary)

/** What the folder picker over the screens is choosing (T38). */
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

/** Naming a folder made or renamed here (T40 P4, NT2, NT3). */
internal sealed interface FolderNaming {
    /** A folder under [parentId] (null: the top level). */
    data class Create(val parentId: String?) : FolderNaming

    /** A new name for [id], starting from [current]. */
    data class Rename(val id: String, val current: String) : FolderNaming
}

/** A folder's menu: from a long press on its row, or ([ofScreen]) from the ⋮ of its own screen, which can also reorder it. */
internal data class FolderMenu(val folder: FolderItem, val ofScreen: Boolean = false, val canReorder: Boolean = false)

/**
 * State and actions for the sheets and dialogs hosted over every git-notebook screen (A6, PEN-412).
 * Plain action class composed by [RootUi]; composables in `RootDialogs*` read state and call these
 * methods instead of touching `graph.api` directly.
 */
@Stable
internal class RootSheets(
    private val graph: NotebookGraph,
    private val selection: NoteSelection,
    private val snackbar: SnackbarHostState,
    private val screenScope: CoroutineScope,
    private val keep: (suspend CoroutineScope.() -> Unit) -> Unit,
    private val say: (Said) -> Unit,
    private val sayUndoable: (Said, suspend () -> Said?) -> Unit,
    private val openNote: (String) -> Unit,
    private val newNote: (String?) -> Unit,
) {
    /** The folder picker over every screen: for a new note, or to move a note. */
    var choosing by mutableStateOf<Choosing?>(null)

    /** A long press on a search result (T40 P3a, NT10): Move to folder…, Rename, Move to Trash. */
    var acting by mutableStateOf<NoteItem?>(null)

    /** A long press on a folder (T40 P4, NT3–NT5): rename it, make a subfolder, move or delete it. */
    var folderActing: FolderItem?
        get() = folderMenu?.folder
        set(value) { folderMenu = value?.let { FolderMenu(it) } }

    /** The same menu, with what it adds as a folder's screen's own ⋮. */
    var folderMenu by mutableStateOf<FolderMenu?>(null)
    var folderKeyCounter by mutableStateOf<FolderItem?>(null)

    /** Describe Notes Now asking how many of a folder's notes to send (PEN-161). */
    var folderDescribing by mutableStateOf<FolderItem?>(null)
    var folderMigratingKeys by mutableStateOf<FolderItem?>(null)

    /** Add Tag… or Remove Tag… open (PEN-311 item 1), and on which notes. */
    var tagging by mutableStateOf<TagNotesTarget?>(null)

    /** Naming a folder made or renamed here (T40 P4, NT2, NT3). */
    var folderNaming by mutableStateOf<FolderNaming?>(null)

    /** Deleting a folder (T40 P4, NT4): counts what moves up. */
    var folderDeleting by mutableStateOf<FolderItem?>(null)

    /** A folder move held for the person's choice: one of its name is there (PEN-311 item 10). */
    var folderClash by mutableStateOf<FolderClash?>(null)

    /** Moving or copying to another notebook (PEN-217): what goes, while its picker shows. */
    var transferring by mutableStateOf<TransferJob?>(null)

    /** Reordering the top level's folders (T40 P4, NT7). */
    var homeReordering by mutableStateOf(false)

    /** Reordering inside a folder (T40 P4, NT7): the folder, or null when not. */
    var folderReordering by mutableStateOf<String?>(null)

    /** New Note from Template…'s picker (PEN-363), for a note in [TemplatePick.folderId], while open. */
    var templatePick by mutableStateOf<TemplatePick?>(null)

    /** Guided New Base's steps (PEN-274), while they are open. */
    var newBaseAsk by mutableStateOf<NewBaseAsk?>(null)

    /**
     * The kinds New <Kind>… makes here (PEN-296): those of the plugins on in this notebook on
     * this phone (Pages' page unless it is turned off), read again as their state changes.
     */
    var creatable by mutableStateOf<List<PluginKindSummary>>(emptyList())

    /** New <Kind>…'s dialog (PEN-297 T6), while it is open: the folder, its path, and the kind. */
    var newItemAsk by mutableStateOf<NewItemAsk?>(null)

    /** Add Tag… or Remove Tag… on the notes chosen. */
    fun tagSelected(picked: List<Picked>, add: Boolean) {
        tagging = TagNotesTarget(add, picked.map { it.id }, picked.singleOrNull()?.title, folder = false)
    }

    /** Add Tag… or Remove Tag… on a folder's notes at any depth. */
    fun tagFolder(folder: FolderItem, add: Boolean) {
        screenScope.launch {
            tagging = TagNotesTarget(add, graph.store.folders.notesUnder(folder.id), folder.name, folder = true)
        }
    }

    /** Applies a tag to [target]'s notes in the notebook; says how many changed, or answers why not. */
    suspend fun applyTag(target: TagNotesTarget, tag: String): String? {
        val changed = attempt { graph.api.tagNotes(target.ids, tag, target.add) }.getOrElse { error ->
            return error.message ?: "Couldn’t change the tags. Try again."
        }
        tagging = null
        selection.clear()
        graph.sync.requestSync()
        snackbar.currentSnackbarData?.dismiss()
        graph.device.scope.launch { snackbar.say(TagNotesWords.said(target.add, tag, changed.size), SnackbarTone.Done) }
        return null
    }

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

    /** A new note beside [noteId], in its folder (T53 item 12). */
    fun newNoteBeside(noteId: String) {
        screenScope.launch { newNote(graph.store.placement.folderOf(noteId)) }
    }

    /** A new folder beside [noteId], in its folder (T53 item 12). */
    fun newFolderBeside(noteId: String) {
        screenScope.launch { folderNaming = FolderNaming.Create(graph.store.placement.folderOf(noteId)) }
    }

    /** Reads a folder's AI Descriptions setting for the folder action sheet. */
    suspend fun loadFolderAi(folderId: String): String =
        attempt { graph.api.aiSetting(folderId) }.getOrNull() ?: "inherit"

    /** A folder's AI Descriptions (PEN-161), set in the notebook's engine. */
    fun setFolderAi(id: String, value: String) {
        keep {
            attempt { graph.api.setAiSetting(id, value) }
                .onFailure { say(Said("Couldn’t change AI Descriptions for this folder.", SnackbarTone.Error)) }
        }
    }

    /** How many of a folder's notes Describe Notes Now would send; null when it can't be told. */
    suspend fun countToDescribe(folderId: String): Int? =
        attempt { graph.api.describeAll(folderId, countOnly = true) }.getOrNull()

    /** Describe Notes Now in a folder (PEN-161), once asked: how many go, or why none. */
    fun describeAll(folderId: String?) {
        keep {
            val count = attempt { graph.api.describeAll(folderId) }.getOrNull()
            say(
                when {
                    count == null -> Said("Couldn’t start describing. Try again once the notebook is open.", SnackbarTone.Error)
                    count == 0 -> Said("Nothing to describe: every note that’s On has a description.", SnackbarTone.Info)
                    count == 1 -> Said("Describing 1 note.", SnackbarTone.Done)
                    else -> Said("Describing $count notes.", SnackbarTone.Done)
                },
            )
        }
    }

    /** Saves a folder's key counter settings and triggers sync. */
    suspend fun saveFolderKeys(folderId: String, prefix: String?, floor: Int, inherit: Boolean) {
        attempt {
            graph.api.setFolderKeys(folderId, prefix, floor, inherit)
            graph.sync.syncNow()
        }.onFailure { err ->
            say(Said(err.message ?: "Couldn’t change the key counter.", SnackbarTone.Error))
        }
        folderKeyCounter = null
    }

    /** Previews migrating legacy `<PREFIX>-<n>` notes in [folderId]. */
    suspend fun previewMigrateKeys(folderId: String, prefix: String?): MigrateFolderKeysReply =
        graph.api.migrateFolderKeys(folderId, prefix, apply = false)

    /** Applies legacy key migration in [folderId] and triggers sync. */
    suspend fun applyMigrateKeys(folderId: String, prefix: String?) {
        attempt {
            graph.api.migrateFolderKeys(folderId, prefix, apply = true)
            graph.sync.syncNow()
        }.onFailure { err ->
            say(Said(err.message ?: "Couldn’t migrate the keys.", SnackbarTone.Error))
        }
        folderMigratingKeys = null
    }

    fun createFolder(name: String, parent: String?) {
        keep { say(createFolderAndSay(graph, name, parent)) }
    }

    fun renameFolder(id: String, name: String) {
        keep { say(renameFolderAndSay(graph, id, name)) }
    }

    private fun sayMoved(moved: SaidUndoable) = moved.through(say, sayUndoable)

    fun moveFolder(id: String, parent: String?) {
        keep {
            val folders = graph.store.folders.observeFolders().first()
            val moving = folders.firstOrNull { it.id == id }
            val beside = folders.filter { it.parentId == parent && it.id != id }
            val twin = moving?.takeIf { it.parentId != parent }?.let { m -> beside.firstOrNull { it.name.trim().equals(m.name.trim(), ignoreCase = true) } }
            if (moving != null && twin != null) {
                folderClash = FolderClash(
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
            sayMoved(moveFolderAndSay(graph, id, parent))
        }
    }

    /** The person's choice on a name clash: merge the two, or rename one and move (PEN-311 item 10). */
    fun resolveClash(clash: FolderClash, choice: ClashChoice) {
        folderClash = null
        keep {
            when (choice) {
                ClashChoice.Merge -> {
                    val ok = graph.store.folders.mergeFolder(clash.movingId, clash.existingId)
                    if (ok) graph.sync.requestSync()
                    say(
                        if (ok) Said("Merged “${clash.movingName}” into “${clash.existingName}”.", SnackbarTone.Done)
                        else Said("That folder can’t move there.", SnackbarTone.Error),
                    )
                }
                is ClashChoice.RenameMoving -> {
                    graph.store.folders.renameFolder(clash.movingId, choice.name)
                    sayMoved(moveFolderAndSay(graph, clash.movingId, clash.parentId))
                }
                is ClashChoice.RenameThere -> {
                    graph.store.folders.renameFolder(clash.existingId, choice.name)
                    sayMoved(moveFolderAndSay(graph, clash.movingId, clash.parentId))
                }
            }
        }
    }

    fun sortFolder(id: String?, mode: String) {
        keep { say(sortFolderAndSay(graph, id, mode)) }
    }

    fun reorderFolder(id: String, before: String?, after: String?) {
        keep { reorderFolderAndSay(graph, id, before, after) }
    }

    fun reorderNote(id: String, before: String?, after: String?) {
        keep { reorderNoteAndSay(graph, id, before, after) }
    }

    /** Deletes [folder] once the person has confirmed it (T40 P4, NT4). */
    fun deleteFolder(folder: FolderItem) {
        keep { say(deleteFolderAndSay(graph, folder.id, folder.name)) }
    }

    /** Duplicate (PEN-217): the copy just after the note, opened, as the Mac's. */
    fun duplicate(noteId: String) {
        keep {
            attempt { duplicateNote(graph, noteId) }
                .onSuccess { copy ->
                    selection.clear()
                    openNote(copy)
                }
                .onFailure { error ->
                    say(Said(TransferWords.duplicateFailed(error), SnackbarTone.Error))
                }
        }
    }

    /**
     * New Base (PEN-27): a base in [folderId] (null: the top level), opened, as the Mac's. With
     * Guided New Base on (PEN-274) it asks first for the notes, properties, layout and name.
     */
    fun newBase(folderId: String?) {
        // The app's settings are the device's (A1014), as Settings → Note changes them.
        if (!graph.device.settings.value.settings.guidedNewBase) return makeBase(folderId)
        keep {
            val folders = graph.store.folders.observeFolders().first()
            newBaseAsk = NewBaseAsk(folderId, folderPathOf(folders, folderId))
        }
    }

    /** Makes the base New Base chose ([choice] and [title]; none: the blank one) and opens it. */
    fun makeBase(folderId: String?, title: String? = null, choice: NewBaseChoice? = null) {
        newBaseAsk = null
        keep {
            attempt { createBaseInNotebook(graph, folderId, title, choice) }
                .onSuccess(openNote)
                .onFailure { error -> say(Said(newBaseFailed(error), SnackbarTone.Error)) }
        }
    }

    fun refreshPlugins() = keep {
        creatable = attempt { PluginsModel(graph).summary() }.getOrNull()
            ?.plugins?.filter { it.status == "on" }
            ?.flatMap { plugin -> plugin.kinds.filter { it.newTitle != null } }
            ?: creatable
    }

    /** New <Kind>… (PEN-296, PEN-297 T6): its dialog, for an item of [kind] in [folderId] (null: the top level). */
    fun newItem(folderId: String?, kind: PluginKindSummary) = keep {
        val folders = graph.store.folders.observeFolders().first()
        newItemAsk = NewItemAsk(folderId, folderPathOf(folders, folderId), kind)
    }

    /** Makes what New <Kind>… chose and opens it. */
    fun makeItem(ask: NewItemAsk, choice: NewItemChoice) = keep {
        val kind = ask.kind
        attempt {
            val made = graph.api.createItem(
                ask.folderId,
                kind.kind,
                kind.extension,
                title = choice.title.ifEmpty { null },
                describe = choice.describe.ifBlank { null },
                target = choice.target,
            )
            graph.sync.syncNow()
            made.id
        }.onSuccess(openNote).onFailure { error ->
            say(Said("Couldn’t make the ${kind.name.lowercase()}: ${error.message?.trimEnd('.') ?: "the notebook didn’t answer"}.", SnackbarTone.Error))
        }
    }

    /** New Page… (PEN-297, `page.new`): a page in [folderId], while Pages is on here. */
    fun newPage(folderId: String?) = keep {
        val kinds = creatable.takeIf { list -> list.any { it.kind == PAGES_KIND } }
            ?: attempt { PluginsModel(graph).summary() }.getOrNull()
                ?.plugins?.filter { it.status == "on" }?.flatMap { it.kinds }.orEmpty()
        val page = kinds.firstOrNull { it.kind == PAGES_KIND }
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
        keep {
            val to = withContext(Dispatchers.IO) { hub.graph(toLocalId) }
            say(transferAndSay(graph, to, toName, job, folder, tags))
        }
    }

    /** Moves one note to [folder] (null: the top level), and says so. */
    fun moveNote(noteId: String, folder: String?) {
        keep { sayMoved(moveNoteAndSay(graph, noteId, folder)) }
    }

    /** Moves the notes chosen to [folder] (null: the top level) in one pick (A652), and says so. */
    fun moveNotes(picked: List<Picked>, folder: String?) {
        keep {
            sayMoved(moveNotesAndSay(graph.store, picked.map { it.id }, folder, folderWhere(graph, folder)) { graph.sync.requestSync() })
        }
    }
}
