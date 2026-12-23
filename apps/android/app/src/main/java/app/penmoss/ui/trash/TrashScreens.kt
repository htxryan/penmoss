package app.penmoss.ui.trash

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.BaseIcon
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.FolderIcon
import app.penmoss.ui.common.ItemIconSheetActions
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.KindIcon
import app.penmoss.ui.common.PenmossSnackbar
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SectionTitle
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetIconAction
import app.penmoss.ui.common.SheetSubmenu
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.say
import app.penmoss.ui.folders.TransferWords
import app.penmoss.ui.settings.SettingsIcons

/** One note in Trash as the screen shows it (NT13). */
data class TrashEntryUi(
    val id: String,
    val title: String,
    /** When it was deleted, and that it is kept until deleted for good; or that its move is not sent yet. */
    val detail: String,
    val deletedAt: Long,
    /** Moved to Trash on this phone and not sent yet: Restore cancels it; it cannot be deleted for good yet. */
    val waiting: Boolean,
    /** [detail] as TalkBack says it: "(agent)" where the row shows ✦ (#137, A701). */
    val spoken: String = detail,
    /** A base (PEN-27): its icon beside the name. */
    val base: Boolean = false,
    /** A plugin's item (PEN-296): its kind, whose icon is beside the name. */
    val kind: String? = null,
)

/** One deleted folder in Trash as the screen shows it (T40 P9, NT25); [spoken] as [TrashEntryUi.spoken]. */
data class TrashFolderUi(val id: String, val name: String, val detail: String, val spoken: String = detail)

/** Trash's folders: the engine's list, a Restore under way, and what the last one said. */
data class TrashFoldersUi(
    val folders: List<TrashFolderUi> = emptyList(),
    val busy: Boolean = false,
    val message: Said? = null,
)

data class TrashUi(
    val entries: List<TrashEntryUi> = emptyList(),
    val loading: Boolean = false,
    /** Offline, or the engine's list could not be read: the phone's rows alone. */
    val problem: String? = null,
    val message: Said? = null,
    /** The note a restore just brought back, for the message's Open. */
    val restored: String? = null,
    /** A delete for good under way. */
    val busy: Boolean = false,
)

