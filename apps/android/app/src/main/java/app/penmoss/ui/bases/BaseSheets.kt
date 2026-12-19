package app.penmoss.ui.bases

import android.content.ClipData
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.ClipEntry
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseSortSpec
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SQUARE
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.moveNotesAndSay
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import app.penmoss.ui.folders.FolderPickerFor
import app.penmoss.ui.folders.moveNoteAndSay
import app.penmoss.ui.history.HistoryRoute
import app.penmoss.ui.note.EditOptionsSheet
import app.penmoss.ui.note.OptionChip
import app.penmoss.ui.note.OptionPickerSheet
import app.penmoss.ui.note.toggleQuickAccess
import app.penmoss.ui.tags.TagNotesDialog
import app.penmoss.ui.tags.TagNotesTarget
import app.penmoss.ui.tags.TagNotesWords
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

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
        BaseSheet.Actions -> ActionsSheet(graph, state, reply, onSheet, onTrash, onCopyAgentReference, say)
        BaseSheet.Settings -> SettingsSheet(state, reply, view, close)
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
        BaseSheet.Sort -> SortSheet(state, reply, view, close)
        BaseSheet.Group -> GroupSheet(state, reply, view, close)
        BaseSheet.Options -> OptionsSheet(state, reply, view, onSheet)
        BaseSheet.Properties -> PropertiesSheet(state, reply, view, close)
        BaseSheet.Results -> ResultsSheet(state, reply, view, close, say)
        BaseSheet.ViewSettings -> ViewSettingsSheet(state, reply, view, close)
        BaseSheet.NewView -> NewViewSheet(state, reply, close)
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
        is BaseSheet.Card -> CardSheet(state, reply, sheet.noteId, sheet.noteId in selected, { onToggleSelect(sheet.noteId) }, onOpenNote, close)
        is BaseSheet.Cell -> CellSheet(graph, state, reply, sheet.noteId, sheet.property, close)
        is BaseSheet.Summary -> SummarySheet(state, reply, view, sheet.property, close)
        BaseSheet.BulkProperty -> BulkPropertySheet(state, reply, selectedList, close)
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
                    } catch (error: kotlinx.coroutines.CancellationException) {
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
        BaseSheet.BulkMoveLane -> BulkMoveLaneSheet(state, reply, selectedList, onClearSelection, close)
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

/** A sheet's title with its Done. */
@Composable
internal fun SheetHead(title: String, onDone: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        SheetTitle(title, Modifier.weight(1f))
        TextButton(onClick = trackedClick("base.sheet.done", onDone), modifier = Modifier.testTag("baseSheetDone")) { Text("Done") }
    }
}

