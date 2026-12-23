package app.penmoss.ui

import androidx.compose.runtime.Composable
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.ui.bases.NewBaseAsk
import app.penmoss.ui.bases.NewBaseSheet
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.Picked
import app.penmoss.ui.plugins.NewItemDialog
import app.penmoss.ui.trash.NoteActionsSheet

/** Note long-press action sheet host (T40 P3a, NT10). */
@Composable
internal fun NoteActionsHost(root: RootUi, note: NoteItem, others: List<GitNotebookView>?) {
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
        pinned = root.pinnedNote(note.id),
        onPin = {
            root.acting = null
            root.pinNote(note.id)
        },
        noteId = note.id,
        onTag = { add ->
            root.acting = null
            root.tagSelected(listOf(Picked(note.id, note.title)), add)
        },
    )
}

/** New <Kind>… dialog host (PEN-297 T6). */
@Composable
internal fun NewItemHost(root: RootUi, ask: NewItemAsk) {
    NewItemDialog(
        ask.kind,
        goesIn = ask.path ?: "${root.graph.name} (Top Level)",
        sessions = root.graph.api,
        onDismiss = { root.newItemAsk = null },
        onCreate = { choice -> root.makeItem(ask, choice) },
    )
}

/** Guided New Base sheet host (PEN-274). */
@Composable
internal fun NewBaseHost(root: RootUi, ask: NewBaseAsk) {
    NewBaseSheet(
        root.graph,
        ask,
        onMake = { title, choice -> root.makeBase(ask.folderId, title, choice) },
        onBlank = { root.makeBase(ask.folderId) },
        onDismiss = { root.newBaseAsk = null },
    )
}
