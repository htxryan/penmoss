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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.data.NoteEntity
import app.penmoss.editor.EditorUiState
import app.penmoss.editor.EditorWebView
import app.penmoss.editor.NoteEditorController
import app.penmoss.engine.bridge.PluginPanel
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.engine.notes.DeepLinks
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.git.setAsHomepage
import app.penmoss.ui.bases.HistorySheet
import app.penmoss.ui.bases.Segments
import app.penmoss.ui.bases.SheetBody
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.Button
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.KindIcons
import app.penmoss.ui.common.NameField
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
import app.penmoss.ui.note.NoteCommentsSheet
import app.penmoss.ui.note.NoteDetailsDialogs
import app.penmoss.ui.note.NoteDetailsModel
import app.penmoss.ui.note.NoteDetailsSheet
import app.penmoss.ui.note.toggleQuickAccess
import app.penmoss.ui.trash.InTrashNotice
import kotlinx.coroutines.launch

private enum class ItemSheet { Actions, Rename, Info, Move, History }

/** Where an item's screen is wide enough for a `wide` view (Side by Side), as the Mac's 900 px. */
private const val WIDE_DP = 900

/**
 * A plugin's item (PEN-296): its title in the bar with its actions (Rename, Comments, its
 * plugin's panels, Quick Access, Copy Agent Reference, Move to Folder…, History, Move to Trash),
 * around its plugin's viewer, which runs in a page of its own (T4, P6). While its plugin is off
 * here, or isn't in the notebook, it says so and offers Turn On…, as the Mac does. It opens from
 * the note route, so links, Recent and the back stack treat it as a note.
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
    onOpenNote: (String) -> Unit = {},
    say: (Said) -> Unit = {},
    sayUndoable: (Said, suspend () -> Said?) -> Unit = { said, _ -> say(said) },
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
    /** A page's Chat is open (PEN-333). */
    var chatting by remember { mutableStateOf(false) }
    val on = plugin != null && plugin.status == "on"
    // Its viewer's page and the controller that syncs it with Room, while its plugin is on here.
    val page = remember(id) { PluginItemPage(graph, id) }
    val controller = remember(id, on) {
        if (!on) {
            null
        } else {
            NoteEditorController(
                id,
                graph.store,
                graph.sync,
                graph.device.scope,
                page.channel::send,
                onOpenNote,
                pictures = graph.attachments,
                openEditors = graph.openEditors,
                onPageError = { graph.device.errors.report(it) },
                files = graph.attachments,
                onCommentSent = graph::syncNotebookNow,
            )
        }
    }
    val comments = controller?.comments?.state?.collectAsStateWithLifecycle()
    // What its page couldn't do (a comment, a tag or a property refused), as a note's snackbar says.
    LaunchedEffect(controller) { controller?.notices?.collect { say(Said(it, SnackbarTone.Error)) } }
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
        if (on && controller != null) {
            Column(Modifier.fillMaxSize().padding(padding)) {
                InTrashNotice(graph, id, look.name.lowercase(), say)
                // Its kind's views (PEN-297 T6): on a phone, Preview and Source; Side by Side where there's room.
                val wide = LocalConfiguration.current.screenWidthDp >= WIDE_DP
                val views = plugin.kinds.firstOrNull { it.kind == kind }?.views.orEmpty().filter { wide || !it.wide }
                if (views.size > 1) {
                    val chosen = views.firstOrNull { it.id == page.itemView }
                        ?: (if (wide) views.firstOrNull { it.wide } else null) ?: views.first()
                    LaunchedEffect(chosen.id, page.shown) {
                        if (page.shown == true) page.channel.send(PluginProtocol.encode(ToPlugin.View(id, chosen.id)))
                    }
                    Segments(
                        views.map { it.id to it.title },
                        chosen.id,
                        event = "plugin.item.view",
                        tag = "pluginItemViews",
                    ) { page.itemView = it }
                }
                if (page.shown == false) {
                    Text(
                        "${plugin.name} couldn’t open: ${page.why?.trimEnd('.') ?: "its page stopped"}.",
                        Modifier.fillMaxWidth().padding(24.dp).testTag("pluginItemProblem"),
                        textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                PluginItemView(graph, page, title, plugin, kind, controller, onOpenNote, say)
            }
            return@Scaffold
        }
        Column(Modifier.fillMaxSize().padding(padding)) {
            InTrashNotice(graph, id, look.name.lowercase(), say)
            Column(
                Modifier.weight(1f).fillMaxWidth().padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Icon(
                    KindIcons.of(look.icon),
                    contentDescription = null,
                    Modifier.size(28.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                when {
                    plugins.summary == null -> Unit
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
                                "That plugin isn’t in this notebook, so it can’t open here.",
                                textAlign = TextAlign.Center,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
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
        ItemSheet.Actions -> ActionsSheet(
            graph,
            id,
            title,
            look.name,
            onSheet = { sheet = it },
            onTrash,
            onCopyAgentReference,
            say,
            offersMetadata = controller != null,
            openComments = comments?.value?.open?.takeIf { comments.value.known },
            onComments = if (controller != null) ({ page.comments = true }) else null,
            panels = page.panels,
            panel = page.panel,
            onPanel = page::showPanel,
            // A page's Page Permissions… (PEN-297 T7), once Pages shows it.
            onPermissions = if (kind == PAGES_KIND && page.shown == true) page::askPermissions else null,
            // A page's Page Data… (PEN-342 T5), once Pages shows it.
            onPageData = if (kind == PAGES_KIND && page.shown == true) page::openPageData else null,
            // A page's Chat with a Claude Code session (PEN-333), the Mac's Chat tab.
            onChat = if (kind == PAGES_KIND && controller != null) ({ chatting = true }) else null,
        )
        ItemSheet.Rename -> ItemRenameDialog("Rename ${look.name}", title, onDismiss = { sheet = null }) { name ->
            scope.launch {
                page.rename(name)
                    .onFailure { say(Said("Couldn’t rename it: ${it.message?.trimEnd('.') ?: "the notebook didn’t answer"}.", SnackbarTone.Error)) }
            }
        }
        ItemSheet.Move -> FolderPickerFor(
            graph,
            title = "Move “$title” To…",
            current = note?.folderId,
            onPick = { folder ->
                sheet = null
                scope.launch { moveNoteAndSay(graph, id, folder).through(say, sayUndoable) }
            },
            onDismiss = { sheet = null },
        )
        ItemSheet.Info -> if (controller != null) ItemMetadata(graph, controller, note, say) { sheet = null }
        ItemSheet.History -> HistorySheet(graph, id) { sheet = null }
        null -> Unit
    }
    if ((chatting || page.chatDraft != null) && controller != null) {
        PageChatSheet(
            graph,
            id,
            controller.comments,
            initialDraft = page.chatDraft,
            onDismiss = {
                chatting = false
                page.chatDraft = null
            },
        )
    }
    if (page.comments && controller != null) {
        NoteCommentsSheet(
            graph,
            id,
            controller.comments,
            editable = true,
            onDismiss = { page.comments = false },
            noun = look.name.lowercase(),
            // Its lines or element shown on the page (PEN-297 T8): the sheet steps aside.
            onShowPart = { page.comments = false },
        )
    }
}

/** An item's Metadata, the note's own sheet: all the Mac's Metadata tab has for one, with nothing to count. */
@Composable
private fun ItemMetadata(graph: NotebookGraph, controller: NoteEditorController, item: NoteEntity?, say: (Said) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val details = remember(controller) { NoteDetailsModel(graph, controller.noteId, controller, context, scope, say) }
    val info by controller.info.collectAsStateWithLifecycle()
    val tags by controller.tags.collectAsStateWithLifecycle()
    val state by controller.state.collectAsStateWithLifecycle()
    val folders by remember { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(emptyList())
    val ready = state.phase == EditorUiState.Phase.READY
    val editable = ready && !state.readOnly
    NoteDetailsSheet(
        details,
        info = info,
        tags = tags,
        placed = item,
        crumbs = Items.folderPath(folders, item?.folderId),
        editable = editable,
        ready = ready,
        counts = null,
        onDismiss = onDismiss,
        counted = false,
    )
    NoteDetailsDialogs(details, tags, editable, item?.noteKey)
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
    /** View Metadata; none offered while its plugin is off, as its page reads and changes it. */
    offersMetadata: Boolean,
    /** The item's open threads, beside Comments; null until its page says. */
    openComments: Int?,
    /** Comments; none offered until its plugin shows it. */
    onComments: (() -> Unit)?,
    /** Its plugin's panels for its kind, each shown under the viewer or hidden again. */
    panels: List<PluginPanel>,
    panel: String?,
    onPanel: (String?) -> Unit,
    onPermissions: (() -> Unit)?,
    onPageData: (() -> Unit)? = null,
    onChat: (() -> Unit)? = null,
) {
    val settings by graph.device.settings.collectAsStateWithLifecycle()
    val notebookSettings by graph.settings.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val relayUrl = notebookSettings.settings.relayUrl
    val pinned = id in settings.settings.quickAccess
    val tracked = rememberTrackedDialog("pluginItemActions")
    val then = { next: ItemSheet? -> tracked.done { onSheet(next) }() }
    ModalBottomSheet(onDismissRequest = { onSheet(null) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("pluginItemActionsSheet") {
            SheetTitle(title)
            SheetAction("Rename $kindName", "pluginItemRename", "plugin.item.rename", { then(ItemSheet.Rename) })
            if (offersMetadata) SheetAction("View Metadata", "pluginItemInfo", "note.menu.metadata", { then(ItemSheet.Info) })
            if (onComments != null) {
                SheetAction(
                    if (openComments != null && openComments > 0) "Comments ($openComments)" else "Comments",
                    "pluginItemComments",
                    "note.menu.comments",
                    {
                        then(null)
                        onComments()
                    },
                )
            }
            if (onChat != null) {
                SheetAction("Chat", "pluginItemChat", "page.chat.open", {
                    then(null)
                    onChat()
                })
            }
            PanelActions(panels, panel) {
                then(null)
                onPanel(it)
            }
            SheetAction("Version History", "pluginItemHistory", "note.menu.history", { then(ItemSheet.History) })
            SheetAction("Copy Agent Reference", "pluginItemCopyReference", "note.menu.copy-agent-reference", {
                then(null)
                onCopyAgentReference()
            })
            PageActions(onPermissions, onPageData) { then(null) }
            SheetAction(
                if (pinned) "Unpin from Quick Access" else "Pin to Quick Access",
                "pluginItemPin",
                if (pinned) "note.menu.quick-access.unpin" else "note.menu.quick-access.pin",
                {
                    then(null)
                    say(toggleQuickAccess(graph, id))
                },
            )
            // While the Homepage plugin is on in the Primary Notebook (PEN-389).
            if (rememberFeatureOn(graph, PluginFeatures.HOMEPAGE)) {
                SheetAction("Set as Homepage", "pluginItemSetHomepage", "note.menu.set-homepage", {
                    then(null)
                    say(Said(setAsHomepage(context, graph.localId, id), SnackbarTone.Done))
                })
            }
            if (relayUrl != null) {
                SheetAction("Open in Browser", "pluginItemOpenInBrowser", "note.menu.open-in-browser", {
                    then(null)
                    EditorWebView.openExternally(
                        context,
                        android.net.Uri.parse(DeepLinks.relayNoteUrl(relayUrl, id)),
                        forceBrowser = true,
                    )
                })
            }
            SheetAction("Move to Folder…", "pluginItemMove", "note.menu.move", { then(ItemSheet.Move) })
            SheetAction("Move to Trash", "pluginItemTrash", "note.menu.trash", {
                then(null)
                onTrash()
            }, danger = true)
        }
    }
}

/** Its plugin's panels, the one shown ticked: picked again, it is hidden. */
@Composable
private fun PanelActions(panels: List<PluginPanel>, panel: String?, onPick: (String?) -> Unit) {
    for (each in panels) {
        val showing = panel == each.id
        SheetAction(
            each.title,
            "pluginItemPanel-${each.id}",
            "plugin.panel.toggle",
            { onPick(if (showing) null else each.id) },
            checked = showing,
        )
    }
}

/** A page's own: Page Permissions… and Page Data…, once Pages shows it. */
@Composable
private fun PageActions(onPermissions: (() -> Unit)?, onPageData: (() -> Unit)?, close: () -> Unit) {
    if (onPermissions != null) {
        SheetAction("Page Permissions…", "pluginItemPagePermissions", "page.permissions.open", {
            close()
            onPermissions()
        })
    }
    if (onPageData != null) {
        SheetAction("Page Data…", "pluginItemPageData", "page.data.open", {
            close()
            onPageData()
        })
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
        NameField(
            value = text,
            onValueChange = { text = it.replace("\n", " ") },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { save() }),
            modifier = Modifier.fillMaxWidth().testTag("pluginRenameField").typedLength("pluginRename", "name", text),
        )
    }
}
