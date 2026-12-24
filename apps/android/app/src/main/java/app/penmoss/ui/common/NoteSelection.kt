package app.penmoss.ui.common

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import app.penmoss.analytics.trackedClick
import app.penmoss.data.NoteStore
import app.penmoss.ui.folders.TransferWords
import app.penmoss.ui.folders.putBackAndSay
import app.penmoss.ui.settings.SettingsIcons
import app.penmoss.ui.trash.UNDO_MS
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/*
 * Several notes at once on the phone (T42, A570; T40 NT26, A652): the web's tree selection and
 * context menu as Android's selection mode. A long press on a note in a list (Home, a folder, All
 * notes, a tag's notes) selects it and puts a contextual bar over the screen's own: the count,
 * Move (one folder picker for all of them) and Move to Trash (one Undo for all); Rename too while
 * one note is chosen. Taps then add or remove notes; folders wait. Back, the bar's ✕, or leaving
 * the screen ends it, and a chosen note the list stops showing is no longer chosen. Search's
 * results keep their one-note sheet: they change as the query does.
 */

/** A note chosen in a list's selection mode: its id, and its title for the messages. */
data class Picked(val id: String, val title: String)

/** The notes chosen, in the order they were chosen (moves keep that order, as the web's do). */
@Stable
class NoteSelection {
    var picked: List<Picked> by mutableStateOf(emptyList())
        private set

    val active: Boolean get() = picked.isNotEmpty()

    fun contains(id: String): Boolean = picked.any { it.id == id }

    /** Starts selection mode with [note] (a long press). */
    fun start(note: NoteItem) {
        picked = listOf(Picked(note.id, note.title))
    }

    /** Adds [note], or takes it out; the last one out ends selection mode. */
    fun toggle(note: NoteItem) {
        picked = if (contains(note.id)) picked.filterNot { it.id == note.id } else picked + Picked(note.id, note.title)
    }

    fun clear() {
        if (picked.isNotEmpty()) picked = emptyList()
    }

    /** Keeps only the notes in [shown]: the bar never acts on a note out of sight (review S2). */
    fun retain(shown: Set<String>) {
        if (picked.any { it.id !in shown }) picked = picked.filter { it.id in shown }
    }
}

/**
 * A list's notes as they are now: a chosen note a sync pass, a move elsewhere or Home's recent
 * notes rolling over takes off the list is no longer chosen, and selection mode ends when none is
 * left (review S2). Only the screen in front prunes, not one sliding out.
 */
@Composable
internal fun KeepSelectionShown(notes: List<NoteItem>) {
    val selection = LocalNoteSelection.current ?: return
    val state by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val front = state.isAtLeast(Lifecycle.State.RESUMED)
    val shown = remember(notes) { notes.mapTo(HashSet()) { it.id } }
    LaunchedEffect(shown, front, selection.active) {
        if (front && selection.active) selection.retain(shown)
    }
}

/**
 * A list screen's own top bar, which [SelectionBar] covers while notes are chosen: out of
 * TalkBack's reach then, so swiping cannot land on the Search or ⋮ underneath (review S4).
 */
@Composable
internal fun Modifier.underSelectionBar(): Modifier =
    if (LocalNoteSelection.current?.active == true) clearAndSetSemantics {} else this

/** Whether notes are being chosen here: the + gives way, as the bar's actions are the ones to use. */
@Composable
@ReadOnlyComposable
internal fun choosingNotes(): Boolean = LocalNoteSelection.current?.active == true

/** The selection the lists' rows join while it is active; null where a list has none. */
val LocalNoteSelection = staticCompositionLocalOf<NoteSelection?> { null }

/** What the bar and its actions call the notes chosen: the title of one, else how many. */
internal fun selectionName(picked: List<Picked>): String =
    picked.singleOrNull()?.let { "“${Items.noteTitle(it.title)}”" } ?: noteCount(picked.size)

/** The folder picker's title for a Move of [picked]. */
internal fun moveTitle(picked: List<Picked>): String =
    "Move ${picked.singleOrNull()?.let { "“${Items.noteTitle(it.title)}”" } ?: counted(picked.size, "Note")} To…"

