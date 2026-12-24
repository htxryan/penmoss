package app.penmoss.ui.folders

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.data.ItemPlace
import app.penmoss.data.NoteStore
import app.penmoss.ui.common.FolderChoice
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SaidUndoable
import app.penmoss.ui.common.SnackbarTone
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.serialization.SerializationException

/** The folder picker over the phone's tree (T38), offline too: the tree is in Room. */
@Composable
fun FolderPickerFor(graph: NotebookGraph, title: String, current: String?, onPick: (String?) -> Unit, onDismiss: () -> Unit) {
    val choices by remember {
        combine(graph.store.folders.observeFolders(), graph.store.folders.observeRootSortMode()) { folders, mode ->
            Items.folderChoices(mode, folders)
        }.flowOn(Dispatchers.Default)
    }.collectAsStateWithLifecycle(listOf(FolderChoice(null, Items.TOP_LEVEL, 0)))
    FolderPickerSheet(title, choices, current, onPick, onDismiss)
}

/** The folder picker for moving a folder: without the folder itself and its subfolders (T40 P4, NT5). */
@Composable
fun FolderPickerForMove(graph: NotebookGraph, title: String, current: String?, exclude: String, onPick: (String?) -> Unit, onDismiss: () -> Unit) {
    val choices by remember(exclude) {
        combine(graph.store.folders.observeFolders(), graph.store.folders.observeRootSortMode()) { folders, mode ->
            Items.folderChoicesExcluding(mode, folders, exclude)
        }.flowOn(Dispatchers.Default)
    }.collectAsStateWithLifecycle(listOf(FolderChoice(null, Items.TOP_LEVEL, 0)))
    FolderPickerSheet(title, choices, current?.takeIf { id -> choices.any { it.id == id } }, onPick, onDismiss)
}

/** Where a move went, as its snackbar names it: “Garden”, or the top level (A2041). */
suspend fun folderWhere(graph: NotebookGraph, folderId: String?): String {
    if (folderId == null) return Items.THE_TOP_LEVEL
    val name = graph.store.folders.observeFolders().first().firstOrNull { it.id == folderId }?.name ?: return "the folder"
    return "“${Items.folderName(name)}”"
}

/**
 * Moves a note on this phone and has it filed on the engine when it can be (T38): at once
 * online, after the next pass that reaches Penmoss offline. Returns what to tell the person, with
 * the Undo that puts it back where it was (A2041).
 */
suspend fun moveNoteAndSay(graph: NotebookGraph, noteId: String, folderId: String?): SaidUndoable {
    val store = graph.store
    val before = store.placement.placesOf(listOf(noteId))
    val result = store.placement.moveNote(noteId, folderId)
    if (result == NoteStore.Move.MOVED) graph.sync.requestSync()
    val said = oneMoveSaid(result, Items.noteTitle(store.editor.noteTitle(noteId).orEmpty()), folderWhere(graph, folderId))
    return SaidUndoable(said, if (result == NoteStore.Move.MOVED) putBackAndSay(store, before) { graph.sync.requestSync() } else null)
}

/** A move's Undo: every note back in its folder at its place, silent unless one could not go (A2041). */
internal fun putBackAndSay(store: NoteStore, before: List<ItemPlace>, requestSync: () -> Unit): suspend () -> Said? = {
    val refused = store.placement.putBack(before)
    if (refused < before.size) requestSync()
    when {
        refused == 0 -> null
        before.size == 1 -> Said("It couldn’t go back: the note or its folder isn’t on this phone any more.", SnackbarTone.Error)
        else -> Said("$refused of ${before.size} notes couldn’t go back: they or their folder aren’t on this phone any more.", SnackbarTone.Error)
    }
}

/**
 * What the move of one note, [title], says (T38), in the Mac's words, with [where] it went
 * ([folderWhere]). A folder gone from the phone is said as that (#137, A658); its name went with it.
 */
internal fun oneMoveSaid(result: NoteStore.Move, title: String, where: String): Said = when (result) {
    NoteStore.Move.MOVED -> Said("Moved “$title” to $where", SnackbarTone.Done)
    NoteStore.Move.ALREADY_THERE -> Said("Already in $where.", SnackbarTone.Info)
    NoteStore.Move.REFUSED -> Said("This note can’t be moved.", SnackbarTone.Error)
    NoteStore.Move.NO_FOLDER -> Said(FOLDER_GONE, SnackbarTone.Error)
}

