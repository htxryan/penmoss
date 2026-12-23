package app.penmoss.ui.bases

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.editor.EditorWebView
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.engine.notes.DeepLinks
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.git.setAsHomepage
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.note.toggleQuickAccess
import app.penmoss.ui.plugins.rememberFeatureOn

/** The base's ⋮ menu: Base Settings…, Rename Base, Quick Access, History, Trash. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseActionsSheet(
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
            if (rememberFeatureOn(graph, PluginFeatures.HOMEPAGE)) {
                SheetAction("Set as Homepage", "baseActionSetHomepage", "note.menu.set-homepage", {
                    then(null)
                    say(Said(setAsHomepage(context, graph.localId, state.baseId), SnackbarTone.Done))
                })
            }
            SheetAction("Copy Agent Reference", "baseActionCopyReference", "note.menu.copy-agent-reference", {
                then(null)
                onCopyAgentReference()
            })
            if (relayUrl != null) {
                SheetAction("Open in Browser", "baseActionOpenInBrowser", "note.menu.open-in-browser", {
                    then(null)
                    EditorWebView.openExternally(
                        context,
                        Uri.parse(DeepLinks.relayNoteUrl(relayUrl, state.baseId)),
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
internal fun BaseSettingsSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseSettings")
    val set = reply.definition.newNotesIn?.takeIf { it == "/" || reply.folders.any { folder -> folder.id == it } }
    val pick = { folderId: String? -> state.change(BaseChanges.setNewNotesIn(folderId)) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("${Items.noteTitle(reply.base.title)} Settings", tracked.done(onDismiss))
        SheetBody("baseSettingsSheet") {
            SheetLabel("New Notes Go In")
            val automatic = if (set == null) reply.newNote.name else null
            SheetAction(
                "Automatic" + (automatic?.let { " (${if (it == "the top level") "Top Level" else it})" } ?: ""),
                "baseNewInAutomatic",
                "base.settings.automatic",
                { pick(null) },
                checked = set == null,
            )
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

/** Options (PEN-278): the view's tools and its own actions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseOptionsSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onSheet: (BaseSheet?) -> Unit) {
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
internal fun BaseNewViewSheet(state: BaseScreenState, reply: BaseScreenReply, onDismiss: () -> Unit) {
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
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { trackedClick("base.view.new-confirm", add)() }),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).testTag("baseNewViewName")
                    .semantics { contentDescription = "View Name" }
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