/**
 * The contextual bar over the screen while notes are chosen: ✕, the count, Move, Move to Trash,
 * and, for one note, New Note Here and New Folder Here (beside it, in its folder: T53 item 12),
 * Copy Agent Reference (T52 item 4), Pin to Quick Access, Rename and Duplicate in its ⋮ menu, with Move to Notebook…
 * and Copy to Notebook… for one note or several when there is another notebook (PEN-217).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SelectionBar(
    picked: List<Picked>,
    onClose: () -> Unit,
    onMove: () -> Unit,
    onTrash: () -> Unit,
    onRename: () -> Unit,
    modifier: Modifier = Modifier,
    /** Copy Agent Reference for the one note chosen (T52 item 4); none offered when null. */
    onCopyAgentReference: (() -> Unit)? = null,
    /** A new note or folder beside the one note chosen, in its folder (T53 item 12); none when null. */
    onNewNoteHere: (() -> Unit)? = null,
    onNewFolderHere: (() -> Unit)? = null,
    /** Duplicate the one note chosen (PEN-217); none offered when null. */
    onDuplicate: (() -> Unit)? = null,
    /** Move or copy the notes chosen to another notebook (PEN-217): none with no other notebook. */
    onTransfer: ((move: Boolean) -> Unit)? = null,
    /** Add Tag… or Remove Tag… on the notes chosen (PEN-311 item 1); none offered when null. */
    onTag: ((add: Boolean) -> Unit)? = null,
    /** Whether the one note chosen is in Quick Access, and pinning or unpinning it; none offered when null. */
    pinned: Boolean? = null,
    onPin: () -> Unit = {},
) {
    val name = selectionName(picked)
    TopAppBar(
        modifier = modifier.testTag("selectionBar"),
        navigationIcon = {
            IconButton(onClick = trackedClick("selection.close", onClose), modifier = Modifier.testTag("selectionClose")) { Icon(Icons.Default.Close, contentDescription = "Cancel Selection") }
        },
        title = {
            // Read out as notes are added or taken out.
            Text("${picked.size} Selected", Modifier.testTag("selectionCount").semantics { liveRegion = LiveRegionMode.Polite })
        },
        actions = {
            IconButton(onClick = trackedClick("selection.move", onMove), modifier = Modifier.testTag("selectionMove")) { Icon(FolderIcon, contentDescription = "Move $name to a folder") }
            IconButton(onClick = trackedClick("selection.trash", onTrash), modifier = Modifier.testTag("selectionTrash")) { Icon(Icons.Default.Delete, contentDescription = "Move $name to Trash") }
            if (picked.size == 1 || onTransfer != null || onTag != null) {
                val one = picked.size == 1
                var more by remember { mutableStateOf(false) }
                IconButton(onClick = trackedClick("selection.more") { more = true }, modifier = Modifier.testTag("selectionMore")) { Icon(Icons.Default.MoreVert, contentDescription = "More Actions") }
                val close = { more = false }
                DropdownMenu(expanded = more, onDismissRequest = close) {
                    // The Mac's menu for a note's row, in its order.
                    if (one) {
                        if (onNewNoteHere != null || onNewFolderHere != null) SelectionNew(onNewNoteHere, onNewFolderHere, close)
                        onCopyAgentReference?.let { MoreItem("Copy Agent Reference", "selectionCopyAgentReference", "selection.more.copy-agent-reference", close, it) }
                        if (pinned != null) {
                            MoreItem(
                                if (pinned) "Unpin from Quick Access" else "Pin to Quick Access",
                                "selectionPin",
                                if (pinned) "tree.note-menu.quick-access.unpin" else "tree.note-menu.quick-access.pin",
                                close,
                                onPin,
                            )
                        }
                        MoreItem("Rename", "selectionRename", "selection.more.rename", close, onRename)
                        onDuplicate?.let { MoreItem(TransferWords.DUPLICATE, "selectionDuplicate", "tree.note-menu.duplicate", close, it) }
                        SelectionIcon(picked.first(), close)
                    }
                    // Move to Notebook… and Copy to Notebook…, after Move to Folder… as on the Mac (PEN-217).
                    if (onTransfer != null) {
                        val noun = if (one) null else "${picked.size} Notes"
                        MoreItem(TransferWords.menu(move = true, noun), "selectionMoveToNotebook", "tree.transfer.move", close) { onTransfer(true) }
                        MoreItem(TransferWords.menu(move = false, noun), "selectionCopyToNotebook", "tree.transfer.copy", close) { onTransfer(false) }
                    }
                    // Add Tag… and Remove Tag…, as the Mac's sidebar menu (PEN-311 item 1).
                    if (onTag != null) {
                        MoreItem("Add Tag…", "selectionAddTag", "tree.note-menu.add-tag", close) { onTag(true) }
                        MoreItem("Remove Tag…", "selectionRemoveTag", "tree.note-menu.remove-tag", close) { onTag(false) }
                    }
                }
            }
        },
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = MaterialTheme.colorScheme.secondaryContainer,
            titleContentColor = MaterialTheme.colorScheme.onSecondaryContainer,
            navigationIconContentColor = MaterialTheme.colorScheme.onSecondaryContainer,
            actionIconContentColor = MaterialTheme.colorScheme.onSecondaryContainer,
        ),
    )
}