/** A heading over a group of a sheet's rows. */
@Composable
internal fun SheetLabel(text: String) {
    Text(text, Modifier.padding(start = 24.dp, end = 24.dp, top = 16.dp, bottom = 4.dp), style = MaterialTheme.roles.listHead, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** A sheet's help line. */
@Composable
internal fun SheetHelp(text: String) {
    Text(text, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** Equal answers in a segmented row, filling it: each `value to label`. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Segments(choices: List<Pair<String, String>>, selected: String?, event: String, tag: String, onPick: (String) -> Unit) {
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag(tag)) {
        choices.forEachIndexed { index, (value, label) ->
            SegmentedButton(
                selected = selected == value,
                onClick = trackedClick(event) { onPick(value) },
                shape = SegmentedButtonDefaults.itemShape(index, choices.size, SQUARE),
                icon = {},
                modifier = Modifier.testTag("$tag-$value"),
            ) { Text(label, maxLines = 1, softWrap = false) }
        }
    }
}

/** The scrolling body of a sheet. */
@Composable
internal fun SheetBody(tag: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp).testTag(tag), content = content)
}

/** Why a name can't name a view of the base (`except`: the view being renamed), or null, as core's `viewNameProblem`. */
internal fun viewNameProblem(reply: BaseScreenReply, name: String, except: String? = null): String? {
    val wanted = name.trim()
    return when {
        wanted.isEmpty() -> "Give the view a name."
        wanted.length > 80 -> "Use 80 characters or fewer."
        reply.definition.views.any { it.id != except && it.name.trim().equals(wanted, ignoreCase = true) } -> "This base already has a view with that name."
        else -> null
    }
}

// ---------------------------------------------------------------------------------------------
// The base's ⋮: Base Actions, Base Settings…, Rename Base, History

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ActionsSheet(
    graph: NotebookGraph,
    state: BaseScreenState,
    reply: BaseScreenReply,
    onSheet: (BaseSheet?) -> Unit,
    onTrash: () -> Unit,
    onCopyAgentReference: () -> Unit,
    say: (Said) -> Unit,
) {
    val settings by graph.device.settings.collectAsStateWithLifecycle()
    val notebookSettings by graph.settings.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val relayUrl = notebookSettings.settings.relayUrl
    val pinned = state.baseId in settings.settings.quickAccess
    val tracked = rememberTrackedDialog("baseActions")
    val then = { next: BaseSheet? -> tracked.done { onSheet(next) }() }
    ModalBottomSheet(onDismissRequest = { onSheet(null) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseActionsSheet") {
            SheetTitle(Items.noteTitle(reply.base.title))
            SheetAction("Base Settings…", "baseActionSettings", "base.actions.settings", { then(BaseSheet.Settings) })
            SheetAction("Rename Base", "baseActionRename", "base.actions.rename", { then(BaseSheet.RenameBase) })
            SheetAction(
                if (pinned) "Unpin from Quick Access" else "Pin to Quick Access",
                "baseActionPin",
                if (pinned) "note.menu.quick-access.unpin" else "note.menu.quick-access.pin",
                {
                    then(null)
                    say(Said(toggleQuickAccess(graph, state.baseId), SnackbarTone.Done))
                },
            )
            // While the Homepage plugin is on in the Primary Notebook (PEN-389).
            if (app.penmoss.ui.plugins.rememberFeatureOn(graph, app.penmoss.engine.settings.PluginFeatures.HOMEPAGE)) {
                SheetAction("Set as Homepage", "baseActionSetHomepage", "note.menu.set-homepage", {
                    then(null)
                    say(Said(app.penmoss.git.setAsHomepage(context, graph.localId, state.baseId), SnackbarTone.Done))
                })
            }
            SheetAction("Copy Agent Reference", "baseActionCopyReference", "note.menu.copy-agent-reference", {
                then(null)
                onCopyAgentReference()
            })
            if (relayUrl != null) {
                SheetAction("Open in Browser", "baseActionOpenInBrowser", "note.menu.open-in-browser", {
                    then(null)
                    app.penmoss.editor.EditorWebView.openExternally(
                        context,
                        android.net.Uri.parse(app.penmoss.engine.notes.DeepLinks.relayNoteUrl(relayUrl, state.baseId)),
                        forceBrowser = true,
                    )
                })
            }
            SheetAction("Move to Folder…", "baseActionMove", "note.menu.move", { then(BaseSheet.MoveBase) })
            SheetAction("View Metadata", "baseActionInfo", "note.menu.metadata", { then(BaseSheet.Info) })
            SheetAction("Comments", "baseActionComments", "note.menu.comments", { then(BaseSheet.Comments) })
            SheetAction("History", "baseActionHistory", "note.menu.history", { then(BaseSheet.History) })
            SheetAction("Move to Trash", "baseActionTrash", "note.menu.trash", {
                then(null)
                onTrash()
            })
        }
    }
}

/** Base Settings…: New Notes Go In, Automatic or a folder (B10), and the filter for every view (PEN-311 item 16). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SettingsSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseSettings")
    val set = reply.definition.newNotesIn?.takeIf { it == "/" || reply.folders.any { folder -> folder.id == it } }
    val pick = { folderId: String? -> state.change(BaseChanges.setNewNotesIn(folderId)) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("${Items.noteTitle(reply.base.title)} Settings", tracked.done(onDismiss))
        SheetBody("baseSettingsSheet") {
            SheetLabel("New Notes Go In")
            val automatic = if (set == null) reply.newNote.name else null
            SheetAction("Automatic" + (automatic?.let { " (${if (it == "the top level") "Top Level" else it})" } ?: ""), "baseNewInAutomatic", "base.settings.automatic", { pick(null) }, checked = set == null)
            SheetAction("Top Level", "baseNewInTop", "base.settings.new-in", { pick("/") }, checked = set == "/")
            for (folder in reply.folders) {
                SheetAction(folder.path, "baseNewIn-${folder.path}", "base.settings.new-in", { pick(folder.id) }, checked = set == folder.id)
            }
            SheetHelp("New Note and a Board lane’s New Note put notes here. Automatic is the folder the filter names, or else the base’s own folder.")
            SheetLabel("Filter Every View")
            FilterEditor(state, reply, view, "all")
        }
    }
}

/** A rename: Rename Base, Rename View, a property's display name. */
@Composable
internal fun RenameDialog(title: String, current: String, onDismiss: () -> Unit, problem: (String) -> String? = { if (it.isBlank()) "Give it a name." else null }, onSave: (String) -> Unit) {
    val tracked = rememberTrackedDialog("baseRename")
    var text by remember { mutableStateOf(current) }
    val wrong = problem(text)
    val save = { if (wrong == null) tracked.done { onDismiss(); onSave(text.trim()) }() }
    PenmossDialog(
        title = title,
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        confirm = { DialogButton("Save", event = "base.rename.save", onClick = save, enabled = wrong == null, modifier = Modifier.testTag("baseRenameSave")) },
        dismiss = { DialogButton("Cancel", event = "base.rename.cancel", onClick = onDismiss) },
    ) {
        Column {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it.replace("\n", " ") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                modifier = Modifier.fillMaxWidth().testTag("baseRenameField").typedLength("baseRename", "name", text),
            )
            if (wrong != null && text != current) Text(wrong, Modifier.padding(top = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.error)
        }
    }
}

/** The base's history, as a note's: its versions, restored or reverted. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun HistorySheet(graph: NotebookGraph, baseId: String, onDismiss: () -> Unit) {
    // untracked: HistoryRoute records the history dialog itself
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().height(600.dp)) {
            HistoryRoute(graph, baseId, flushEditor = {}, exchangeNow = { graph.sync.syncNote(baseId) }, onBack = onDismiss, embedded = true)
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Options (PEN-278): the view's tools and its own actions

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun OptionsSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onSheet: (BaseSheet?) -> Unit) {
    // Recorded under its name before PEN-278, More, so the catalogue needs no new dialog.
    val tracked = rememberTrackedDialog("baseMore")
    val then = { next: BaseSheet? -> tracked.done { onSheet(next) }() }
    ModalBottomSheet(onDismissRequest = { onSheet(null) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseOptionsSheet") {
            SheetTitle(view.name)
            SheetAction("Filter…", "baseOptionsFilter", "base.options.filter", { then(BaseSheet.Filter) })
            SheetAction("Sort…", "baseOptionsSort", "base.options.sort", { then(BaseSheet.Sort) })
            SheetAction("Group…", "baseOptionsGroup", "base.options.group", { then(BaseSheet.Group) })
            HorizontalDivider()
            SheetAction("Properties…", "baseOptionsProperties", "base.options.properties", { then(BaseSheet.Properties) })
            SheetAction("Results…", "baseOptionsResults", "base.options.results", { then(BaseSheet.Results) })
            SheetAction("View Settings…", "baseOptionsViewSettings", "base.view.settings", { then(BaseSheet.ViewSettings) })
            HorizontalDivider()
            SheetAction("Rename View", "baseOptionsRename", "base.view.rename", { then(BaseSheet.RenameView) })
            SheetAction("Duplicate View", "baseOptionsDuplicate", "base.view.duplicate", {
                then(null)
                state.change(BaseChanges.duplicateView(view.id), show = true)
            })
            // The views' order (PEN-311 item 12): one place along, as the Mac's tab menu has it.
            val views = reply.definition.views
            val at = views.indexOfFirst { it.id == view.id }
            if (at > 0) {
                SheetAction("Move Left", "baseOptionsMoveLeft", "base.view.move-left", {
                    then(null)
                    state.change(BaseChanges.moveView(view.id, views[at - 1].id))
                })
            }
            if (at in 0 until views.size - 1) {
                SheetAction("Move Right", "baseOptionsMoveRight", "base.view.move-right", {
                    then(null)
                    state.change(BaseChanges.moveView(view.id, views.getOrNull(at + 2)?.id))
                })
            }
            if (reply.definition.views.size > 1) {
                SheetAction("Delete View…", "baseOptionsDelete", "base.view.delete", { then(BaseSheet.DeleteView) })
            }
        }
    }
}

/** New View: a name, unique in the base, and a layout (B4). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NewViewSheet(state: BaseScreenState, reply: BaseScreenReply, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseNewView")
    var name by remember { mutableStateOf("") }
    var layout by remember { mutableStateOf("table") }
    val problem = viewNameProblem(reply, name)
    val add = {
        if (problem == null) {
            tracked.done(onDismiss)()
            state.change(BaseChanges.addView(name.trim(), layout), show = true)
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseNewViewSheet") {
            SheetTitle("New View")
            SheetLabel("Name")
            OutlinedTextField(
                value = name,
                onValueChange = { name = it.replace("\n", " ") },
                singleLine = true,
                placeholder = { Text("Such as Finished This Year") },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { trackedClick("base.view.new-confirm", add)() }),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).testTag("baseNewViewName").semantics { contentDescription = "View Name" }
                    .typedLength("baseNewView", "name", name),
            )
            SheetLabel("Layout")
            // Penmoss's layouts, then each a plugin that's on adds (PEN-376): Map, ….
            val plugged = state.layouts.values.filter { it.on }.map { it.layout.type to it.layout.name }
            Segments(LAYOUTS + plugged, layout, "base.view.new-layout", "baseNewViewLayout") { layout = it }
            if (problem != null && name.isNotEmpty()) SheetHelp(problem)
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = trackedClick("base.view.new-cancel", onDismiss)) { Text("Cancel") }
                TextButton(onClick = trackedClick("base.view.new-confirm", add), enabled = problem == null, modifier = Modifier.testTag("baseNewViewAdd")) { Text("Add View") }
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Sort, Group, Results, a summary

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SortSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseSort")
    val sorts = view.sort
    val save = { next: List<BaseSortSpec> -> state.change(BaseChanges.setView(view.id, "sort", if (next.isEmpty()) JsonNull else BaseChanges.sorts(next))) }
    val sortable = reply.properties.filter { it.id != "file.backlinks" }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Sort", tracked.done(onDismiss))
        SheetBody("baseSortSheet") {
            if (sorts.isEmpty()) SheetHelp("No sort: notes show by name.")
            sorts.forEachIndexed { index, sort ->
                val property = reply.property(sort.property)
                SheetLabel(if (index == 0) "Sort By" else "Then By")
                PropertyMenu(sortable, sort.property, "base.sort.property", "baseSortProperty-$index") { id ->
                    save(sorts.mapIndexed { i, each -> if (i == index) each.copy(property = id) else each })
                }
                val words = property?.directions ?: listOf("A to Z", "Z to A")
                Segments(listOf("ASC" to words[0], "DESC" to words[1]), sort.direction, "base.sort.direction", "baseSortDirection-$index") { dir ->
                    save(sorts.mapIndexed { i, each -> if (i == index) each.copy(direction = dir) else each })
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                    if (index > 0) {
                        TextButton(onClick = trackedClick("base.sort.move") { save(sorts.toMutableList().apply { add(index - 1, removeAt(index)) }) }) { Text("Move Up") }
                    }
                    TextButton(onClick = trackedClick("base.sort.remove") { save(sorts.filterIndexed { i, _ -> i != index }) }, modifier = Modifier.testTag("baseSortRemove-$index")) { Text("Remove") }
                }
            }
            TextButton(
                onClick = trackedClick("base.sort.add") {
                    val next = sortable.firstOrNull { p -> sorts.none { it.property == p.id } } ?: return@trackedClick
                    save(sorts + BaseSortSpec(next.id, "ASC"))
                },
                modifier = Modifier.padding(horizontal = 12.dp).testTag("baseSortAdd"),
            ) { Text("Add Sort") }
            SheetHelp("Only ${view.name} sorts this way; each view keeps its own.")
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GroupSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseGroup")
    val by = view.groupBy
    val save = { property: String?, direction: String ->
        state.change(
            BaseChanges.setView(
                view.id,
                "groupBy",
                property?.let { buildJsonObject { put("property", it); put("direction", direction) } } ?: JsonNull,
            ),
        )
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Group", tracked.done(onDismiss))
        SheetBody("baseGroupSheet") {
            SheetAction("None", "baseGroup-none", "base.group.property", { save(null, "ASC") }, checked = by == null)
            for (property in reply.properties) {
                SheetAction(property.label, "baseGroup-${property.id}", "base.group.property", { save(property.id, by?.direction ?: "ASC") }, checked = by?.property == property.id)
            }
            if (by != null) {
                val words = reply.property(by.property)?.directions ?: listOf("A to Z", "Z to A")
                SheetLabel("Direction")
                Segments(listOf("ASC" to words[0], "DESC" to words[1]), by.direction, "base.group.direction", "baseGroupDirection") { save(by.property, it) }
            }
            SheetHelp("A Select follows its options’ order.")
        }
    }
}

/** Results: how many notes the view shows, and its rows copied or shared. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ResultsSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit, say: (Said) -> Unit) {
    val tracked = rememberTrackedDialog("baseResults")
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboard.current
    val context = LocalContext.current
    val limits = listOf(null, 10, 25, 50, 100).let { if (view.limit != null && view.limit !in it) it + view.limit else it }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Results", tracked.done(onDismiss))
        SheetBody("baseResultsSheet") {
            SheetLabel("Show at Most")
            for (limit in limits) {
                SheetAction(
                    if (limit == null) "All Notes" else "$limit Notes",
                    "baseLimit-${limit ?: "all"}",
                    "base.results.limit",
                    { state.change(BaseChanges.setView(view.id, "limit", limit?.let(::JsonPrimitive) ?: JsonNull)) },
                    checked = view.limit == limit,
                )
            }
            HorizontalDivider()
            SheetAction("Copy as Table", "baseCopyTable", "base.results.copy", {
                scope.launch {
                    val text = state.export("markdown")
                    if (text == null) {
                        say(Said("Couldn’t copy the table", SnackbarTone.Error))
                    } else {
                        clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("${view.name}.md", text)))
                        say(Said("Copied as a table", SnackbarTone.Done))
                    }
                }
            })
            SheetAction("Share CSV…", "baseShareCsv", "base.results.export", {
                scope.launch {
                    val text = state.export("csv") ?: return@launch say(Said("Couldn’t make the CSV", SnackbarTone.Error))
                    val share = Intent(Intent.ACTION_SEND).apply {
                        type = "text/csv"
                        putExtra(Intent.EXTRA_SUBJECT, "${Items.noteTitle(reply.base.title)}.csv")
                        putExtra(Intent.EXTRA_TEXT, text)
                    }
                    context.startActivity(Intent.createChooser(share, "Share CSV"))
                }
            })
        }
    }
}

/** A column's summary: None, a built-in one, or one of the base's own. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SummarySheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, property: String, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseSummary")
    val label = reply.columns.firstOrNull { it.id == property }?.label ?: property
    val current = view.summaries[property]
    val pick = { name: String? ->
        val next = view.summaries.toMutableMap().apply { if (name == null) remove(property) else put(property, name) }
        tracked.done(onDismiss)()
        state.change(BaseChanges.setView(view.id, "summaries", if (next.isEmpty()) JsonNull else JsonObject(next.mapValues { JsonPrimitive(it.value) })))
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseSummarySheet") {
            SheetTitle("Summary of $label")
            SheetAction("None", "baseSummary-none", "base.summary.pick", { pick(null) }, checked = current == null)
            for (name in reply.summaryNames) {
                SheetAction(name, "baseSummary-$name", "base.summary.pick", { pick(name) }, checked = current == name)
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// A Board card's Move To, and a cell

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CardSheet(
    state: BaseScreenState,
    reply: BaseScreenReply,
    noteId: String,
    selected: Boolean,
    onToggleSelect: () -> Unit,
    onOpenNote: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("baseCard")
    val lanes = reply.lanes.orEmpty()
    val here = lanes.indexOfFirst { noteId in it.rows }
    val row = reply.rows.firstOrNull { it.id == noteId } ?: return onDismiss()
    val options = reply.shownView?.groupBy?.property?.let { choiceOptions(reply, it) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseCardSheet") {
            SheetTitle(rowTitle(reply, row))
            if (reply.laneKind != "fixed") {
                SheetLabel("Move To")
                lanes.forEachIndexed { index, lane ->
                    if (index == here) return@forEachIndexed
                    val name = laneName(reply, lane)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 24.dp, vertical = 12.dp)
                            .semantics { contentDescription = name },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(
                            onClick = trackedClick("base.board.move-to") {
                                tracked.done(onDismiss)()
                                state.moveCard(noteId, lane.key)
                            },
                            modifier = Modifier.testTag("baseMoveTo-${lane.label}"),
                        ) {
                            if (lane.key !is JsonNull && options != null) OptionChip(lane.label, options) else Text(name)
                        }
                    }
                }
                HorizontalDivider()
            }
            SheetAction(if (selected) "Deselect" else "Select", "baseCardSelect", "base.card.select", {
                tracked.done(onDismiss)()
                onToggleSelect()
            })
            SheetAction("Open Note", "baseCardOpen", "base.board.open", {
                tracked.done(onDismiss)()
                onOpenNote(noteId)
            })
        }
    }
}

/** Move all selected Board cards to a chosen lane (PEN-352). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BulkMoveLaneSheet(
    state: BaseScreenState,
    reply: BaseScreenReply,
    selectedIds: List<String>,
    onClearSelection: () -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("baseBulkMoveLane")
    val lanes = reply.lanes.orEmpty()
    val options = reply.shownView?.groupBy?.property?.let { choiceOptions(reply, it) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseBulkMoveLaneSheet") {
            SheetTitle("Move ${counted(selectedIds.size, "Note")} to Lane")
            for (lane in lanes) {
                val name = laneName(reply, lane)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 24.dp, vertical = 12.dp)
                        .semantics { contentDescription = name },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(
                        onClick = trackedClick("base.bulk.move-lane-pick") {
                            tracked.done(onDismiss)()
                            onClearSelection()
                            state.moveCards(selectedIds, lane.key, done = "Moved ${noteCount(selectedIds.size)} to $name.")
                        },
                        modifier = Modifier.testTag("baseBulkMoveTo-${lane.label}"),
                    ) {
                        if (lane.key !is JsonNull && options != null) OptionChip(lane.label, options) else Text(name)
                    }
                }
            }
        }
    }
}

/** Set, clear, add or remove a property across all selected rows (PEN-352). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BulkPropertySheet(
    state: BaseScreenState,
    reply: BaseScreenReply,
    selectedIds: List<String>,
    onDismiss: () -> Unit,
) {
    val editable = remember(reply.properties, reply.schema) {
        reply.properties.filter { noteProperty(it.id) != null }
    }
    var chosenId by remember(editable) { mutableStateOf(editable.firstOrNull()?.id.orEmpty()) }
    var op by remember { mutableStateOf("set") }
    var text by remember { mutableStateOf("") }
    var checked by remember { mutableStateOf(true) }
    var chosenOptions by remember { mutableStateOf<List<String>>(emptyList()) }

    val propName = noteProperty(chosenId) ?: chosenId
    val entry = reply.schema[propName]
    val type = entry?.type ?: reply.property(chosenId)?.type ?: "text"
    val options = if (type == "select" || type == "multiselect") entry?.options.orEmpty() else emptyList()
    val listLike = type == "multiselect" || type == "list"
    val ops = if (listLike) {
        listOf("set" to "Replace", "add" to "Add", "remove" to "Remove", "clear" to "Clear")
    } else {
        listOf("set" to "Set Value", "clear" to "Clear")
    }
    val effectiveOp = if (!listLike && (op == "add" || op == "remove")) "set" else op
    val rowsById = remember(reply.rows) { reply.rows.associateBy { it.id } }

    val canApply = when {
        propName.isBlank() || selectedIds.isEmpty() -> false
        effectiveOp == "clear" -> true
        type == "checkbox" -> true
        type == "select" -> chosenOptions.isNotEmpty() || text.isNotBlank()
        type == "multiselect" -> chosenOptions.isNotEmpty() || text.isNotBlank()
        else -> cellValue(type, text) != null
    }

    val apply = {
        val values = LinkedHashMap<String, JsonElement>()
        val prior = LinkedHashMap<String, JsonElement>()
        for (noteId in selectedIds) {
            val row = rowsById[noteId]
            val current = row?.values?.get(chosenId) ?: row?.values?.get("note.$propName") ?: row?.values?.get(propName)
            prior[noteId] = current ?: JsonNull
            val next: JsonElement = when {
                effectiveOp == "clear" -> JsonNull
                type == "checkbox" -> JsonPrimitive(checked)
                type == "select" -> JsonPrimitive(chosenOptions.firstOrNull() ?: text.trim())
                listLike -> {
                    val existing = valueTexts(current)
                    val incoming = if (type == "multiselect") {
                        (chosenOptions + text.split(",").map { it.trim() }.filter { it.isNotEmpty() }).distinct()
                    } else {
                        text.split(",").map { it.trim() }.filter { it.isNotEmpty() }
                    }
                    val merged = when (effectiveOp) {
                        "add" -> (existing + incoming).distinct()
                        "remove" -> existing.filterNot { it in incoming }
                        else -> incoming
                    }
                    if (merged.isEmpty()) JsonNull else JsonArray(merged.map(::JsonPrimitive))
                }
                else -> cellValue(type, text) ?: JsonNull
            }
            values[noteId] = next
        }
        val label = if (effectiveOp == "clear") {
            "Cleared $propName on ${noteCount(selectedIds.size)}."
        } else {
            "Updated $propName on ${noteCount(selectedIds.size)}."
        }
        onDismiss()
        state.setCells(selectedIds, propName, values, done = label, prior = prior)
    }

    val tracked = rememberTrackedDialog("baseBulkProperty")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseBulkPropertySheet") {
            SheetTitle("Set Property on ${counted(selectedIds.size, "Note")}")
            if (editable.isEmpty()) {
                SheetHelp("No note properties are in this view yet.")
            } else {
                SheetLabel("Property")
                PropertyMenu(editable, chosenId, "base.bulk.property-pick", "baseBulkPropertyName") { id ->
                    chosenId = id
                    chosenOptions = emptyList()
                    text = ""
                }
                SheetLabel("Action")
                Segments(ops, effectiveOp, "base.bulk.property-op", "baseBulkPropertyOp") { op = it }
                if (effectiveOp != "clear") {
                    SheetLabel("Value")
                    when {
                        type == "checkbox" -> {
                            SheetAction(
                                if (checked) "Checked" else "Unchecked",
                                "baseBulkPropertyCheck",
                                "base.bulk.property-value",
                                { checked = !checked },
                                checked = checked,
                            )
                        }
                        options.isNotEmpty() -> {
                            for (option in options) {
                                val picked = option.value in chosenOptions
                                SheetAction(
                                    option.value,
                                    "baseBulkOption-${option.value}",
                                    "base.bulk.property-choice",
                                    {
                                        chosenOptions = if (type == "select") {
                                            listOf(option.value)
                                        } else if (picked) {
                                            chosenOptions - option.value
                                        } else {
                                            chosenOptions + option.value
                                        }
                                    },
                                    checked = picked,
                                )
                            }
                        }
                        else -> {
                            OutlinedTextField(
                                value = text,
                                onValueChange = { text = it },
                                singleLine = type != "text",
                                placeholder = { Text(cellHint(type).ifEmpty { "Value" }) },
                                keyboardOptions = KeyboardOptions(
                                    keyboardType = if (type == "number") KeyboardType.Decimal else KeyboardType.Text,
                                    imeAction = ImeAction.Done,
                                ),
                                keyboardActions = KeyboardActions(onDone = { if (canApply) apply() }),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 24.dp)
                                    .testTag("baseBulkPropertyValue")
                                    .typedLength("baseBulkProperty", "other", text),
                            )
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = trackedClick("base.bulk.property-cancel", onDismiss)) { Text("Cancel") }
                TextButton(
                    onClick = tracked.done(trackedClick("base.bulk.property-apply", apply)),
                    enabled = canApply,
                    modifier = Modifier.testTag("baseBulkPropertyApply"),
                ) { Text("Apply") }
            }
        }
    }
}

/** A cell's value: a Select's picker, or a field for anything else, with Clear. */
@Composable
private fun CellSheet(graph: NotebookGraph, state: BaseScreenState, reply: BaseScreenReply, noteId: String, property: String, onDismiss: () -> Unit) {
    val name = noteProperty(property) ?: return onDismiss()
    val row = reply.rows.firstOrNull { it.id == noteId } ?: return onDismiss()
    val entry = reply.schema[name]
    val type = entry?.type ?: reply.property(property)?.type ?: "text"
    val label = reply.property(property)?.label ?: name
    val title = "$label of ${rowTitle(reply, row)}"
    val now = valueTexts(row.values[property])
    if (type == "select" || type == "multiselect") {
        val multiple = type == "multiselect"
        var editing by remember { mutableStateOf(false) }
        if (editing) {
            var uses by remember(name) { mutableStateOf<Map<String, Int>>(emptyMap()) }
            LaunchedEffect(name) { uses = runCatching { graph.api.propertySchema().firstOrNull { it.name == name }?.options.orEmpty().associate { it.value to it.notes } }.getOrDefault(emptyMap()) }
            EditOptionsSheet(
                name = name,
                notebook = graph.name,
                options = entry?.options.orEmpty(),
                uses = uses,
                onSave = { edit -> state.launch { runCatching { graph.api.setPropertySchema(name, type, edit.options, edit.renames) }; state.load() } },
                onDismiss = onDismiss,
            )
            return
        }
        val put = { values: List<String> ->
            state.setCell(noteId, name, if (values.isEmpty()) JsonNull else if (multiple) JsonArray(values.map(::JsonPrimitive)) else JsonPrimitive(values.first()))
        }
        OptionPickerSheet(
            name = title,
            multiple = multiple,
            options = entry?.options.orEmpty(),
            chosen = now,
            onPick = { value -> put(if (!multiple) listOf(value) else if (value in now) now - value else now + value) },
            onCreate = { value -> put(if (multiple) now + value else listOf(value)) },
            onClear = { put(emptyList()) },
            onEditOptions = { editing = true },
            onDismiss = onDismiss,
        )
        return
    }
    val tracked = rememberTrackedDialog("baseCell")
    var text by remember { mutableStateOf(now.joinToString(", ")) }
    val parsed = cellValue(type, text)
    val save = { if (parsed != null) tracked.done { onDismiss(); state.setCell(noteId, name, parsed) }() }
    PenmossDialog(
        title = title,
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        confirm = { DialogButton("Save", event = "base.cell.save", onClick = save, enabled = parsed != null, modifier = Modifier.testTag("baseCellSave")) },
        dismiss = {
            Row {
                DialogButton("Clear", event = "base.cell.clear", onClick = tracked.done { onDismiss(); state.setCell(noteId, name, JsonNull) }, modifier = Modifier.testTag("baseCellClear"))
                DialogButton("Cancel", event = "base.cell.cancel", onClick = onDismiss)
            }
        },
    ) {
        Column {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                singleLine = type != "text",
                placeholder = { Text(cellHint(type)) },
                keyboardOptions = KeyboardOptions(keyboardType = if (type == "number") KeyboardType.Decimal else KeyboardType.Text, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                modifier = Modifier.fillMaxWidth().testTag("baseCellField").typedLength("baseCell", "other", text),
            )
            if (parsed == null) Text(cellProblem(type), Modifier.padding(top = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.error)
        }
    }
}

/** A cell's text as the value its type stores, or null when it can't be one. */
internal fun cellValue(type: String, text: String): JsonElement? {
    val value = text.trim()
    return when (type) {
        "number" -> if (value.isEmpty()) JsonNull else value.replace(",", "").toDoubleOrNull()?.let { if (it % 1.0 == 0.0) JsonPrimitive(it.toLong()) else JsonPrimitive(it) }
        "date" -> if (value.isEmpty() || Regex("""\d{4}-\d{2}-\d{2}""").matches(value)) JsonPrimitive(value) else null
        "datetime" -> if (value.isEmpty() || Regex("""\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?""").matches(value)) JsonPrimitive(value) else null
        "list", "tags" -> JsonArray(value.split(",").map { it.trim() }.filter { it.isNotEmpty() }.map(::JsonPrimitive))
        else -> JsonPrimitive(text)
    }
}

private fun cellHint(type: String) = when (type) {
    "number" -> "Such as 4.5"
    "date" -> "Such as 2026-12-03"
    "datetime" -> "Such as 2026-12-03 09:30"
    "list", "tags" -> "Such as Fiction, Climate"
    else -> ""
}

private fun cellProblem(type: String) = when (type) {
    "number" -> "Write a number, such as 4.5."
    else -> "Write a date as YYYY-MM-DD."
}

/** A choice of property as a column of radio rows, the chosen one checked. */
@Composable
internal fun PropertyMenu(properties: List<app.penmoss.engine.api.BaseScreenProperty>, selected: String?, event: String, tag: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val label = selected?.let { id -> properties.firstOrNull { it.id == id || it.id == noteProperty(id) }?.label } ?: "Choose…"
    TextButton(onClick = trackedClick(event) { open = !open }, modifier = Modifier.padding(horizontal = 12.dp).testTag(tag)) {
        Text(label)
        Spacer(Modifier.size(4.dp))
        Icon(Icons.Default.ArrowDropDown, contentDescription = null)
    }
    androidx.compose.material3.DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
        for (property in properties) {
            androidx.compose.material3.DropdownMenuItem(
                text = { Text(property.label) },
                onClick = trackedClick(event) {
                    open = false
                    onPick(property.id)
                },
                modifier = Modifier.testTag("$tag-${property.id}"),
            )
        }
    }
}