/** What a folder action says when the folder has gone from the phone meanwhile. */
private const val FOLDER_GONE = "That folder isn’t on this phone any more."

/**
 * Folder actions on this phone (T40 P4, NT2–NT7): each shows at once and is queued to the
 * engine, offline too; the pass is asked for now. Returns what to tell the person.
 */
suspend fun createFolderAndSay(graph: NotebookGraph, name: String, parentId: String?): Said {
    val id = graph.store.folders.createFolder(name, parentId)
    if (id != null) graph.sync.requestSync()
    return if (id == null) Said("That folder isn’t on this phone yet.", SnackbarTone.Error) else Said("Made the folder “$name”.", SnackbarTone.Done)
}

suspend fun renameFolderAndSay(graph: NotebookGraph, id: String, name: String): Said {
    val ok = graph.store.folders.renameFolder(id, name)
    if (ok) graph.sync.requestSync()
    return if (ok) Said("Renamed to “$name”.", SnackbarTone.Done) else Said(FOLDER_GONE, SnackbarTone.Error)
}

suspend fun moveFolderAndSay(graph: NotebookGraph, id: String, parentId: String?): SaidUndoable {
    val before = graph.store.folders.placeOf(id)
    val result = graph.store.folders.moveFolder(id, parentId)
    val where = folderWhere(graph, parentId)
    return when (result) {
        NoteStore.FolderMove.MOVED -> {
            graph.sync.requestSync()
            SaidUndoable(Said("Moved ${folderWhere(graph, id)} to $where", SnackbarTone.Done)) {
                if (before != null && graph.store.folders.putBack(before)) {
                    graph.sync.requestSync()
                    null
                } else {
                    Said("The folder couldn’t go back: the one it was in isn’t on this phone any more.", SnackbarTone.Error)
                }
            }
        }
        NoteStore.FolderMove.ALREADY_THERE -> SaidUndoable(Said("Already in $where.", SnackbarTone.Info))
        NoteStore.FolderMove.REFUSED -> SaidUndoable(Said("That folder can’t move there.", SnackbarTone.Error))
    }
}

/** What Move to Trash says, in the Mac's words (PEN-311 item 5): the folder and its notes. */
internal fun folderDeletedMessage(name: String?, notes: Int = 0): String =
    "Moved ${name?.let { "“${Items.folderName(it)}”" } ?: "the folder"}" +
        (if (notes == 0) "" else " and ${if (notes == 1) "1 note" else "$notes notes"}") + " to Trash."

suspend fun deleteFolderAndSay(graph: NotebookGraph, id: String, name: String? = null): Said {
    val notes = graph.store.folders.folderDeleteSummary(id)?.notes ?: 0
    val ok = graph.store.folders.deleteFolder(id, withNotes = true)
    if (ok) graph.sync.requestSync()
    return if (!ok) Said(FOLDER_GONE, SnackbarTone.Error) else Said(folderDeletedMessage(name, notes), SnackbarTone.Trash)
}

suspend fun sortFolderAndSay(graph: NotebookGraph, id: String?, mode: String): Said {
    val ok = graph.store.folders.setSortMode(id, mode)
    if (ok) graph.sync.requestSync()
    if (!ok) return Said(FOLDER_GONE, SnackbarTone.Error)
    val sorted = when (mode) {
        "alpha" -> "Sorted A–Z."
        "modified" -> "Sorted by last modified."
        else -> "Sorted by hand."
    }
    return Said(sorted, SnackbarTone.Done)
}

suspend fun reorderFolderAndSay(graph: NotebookGraph, id: String, before: String?, after: String?) {
    if (graph.store.folders.reorderFolder(id, before, after)) graph.sync.requestSync()
}

suspend fun reorderNoteAndSay(graph: NotebookGraph, id: String, before: String?, after: String?) {
    if (graph.store.placement.reorderNote(id, before, after)) graph.sync.requestSync()
}

/**
 * Refreshes the tag suggestions from `tags` (T38) when the tag sheet opens; offline, the
 * last list stays. A refused token is left for sync to notice.
 */
suspend fun refreshTagList(graph: NotebookGraph) {
    try {
        graph.store.index.saveTagList(graph.api.tags())
    } catch (offline: IOException) {
        // Offline, or the engine said no: the cached list serves.
    } catch (unreadable: SerializationException) {
        // A reply this version cannot read: the cached list serves.
    }
}