/** One item of the bar's ⋮ menu: it closes the menu, then does [action], counted as [event]. */
@Composable
private fun MoreItem(label: String, tag: String, event: String, close: () -> Unit, action: () -> Unit) {
    DropdownMenuItem(
        text = { Text(label) },
        onClick = trackedClick(event) {
            close()
            action()
        },
        modifier = Modifier.testTag(tag),
    )
}

/** New's Note and Folder, beside the note, as the Mac's (PEN-341). */
@Composable
private fun SelectionNew(onNote: (() -> Unit)?, onFolder: (() -> Unit)?, close: () -> Unit) {
    DropdownSubmenu("New", "selectionNew", event = "selection.more.new") {
        onNote?.let { new ->
            DropdownIconItem(SettingsIcons.Note, "Note", "selectionNewNote", event = "selection.more.new-note") {
                close()
                new()
            }
        }
        onFolder?.let { new ->
            DropdownIconItem(SettingsIcons.FolderPlus, "Folder", "selectionNewFolder", event = "selection.more.new-folder") {
                close()
                new()
            }
        }
    }
    HorizontalDivider()
}

/** Set Icon… and Remove Icon while the Icons plugin is on (PEN-371), after Duplicate as on the Mac. */
@Composable
private fun SelectionIcon(note: Picked, close: () -> Unit) {
    val icons = LocalItemIcons.current
    if ("note" !in icons.targets) return
    val has = icons.of("note", note.id) != null
    MoreItem(if (has) "Change Icon…" else "Set Icon…", "selectionSetIcon", "item-icon.set", close) { ItemIconRequests.ask("note", note.id, note.title) }
    if (has) MoreItem("Remove Icon", "selectionRemoveIcon", "item-icon.remove", close) { icons.set("note", note.id, null) }
}

/**
 * Moves every note in [ids] to [folderId] (null: the top level), each to the end in order (A570):
 * at once on the phone, each filed on the engine with the next pass. A note that cannot move
 * stops none of the others. Returns what to tell the person, in the web's words (`moveSummary`):
 * notes already there count as neither moved nor refused (review N1), and a folder gone from the
 * phone is named as the reason, not the notes (#137, A658). [where] names the folder
 * (`folderWhere`). When every one could go, Undo puts them back where they were (A2041).
 */