/**
 * Trash (T40 P3a, NT13–NT15): notes deleted on any device, newest first, kept until deleted for
 * good (A828), each with **Restore**, and **Delete for good** (a confirm, then the
 * phone's own check). Deleted folders come first, as on the web (T40 P9, NT25, A560), each with
 * **Restore**, which brings back its subfolders and notes.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrashScreen(
    ui: TrashUi,
    onRestore: (TrashEntryUi) -> Unit,
    onDeleteForGood: (TrashEntryUi) -> Unit,
    onOpen: (String) -> Unit,
    onMessageShown: () -> Unit,
    onRefresh: () -> Unit,
    onBack: () -> Unit,
    folders: TrashFoldersUi = TrashFoldersUi(),
    onRestoreFolder: (TrashFolderUi) -> Unit = {},
    onFolderMessageShown: () -> Unit = {},
) {
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(folders.message) {
        val message = folders.message ?: return@LaunchedEffect
        snackbar.say(message.text, message.tone, duration = SnackbarDuration.Long)
        onFolderMessageShown()
    }
    var confirming by remember { mutableStateOf<TrashEntryUi?>(null) }
    LaunchedEffect(ui.message) {
        val message = ui.message ?: return@LaunchedEffect
        val restored = ui.restored
        // Cleared once it has been shown, not before: clearing it changes this effect's key,
        // which would cancel the message as it appears. A newer message replaces it.
        val shown = snackbar.say(message.text, message.tone, actionLabel = if (restored != null) "Open" else null, duration = SnackbarDuration.Long)
        onMessageShown()
        if (shown == SnackbarResult.ActionPerformed && restored != null) onOpen(restored)
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Trash") },
                navigationIcon = { BackButton(onBack) },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) { PenmossSnackbar(it) } },
    ) { padding ->
        PullToRefreshBox(isRefreshing = ui.loading, onRefresh = trackedClick("trash.pull-to-refresh", onRefresh), modifier = Modifier.fillMaxSize().padding(padding)) {
            LazyColumn(Modifier.fillMaxSize().testTag("trashList"), contentPadding = PaddingValues(bottom = 24.dp)) {
                item {
                    Text(
                        "Deleted notes stay here until you delete them for good; deleted folders, for 30 days on this device.",
                        Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                        style = MaterialTheme.roles.help,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                ui.problem?.let { problem ->
                    item {
                        Text(
                            problem,
                            Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("trashProblem"),
                            style = MaterialTheme.roles.body,
                        )
                    }
                }
                if (ui.entries.isEmpty() && folders.folders.isEmpty() && !ui.loading) {
                    item { EmptyMessage("Trash is empty. Nothing has been deleted lately.", Modifier.testTag("trashEmpty")) }
                }
                if (folders.folders.isNotEmpty()) {
                    item { SectionTitle("Folders") }
                    items(folders.folders, key = { "folder-${it.id}" }) { folder ->
                        TrashFolderRow(folder, enabled = !folders.busy, onRestore = { onRestoreFolder(folder) })
                        HorizontalDivider()
                    }
                    if (ui.entries.isNotEmpty()) item { SectionTitle("Notes") }
                }
                items(ui.entries, key = { it.id }) { entry ->
                    TrashRowView(entry, enabled = !ui.busy, onRestore = { onRestore(entry) }, onDelete = { confirming = entry })
                    HorizontalDivider()
                }
            }
        }
    }
    confirming?.let { entry ->
        ConfirmDialog(
            title = "Delete “${entry.title}” for Good?",
            body = "It leaves this notebook on every device; the repository’s git history still keeps its content. " +
                "You’ll be asked for your fingerprint, face or screen lock.",
            confirmLabel = "Delete for Good",
            confirmEvent = "trash.delete-for-good.confirm",
            cancelEvent = "trash.delete-for-good.cancel",
            onConfirm = {
                confirming = null
                onDeleteForGood(entry)
            },
            onDismiss = { confirming = null },
            destructive = true,
            confirmTag = "confirmDeleteForGood",
        )
    }
}

@Composable
private fun TrashFolderRow(folder: TrashFolderUi, enabled: Boolean, onRestore: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 10.dp, bottom = 4.dp).testTag("trashFolder-${folder.id}")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(FolderIcon, contentDescription = null, Modifier.padding(end = 8.dp).size(20.dp), tint = MaterialTheme.colorScheme.primary)
            Text(folder.name, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(folder.detail, spokenAs(folder.detail, folder.spoken), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(
                onClick = trackedClick("trash.folder.restore", onRestore),
                enabled = enabled,
                // Said with the folder's name, as the web's button (several rows say Restore).
                modifier = Modifier.testTag("restoreFolder-${folder.id}").semantics { contentDescription = "Restore the folder ${folder.name}" },
            ) { Text("Restore") }
        }
    }
}

@Composable
private fun TrashRowView(entry: TrashEntryUi, enabled: Boolean, onRestore: () -> Unit, onDelete: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 10.dp, bottom = 4.dp).testTag("trash-${entry.id}")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (entry.base) Icon(BaseIcon, contentDescription = "Base", Modifier.padding(end = 8.dp).size(20.dp), tint = MaterialTheme.colorScheme.primary)
            entry.kind?.let { KindIcon(it, Modifier.padding(end = 8.dp).size(20.dp)) }
            Text(entry.title, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(entry.detail, spokenAs(entry.detail, entry.spoken), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = trackedClick("trash.restore", onRestore), enabled = enabled, modifier = Modifier.testTag("restore-${entry.id}")) { Text("Restore") }
            TextButton(
                onClick = trackedClick("trash.delete-for-good", onDelete),
                enabled = enabled && !entry.waiting,
                modifier = Modifier.testTag("deleteForGood-${entry.id}"),
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
            ) { Text("Delete for Good") }
        }
    }
}

/**
 * What a long press on a note in a list offers (T40 P3a, NT10, NT12): Move to folder… first, as
 * the long press did before, then Move to Notebook… and Copy to Notebook… (PEN-217), Rename,
 * Duplicate, then Move to Trash.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NoteActionsSheet(
    title: String,
    onRename: () -> Unit,
    onMove: () -> Unit,
    onTrash: () -> Unit,
    onDismiss: () -> Unit,
    /** Copy Agent Reference (T52 item 4), after Rename; none offered when null. */
    onCopyAgentReference: (() -> Unit)? = null,
    /** A new note or folder beside the note, in its folder (T53 item 12), first; none when null. */
    onNewNoteHere: (() -> Unit)? = null,
    onNewFolderHere: (() -> Unit)? = null,
    /** Duplicate (PEN-217), after Rename as on the Mac; none offered when null. */
    onDuplicate: (() -> Unit)? = null,
    /** Move to Notebook… and Copy to Notebook… (PEN-217): none offered with no other notebook. */
    onTransfer: ((move: Boolean) -> Unit)? = null,
    /** Whether it is in Quick Access, and pinning or unpinning it; none offered when null. */
    pinned: Boolean? = null,
    onPin: () -> Unit = {},
    /** Its id, for Set Icon… and Remove Icon while the Icons plugin is on (PEN-371). */
    noteId: String? = null,
    /** Add Tag… or Remove Tag… (PEN-311 item 1); none offered when null. */
    onTag: ((add: Boolean) -> Unit)? = null,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("noteMenu")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle(Items.noteTitle(title))
        Box(Modifier.fillMaxWidth().padding(bottom = 24.dp)) {
            // Scrolls: in large text it can be taller than a small phone's sheet.
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
                // New's Note and Folder, beside the note, as the Mac's (PEN-341), then the Mac's menu in its order.
                if (onNewNoteHere != null || onNewFolderHere != null) {
                    SheetSubmenu("New", "noteAction-new", event = "tree.note-menu.new") {
                        onNewNoteHere?.let { SheetIconAction(SettingsIcons.Note, "Note", "noteAction-newNote", event = "tree.note-menu.new-note", tracked.done(it)) }
                        onNewFolderHere?.let { SheetIconAction(SettingsIcons.FolderPlus, "Folder", "noteAction-newFolder", event = "tree.note-menu.new-folder", tracked.done(it)) }
                    }
                }
                onCopyAgentReference?.let { SheetAction("Copy Agent Reference", "noteAction-copyAgentReference", event = "tree.note-menu.copy-agent-reference", tracked.done(it)) }
                if (pinned != null) {
                    SheetAction(
                        if (pinned) "Unpin from Quick Access" else "Pin to Quick Access",
                        "noteAction-pin",
                        event = if (pinned) "tree.note-menu.quick-access.unpin" else "tree.note-menu.quick-access.pin",
                        tracked.done(onPin),
                    )
                }
                SheetAction("Rename", "noteAction-rename", event = "tree.note-menu.rename", tracked.done(onRename))
                onDuplicate?.let { SheetAction(TransferWords.DUPLICATE, "noteAction-duplicate", event = "tree.note-menu.duplicate", tracked.done(it)) }
                noteId?.let { id -> ItemIconSheetActions("note", id, title, "noteAction", done = { tracked.done(it) }) }
                SheetAction("Move to Folder…", "noteAction-move", event = "tree.note-menu.move", tracked.done(onMove))
                onTransfer?.let { transfer ->
                    SheetAction(TransferWords.menu(move = true), "noteAction-moveToNotebook", event = "tree.transfer.move", tracked.done { transfer(true) })
                    SheetAction(TransferWords.menu(move = false), "noteAction-copyToNotebook", event = "tree.transfer.copy", tracked.done { transfer(false) })
                }
                onTag?.let { tag ->
                    SheetAction("Add Tag…", "noteAction-addTag", event = "tree.note-menu.add-tag", tracked.done { tag(true) })
                    SheetAction("Remove Tag…", "noteAction-removeTag", event = "tree.note-menu.remove-tag", tracked.done { tag(false) })
                }
                SheetAction("Move to Trash", "noteAction-trash", event = "tree.note-menu.trash", tracked.done(onTrash), danger = true)
            }
        }
    }
}

/** A row's detail read out as [spoken] where it differs from what the row shows (A701). */
private fun spokenAs(shown: String, spoken: String): Modifier =
    if (spoken == shown) Modifier else Modifier.semantics { contentDescription = spoken }
