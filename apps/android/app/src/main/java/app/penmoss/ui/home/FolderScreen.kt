package app.penmoss.ui.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.PluginKindSummary
import app.penmoss.ui.bases.newBaseWords
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.DropdownIconItem
import app.penmoss.ui.common.DropdownSubmenu
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.FilledTonalButton
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.KeepSelectionShown
import app.penmoss.ui.common.KindIcons
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteList
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.underSelectionBar
import app.penmoss.ui.folders.ReorderList
import app.penmoss.ui.folders.SortMenu
import app.penmoss.ui.plugins.PAGES_KIND
import app.penmoss.ui.plugins.newItemHere
import app.penmoss.ui.settings.SettingsIcons

// A folder's screen, opened from Home's list.
/**
 * A folder's subfolders and notes, in the folder's sort order; the top level when `title` is
 * "Folders". New note (T38) makes a note in this folder; "New note in…" picks another, starting
 * from this one.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FolderScreen(
    title: String,
    folders: List<FolderItem>,
    notes: List<NoteItem>,
    onBack: () -> Unit,
    onFolder: (String) -> Unit,
    onOpen: (String) -> Unit,
    onNewNote: (() -> Unit)? = null,
    onNewNoteIn: (() -> Unit)? = null,
    onNoteLongPress: ((NoteItem) -> Unit)? = null,
    /** The folder's path from the top (T40 P4), shown under its name. */
    subtitle: String? = null,
    /** The folder's sort order (T40 P4, NT6), from the Sort icon. */
    sortMode: String = "manual",
    onSort: (String) -> Unit = {},
    /** Makes a folder here (T40 P4, NT2). */
    onNewFolder: () -> Unit = {},
    /** Makes a base filtered to this folder (PEN-27). */
    onNewBase: () -> Unit = {},
    /** New's Note from Template… here (PEN-363); none offered when null. */
    onNewFromTemplate: (() -> Unit)? = null,
    /** New’s <Kind>… for each kind a plugin on here makes (PEN-296, PEN-341). */
    newItems: List<PluginKindSummary> = emptyList(),
    onNewItem: (PluginKindSummary) -> Unit = {},
    /** Open Random Note in this folder and its subfolders (PEN-373); none offered when null. */
    onRandomNote: (() -> Unit)? = null,
    /** Renames, moves or deletes this folder (T40 P4, NT3–NT5). */
    onRenameFolder: () -> Unit = {},
    onMoveFolderTo: () -> Unit = {},
    onDeleteFolder: () -> Unit = {},
    /** Configures the folder's auto-incrementing sequential key counter. */
    onKeyCounter: (() -> Unit)? = null,
    /** Opt-in migration of legacy `<PREFIX>-<n>: <title>` titles in this folder. */
    onMigrateKeys: (() -> Unit)? = null,
    /** A long press on a subfolder (T40 P4, NT3–NT5). */
    onFolderLongPress: ((FolderItem) -> Unit)? = null,
    /** Manual order (T40 P4, NT7): the list becomes handles to drag. */
    reordering: Boolean = false,
    onReorder: (Boolean) -> Unit = {},
    onMoveFolder: (id: String, before: String?, after: String?) -> Unit = { _, _, _ -> },
    onMoveNote: (id: String, before: String?, after: String?) -> Unit = { _, _, _ -> },
    /** The folder has been read; until it is, neither its rows nor "This folder is empty." show. */
    loaded: Boolean = true,
) {
    var menu by remember { mutableStateOf(false) }
    var sorting by remember { mutableStateOf(false) }
    // System Back ends Reorder mode first, instead of leaving the folder (T40 P4 review S6).
    BackHandler(enabled = reordering) { onReorder(false) }
    if (onNoteLongPress != null && loaded) KeepSelectionShown(notes)
    Scaffold(
        topBar = {
            TopAppBar(
                modifier = Modifier.underSelectionBar(),
                title = {
                    Column {
                        Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (subtitle != null) {
                            Text(
                                subtitle,
                                style = MaterialTheme.roles.meta,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
                navigationIcon = { BackButton(onBack = { if (reordering) onReorder(false) else onBack() }) },
                actions = {
                    if (reordering) {
                        TextButton(onClick = trackedClick("tree.reorder.done") { onReorder(false) }, modifier = Modifier.testTag("reorderDone")) { Text("Done") }
                    } else {
                        Box {
                            IconButton(onClick = trackedClick("folders.sort-order") { sorting = true }, modifier = Modifier.testTag("folderSort")) {
                                Icon(SettingsIcons.Sort, contentDescription = "Sort Order")
                            }
                            SortMenu(expanded = sorting, current = sortMode, onPick = { sorting = false; onSort(it) }, onDismiss = { sorting = false })
                        }
                        Box {
                            IconButton(onClick = trackedClick("folders.more") { menu = true }, modifier = Modifier.testTag("folderMore")) {
                                Icon(Icons.Default.MoreVert, contentDescription = "More Options")
                            }
                            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                if (onNewNoteIn != null) {
                                    DropdownMenuItem(
                                        text = { Text("New Note In…") },
                                        onClick = trackedClick("folders.more.new-note-in") {
                                            menu = false
                                            onNewNoteIn()
                                        },
                                    )
                                }
                                // One New, its items every kind of thing the folder can hold, as the Mac's (PEN-341).
                                DropdownSubmenu("New", "folderNewMenu", event = "tree.folder-menu.new") {
                                    onNewNote?.let { new ->
                                        DropdownIconItem(SettingsIcons.Note, "Note", "folderNewNote", event = "tree.folder-menu.new-note") {
                                            menu = false
                                            new()
                                        }
                                    }
                                    onNewFromTemplate?.let { new ->
                                        DropdownIconItem(SettingsIcons.Note, "Note from Template…", "folderNewFromTemplate", event = "tree.folder-menu.new-from-template") {
                                            menu = false
                                            new()
                                        }
                                    }
                                    DropdownIconItem(SettingsIcons.Base, newBaseWords(here = true), "folderNewBase", event = "tree.folder-menu.new-base") {
                                        menu = false
                                        onNewBase()
                                    }
                                    for (kind in newItems) {
                                        DropdownIconItem(
                                            KindIcons.of(kind.icon),
                                            newItemHere(kind),
                                            "folderNew-${kind.id}",
                                            event = if (kind.kind == PAGES_KIND) "tree.folder-menu.new-item.page" else "tree.folder-menu.new-item",
                                        ) {
                                            menu = false
                                            onNewItem(kind)
                                        }
                                    }
                                    DropdownIconItem(SettingsIcons.FolderPlus, "Folder", "folderNew", event = "tree.folder-menu.new-folder") {
                                        menu = false
                                        onNewFolder()
                                    }
                                }
                                onRandomNote?.let { random ->
                                    DropdownMenuItem(
                                        text = { Text("Open Random Note") },
                                        onClick = trackedClick("tree.folder-menu.random-note") {
                                            menu = false
                                            random()
                                        },
                                        modifier = Modifier.testTag("folderRandom"),
                                    )
                                }
                                DropdownMenuItem(
                                    text = { Text("Rename Folder") },
                                    onClick = trackedClick("tree.folder-menu.rename") {
                                        menu = false
                                        onRenameFolder()
                                    },
                                    modifier = Modifier.testTag("folderRename"),
                                )
                                DropdownMenuItem(
                                    text = { Text("Move To…") },
                                    onClick = trackedClick("folders.more.move") {
                                        menu = false
                                        onMoveFolderTo()
                                    },
                                    modifier = Modifier.testTag("folderMoveTo"),
                                )
                                if (sortMode == "manual") {
                                    DropdownMenuItem(
                                        text = { Text("Reorder") },
                                        onClick = trackedClick("folders.more.reorder") {
                                            menu = false
                                            onReorder(true)
                                        },
                                        modifier = Modifier.testTag("folderReorder"),
                                    )
                                }
                                if (onKeyCounter != null) {
                                    DropdownMenuItem(
                                        text = { Text("Key Counter…") },
                                        onClick = trackedClick("tree.folder-menu.keys") {
                                            menu = false
                                            onKeyCounter()
                                        },
                                        modifier = Modifier.testTag("folderKeyCounter"),
                                    )
                                }
                                if (onMigrateKeys != null) {
                                    DropdownMenuItem(
                                        text = { Text("Migrate Keys from Titles…") },
                                        onClick = trackedClick("tree.folder-menu.migrate-keys") {
                                            menu = false
                                            onMigrateKeys()
                                        },
                                        modifier = Modifier.testTag("folderMigrateKeys"),
                                    )
                                }
                                DropdownMenuItem(
                                    text = { Text("Move to Trash…") },
                                    onClick = trackedClick("tree.folder-menu.delete") {
                                        menu = false
                                        onDeleteFolder()
                                    },
                                    modifier = Modifier.testTag("folderDelete"),
                                )
                            }
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            if (onNewNote != null && !reordering) {
                FloatingActionButton(onClick = trackedClick("tree.folder-row.new-note", onNewNote)) { Icon(Icons.Default.Add, contentDescription = "New Note in This Folder") }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            if (reordering) {
                ReorderList(
                    folders = folders,
                    notes = notes,
                    onCommitFolder = { id, before, after -> onMoveFolder(id, before, after) },
                    onCommitNote = { id, before, after -> onMoveNote(id, before, after) },
                    modifier = Modifier.fillMaxSize(),
                )
            } else if (!loaded) {
                Unit
            } else if (folders.isEmpty() && notes.isEmpty()) {
                EmptyMessage("This folder is empty.")
            } else {
                NoteList(
                    notes = notes,
                    onOpen = onOpen,
                    folders = folders,
                    onFolder = onFolder,
                    // The last row scrolls clear of the New note button.
                    contentPadding = PaddingValues(bottom = FAB_CLEARANCE),
                    onLongPress = onNoteLongPress,
                    onFolderLongPress = onFolderLongPress,
                    selectable = true,
                )
            }
        }
    }
}

/** A full-screen wait or message, with an action when there is something to do ([action]: its label and what it does). */
@Composable
fun CenteredMessage(text: String?, busy: Boolean = false, action: Pair<String, () -> Unit>? = null) {
    Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        if (busy) CircularProgressIndicator()
        if (text != null) {
            Text(
                text,
                Modifier.padding(top = 16.dp),
                style = MaterialTheme.roles.body,
                textAlign = TextAlign.Center,
            )
        }
        if (action != null) {
            FilledTonalButton(onClick = trackedClick("note.load.retry", action.second), Modifier.padding(top = 24.dp).testTag("messageAction")) { Text(action.first) }
        }
    }
}
