package app.penmoss.ui.bases

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.moveNotesAndSay
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.folders.FolderPickerFor
import app.penmoss.ui.folders.moveNoteAndSay
import app.penmoss.ui.tags.TagNotesDialog
import app.penmoss.ui.tags.TagNotesTarget
import app.penmoss.ui.tags.TagNotesWords
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first

/** Every sheet and dialog of a base's screen, the one [sheet] names open. */
@Composable
internal fun BaseSheets(
    graph: NotebookGraph,
    state: BaseScreenState,
    reply: BaseScreenReply,
    sheet: BaseSheet?,
    selected: Set<String> = emptySet(),
    onToggleSelect: (String) -> Unit = {},
    onClearSelection: () -> Unit = {},
    onSheet: (BaseSheet?) -> Unit,
    onOpenNote: (String) -> Unit,
    onTrash: () -> Unit,
    onTrashNotes: (List<String>) -> Unit = {},
    onCopyAgentReference: () -> Unit,
    say: (Said) -> Unit,
) {
    val view = reply.shownView ?: return
    val close = { onSheet(null) }
    val selectedList = remember(selected, reply.rows) {
        reply.rows.map { it.id }.filter { it in selected }
    }
    when (sheet) {
        null -> Unit
        BaseSheet.Actions -> BaseActionsSheet(graph, state, reply, onSheet, onTrash, onCopyAgentReference, say)
        BaseSheet.Settings -> BaseSettingsSheet(state, reply, view, close)
        BaseSheet.RenameBase -> RenameDialog("Rename Base", Items.noteTitle(reply.base.title), onDismiss = close) { state.rename(it) }
        BaseSheet.MoveBase -> FolderPickerFor(
            graph,
            title = "Move “${Items.noteTitle(reply.base.title)}” To…",
            current = graph.store.editor.observeNote(state.baseId).collectAsStateWithLifecycle(null).value?.folderId,
            onPick = { folder ->
                close()
                state.launch { say(moveNoteAndSay(graph, state.baseId, folder)) }
            },
            onDismiss = close,
        )
        BaseSheet.History -> HistorySheet(graph, state.baseId, close)
        BaseSheet.Info -> BaseInfoSheet(graph, state.baseId, close)
        BaseSheet.Comments -> BaseCommentsSheet(graph, state.baseId, close)
        BaseSheet.Filter -> FilterSheet(state, reply, view, close)
        is BaseSheet.ColumnFilter -> ColumnFilterSheet(state, reply, view, sheet.property, close)
        BaseSheet.Sort -> BaseSortSheet(state, reply, view, close)
        BaseSheet.Group -> BaseGroupSheet(state, reply, view, close)
        BaseSheet.Options -> BaseOptionsSheet(state, reply, view, onSheet)
        BaseSheet.Properties -> PropertiesSheet(state, reply, view, close)
        BaseSheet.Results -> BaseResultsSheet(state, reply, view, close, say)
        BaseSheet.ViewSettings -> ViewSettingsSheet(state, reply, view, close)
        BaseSheet.NewView -> BaseNewViewSheet(state, reply, close)
        BaseSheet.RenameView -> RenameDialog("Rename View", view.name, onDismiss = close, problem = { viewNameProblem(reply, it, view.id) }) {
            state.change(BaseChanges.renameView(view.id, it))
        }
        BaseSheet.DeleteView -> ConfirmDialog(
            title = "Delete “${view.name}”?",
            body = "Its filter, columns and sort go. The notes stay as they are.",
            confirmLabel = "Delete View",
            confirmEvent = "base.view.delete-confirm",
            cancelEvent = "base.view.delete-cancel",
            onConfirm = {
                close()
                state.change(BaseChanges.deleteView(view.id), done = "Deleted the view “${view.name}”")
            },
            onDismiss = close,
            destructive = true,
            confirmTag = "baseDeleteViewConfirm",
            dialog = "baseDeleteView",
        )
        is BaseSheet.Card -> BaseCardSheet(state, reply, sheet.noteId, sheet.noteId in selected, { onToggleSelect(sheet.noteId) }, onOpenNote, close)
        is BaseSheet.Cell -> BaseCellSheet(graph, state, reply, sheet.noteId, sheet.property, close)
        is BaseSheet.Summary -> BaseSummarySheet(state, reply, view, sheet.property, close)
        BaseSheet.BulkProperty -> BaseBulkPropertySheet(state, reply, selectedList, close)
        is BaseSheet.BulkTag -> {
            val target = remember(selectedList, sheet.add) {
                val singleTitle = selectedList.singleOrNull()?.let { id -> reply.rows.firstOrNull { it.id == id }?.let { rowTitle(reply, it) } }
                TagNotesTarget(sheet.add, selectedList, singleTitle, folder = false)
            }
            val carried by produceState(emptyMap<String, Int>(), target) { value = graph.store.index.tagCounts(target.ids) }
            val inUse by produceState(emptyMap<String, Int>(), target) {
                value = graph.store.index.observeNoteTags().first().flatMap { it.toSet() }.groupingBy { it }.eachCount()
            }
            TagNotesDialog(
                target = target,
                carried = carried,
                inUse = inUse,
                onApply = { tag ->
                    try {
                        val changed = graph.api.tagNotes(target.ids, tag, target.add)
                        close()
                        state.refresh()
                        graph.sync.requestSync()
                        say(Said(TagNotesWords.said(target.add, tag, changed.size), SnackbarTone.Done))
                        null
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Exception) {
                        error.message ?: "Couldn’t change the tags. Try again."
                    }
                },
                onDismiss = close,
            )
        }
        BaseSheet.BulkMove -> FolderPickerFor(
            graph,
            title = "Move ${counted(selectedList.size, "Note")} To…",
            current = null,
            onPick = { folder ->
                close()
                state.launch {
                    val folderName = folder?.let { id -> reply.folders.firstOrNull { it.id == id }?.path } ?: "Top Level"
                    say(moveNotesAndSay(graph.store, selectedList, folder, folderName) { graph.sync.requestSync() })
                    state.load()
                }
            },
            onDismiss = close,
        )
        BaseSheet.BulkMoveLane -> BaseBulkMoveLaneSheet(state, reply, selectedList, onClearSelection, close)
        BaseSheet.BulkTrash -> ConfirmDialog(
            title = "Move ${counted(selectedList.size, "Note")} to Trash?",
            body = "${noteCount(selectedList.size).replaceFirstChar { it.uppercase() }} will move to Trash and can be restored from Undo or Trash.",
            confirmLabel = "Move to Trash",
            confirmEvent = "base.bulk.trash-confirm",
            cancelEvent = "base.bulk.trash-cancel",
            onConfirm = {
                close()
                onClearSelection()
                onTrashNotes(selectedList)
            },
            onDismiss = close,
            destructive = true,
            confirmTag = "baseBulkTrashConfirm",
            dialog = "baseBulkTrash",
        )
    }
}