internal suspend fun moveNotesAndSay(store: NoteStore, ids: List<String>, folderId: String?, where: String, requestSync: () -> Unit): SaidUndoable {
    val before = store.placement.placesOf(ids)
    val results = ids.map { store.placement.moveNote(it, folderId) }
    if (NoteStore.Move.MOVED in results) requestSync()
    val moved = results.count { it == NoteStore.Move.MOVED }
    val gone = results.count { it == NoteStore.Move.REFUSED }
    val noFolder = results.count { it == NoteStore.Move.NO_FOLDER }
    val refused = gone + noFolder
    val already = ids.size - moved - refused
    val folderGone = "${where.replaceFirstChar(Char::uppercase)} isn’t on this phone any more"
    val notesGone = "${if (gone == 1) "it isn’t" else "they aren’t"} on this phone any more"
    // The folder can go part way through: then the notes after it could not move for that.
    val why = "$refused could not move: " + when {
        noFolder == 0 -> notesGone
        gone == 0 -> folderGone
        else -> "$folderGone, and $gone of them aren’t either"
    }
    val said = when {
        noFolder == ids.size -> Said("$folderGone.", SnackbarTone.Error)
        refused == 0 && moved == 0 -> Said("Already in $where.", SnackbarTone.Info)
        refused == 0 -> {
            // One is named, as when it moves on its own.
            val one = if (moved == 1) store.editor.noteTitle(ids[results.indexOf(NoteStore.Move.MOVED)]).orEmpty() else null
            Said("Moved ${one?.let { "“${Items.noteTitle(it)}”" } ?: noteCount(moved)} to $where", SnackbarTone.Done)
        }
        refused == ids.size -> Said(if (ids.size == 1) "This note can’t be moved." else "None of the ${ids.size} notes could move to $where.", SnackbarTone.Error)
        moved == 0 -> Said("$already already in $where; $why.", SnackbarTone.Error)
        else -> Said("Moved $moved of ${ids.size} notes to $where; $why.", SnackbarTone.Error)
    }
    if (moved == 0 || refused > 0) return SaidUndoable(said)
    val went = ids.filterIndexed { index, _ -> results[index] == NoteStore.Move.MOVED }.toSet()
    return SaidUndoable(said, putBackAndSay(store, before.filter { it.id in went }, requestSync))
}

/** What Move to Trash of several notes said, and then what its Undo did. */
internal data class TrashOutcome(val said: String, val undone: String?)

/**
 * Move to Trash for several notes (A570, A524): each goes on its own, so one that fails stops none
 * of the others, and one snackbar offers Undo for all of them for [undoFor]. Undo brings each
 * back, and says which could not be. The pass that follows sends what is left to send.
 */
internal fun CoroutineScope.moveNotesToTrashWithUndo(
    store: NoteStore,
    requestSync: () -> Unit,
    snackbar: SnackbarHostState,
    ids: List<String>,
    undoFor: Long = UNDO_MS,
    sayFor: Long = UNDO_MS,
    onDone: (TrashOutcome) -> Unit = {},
) = launch {
    val moved = ids.filter { store.trash.moveToTrash(it) }
    if (moved.isEmpty()) {
        // Said, not silent (#137, A658): each was gone from the phone already, so nothing to undo.
        requestSync()
        snackbar.currentSnackbarData?.dismiss()
        snackbar.say(noneToTrash(ids.size), SnackbarTone.Error)
        return@launch
    }
    val missed = ids.size - moved.size
    val said = if (missed == 0) "Moved ${noteCount(moved.size)} to Trash" else "Moved ${moved.size} of ${ids.size} notes to Trash; $missed could not be: not on this phone any more"
    snackbar.currentSnackbarData?.dismiss()
    val undone = withTimeoutOrNull(undoFor) {
        snackbar.say(said, SnackbarTone.Trash, actionLabel = "Undo", duration = SnackbarDuration.Indefinite)
    } == SnackbarResult.ActionPerformed
    var undoSaid: String? = null
    if (undone) {
        val failed = moved.count { store.trash.restoreFromTrash(it) == NoteStore.Restore.NOT_IN_TRASH }
        undoSaid = if (failed == 0) {
            "Restored ${noteCount(moved.size)}"
        } else {
            "Restored ${moved.size - failed} of ${moved.size} notes; $failed could not be: not in Trash any more"
        }
    }
    requestSync()
    onDone(TrashOutcome(said, undoSaid))
    // What Undo did, said for a while; never waited on past [sayFor], so the move always ends.
    if (undoSaid != null) withTimeoutOrNull(sayFor) { snackbar.say(undoSaid, SnackbarTone.Done) }
}

/** What Move to Trash says when none of [count] notes could go (#137, A658): each had gone already. */
internal fun noneToTrash(count: Int): String =
    if (count == 1) "This note can’t be moved to Trash: it isn’t on this phone any more" else "None of the $count notes could move to Trash: they aren’t on this phone any more"
