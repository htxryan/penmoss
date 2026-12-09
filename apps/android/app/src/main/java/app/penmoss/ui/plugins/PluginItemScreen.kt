package app.penmoss.ui.plugins

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import app.penmoss.ui.common.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.typedLength
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.ui.bases.HistorySheet
import app.penmoss.ui.bases.SheetBody
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.KindIcons
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.PluginKinds
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.folders.FolderPickerFor
import app.penmoss.ui.folders.moveNoteAndSay
import app.penmoss.ui.note.toggleQuickAccess
import kotlinx.coroutines.launch

private enum class ItemSheet { Actions, Rename, Move, History }

/**
 * A plug-in's item (PEN-296): its title in the bar with its actions (Rename, Quick Access, Copy
 * Agent Reference, Move to Folder…, History, Move to Trash), around its plug-in's view. While its
 * plug-in is off here, or isn't in the notebook, it says so and offers Turn On…, as the Mac does.
 * It opens from the note route, so links, Recent and the back stack treat it as a note.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PluginItemRoute(
    graph: NotebookGraph,
    id: String,
    kind: String,
    onBack: () -> Unit,
    onTrash: () -> Unit = {},
    onCopyAgentReference: () -> Unit = {},
    say: (Said) -> Unit = {},
) {
    val note by remember(id) { graph.store.editor.observeNote(id) }.collectAsStateWithLifecycle(initialValue = null)
    val looks by PluginKinds.looks.collectAsState()
    val look = PluginKinds.look(kind, looks)
    val plugins = rememberPlugins(graph)
    val plugin = plugins.summary?.plugins?.firstOrNull { it.id == look.pluginId }
    val title = Items.noteTitle(note?.title.orEmpty())
    val scope = rememberCoroutineScope()
    var sheet by remember { mutableStateOf<ItemSheet?>(null) }
    var asking by remember { mutableStateOf(false) }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("pluginItemTitle")) },
                navigationIcon = { BackButton(onBack) },
                actions = {
                    TipIconButton(
                        Icons.Default.MoreVert,
                        "${look.name} Actions",
                        onClick = trackedClick("plugin.item.actions.open") { sheet = ItemSheet.Actions },
                        modifier = Modifier.testTag("pluginItemActions"),
                    )
                },
            )
        },
        modifier = Modifier.testTag("pluginItemScreen"),
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            androidx.compose.material3.Icon(
                KindIcons.of(look.icon),
                contentDescription = null,
                Modifier.size(28.dp),
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            when {
                plugins.summary == null -> Unit
                plugin != null && plugin.status == "on" -> Text(
                    "${plugin.name} shows this ${look.name.lowercase()} here.",
                    Modifier.testTag("pluginItemViewer"),
                    textAlign = TextAlign.Center,
                )
                else -> {
                    Text(
                        "$title is ${aKind(look.name)}, from ${plugin?.name ?: look.pluginName}.",
                        Modifier.testTag("pluginItemOff"),
                        textAlign = TextAlign.Center,
                    )
                    if (plugin != null) {
                        Text(
                            if (plugin.status == "paused") "${plugin.name} now asks for more than it was allowed here."
                            else "${plugin.name} is turned off here.",
                            textAlign = TextAlign.Center,
                            style = MaterialTheme.roles.body,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Button(
                            onClick = trackedClick("plugin.item.turn-on") { asking = true },
                            modifier = Modifier.testTag("pluginItemTurnOn"),
                        ) { Text("Turn On ${plugin.name}…") }
                    } else {
                        Text(
                            "That plug-in isn’t in this notebook, so it can’t open here.",
                            textAlign = TextAlign.Center,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
    if (asking && plugin != null) {
        TurnOnDialog(
            plugin,
            onTurnOn = { scope.launch { plugins.model.turnOn(plugin) } },
            onDismiss = { asking = false },
        )
    }
    when (sheet) {
        ItemSheet.Actions -> ActionsSheet(graph, id, title, look.name, onSheet = { sheet = it }, onTrash, onCopyAgentReference, say)
        ItemSheet.Rename -> ItemRenameDialog("Rename ${look.name}", title, onDismiss = { sheet = null }) { name ->
            scope.launch {
                runCatching { graph.api.renameItem(id, name) }
                    .onSuccess { graph.sync.requestSync() }
                    .onFailure { say(Said("Couldn’t rename it: ${it.message?.trimEnd('.') ?: "the notebook didn’t answer"}.", SnackbarTone.Error)) }
            }
        }
        ItemSheet.Move -> FolderPickerFor(
            graph,
            title = "Move “$title” To…",
            current = note?.folderId,
            onPick = { folder ->
                sheet = null
                scope.launch { say(moveNoteAndSay(graph, id, folder)) }
            },
            onDismiss = { sheet = null },
        )
        ItemSheet.History -> HistorySheet(graph, id) { sheet = null }
        null -> Unit
    }
}

/** “a page”, “an outline”: a kind in a sentence. */
internal fun aKind(name: String): String {
    val lower = name.lowercase()
    return if (lower.firstOrNull() in setOf('a', 'e', 'i', 'o', 'u')) "an $lower" else "a $lower"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ActionsSheet(
    graph: NotebookGraph,
    id: String,
    title: String,
    kindName: String,
    onSheet: (ItemSheet?) -> Unit,
    onTrash: () -> Unit,
    onCopyAgentReference: () -> Unit,
    say: (Said) -> Unit,
) {
    val settings by graph.device.settings.collectAsStateWithLifecycle()
    val pinned = id in settings.settings.quickAccess
    val tracked = rememberTrackedDialog("pluginItemActions")
    val then = { next: ItemSheet? -> tracked.done { onSheet(next) }() }
    ModalBottomSheet(onDismissRequest = { onSheet(null) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("pluginItemActionsSheet") {
            SheetTitle(title)
            SheetAction("Rename $kindName", "pluginItemRename", "plugin.item.rename", { then(ItemSheet.Rename) })
            SheetAction(
                if (pinned) "Unpin from Quick Access" else "Pin to Quick Access",
                "pluginItemPin",
                if (pinned) "note.menu.quick-access.unpin" else "note.menu.quick-access.pin",
                {
                    then(null)
                    say(Said(toggleQuickAccess(graph, id), SnackbarTone.Done))
                },
            )
            SheetAction("Copy Agent Reference", "pluginItemCopyReference", "note.menu.copy-agent-reference", {
                then(null)
                onCopyAgentReference()
            })
            SheetAction("Move to Folder…", "pluginItemMove", "note.menu.move", { then(ItemSheet.Move) })
            SheetAction("History", "pluginItemHistory", "note.menu.history", { then(ItemSheet.History) })
            SheetAction("Move to Trash", "pluginItemTrash", "note.menu.trash", {
                then(null)
                onTrash()
            })
        }
    }
}

/** Rename <Kind>: the item's name, as the Mac's heading field takes it. */
@Composable
private fun ItemRenameDialog(title: String, current: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    val tracked = rememberTrackedDialog("pluginRename")
    var text by remember { mutableStateOf(current) }
    val ok = text.isNotBlank()
    val save = { if (ok) tracked.done { onDismiss(); onSave(text.trim()) }() }
    PenmossDialog(
        title = title,
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        confirm = { DialogButton("Save", event = "plugin.item.rename.save", onClick = save, enabled = ok, modifier = Modifier.testTag("pluginRenameSave")) },
        dismiss = { DialogButton("Cancel", event = "plugin.item.rename.cancel", onClick = onDismiss) },
    ) {
        OutlinedTextField(
            value = text,
            onValueChange = { text = it.replace("\n", " ") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { save() }),
            modifier = Modifier.fillMaxWidth().testTag("pluginRenameField").typedLength("pluginRename", "name", text),
        )
    }
}
