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
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.FilledTonalButton
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.KeepSelectionShown
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteList
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.choosingNotes
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.underSelectionBar
import app.penmoss.ui.folders.ReorderList
import app.penmoss.ui.folders.SortMenu
import app.penmoss.ui.settings.SettingsIcons

// A folder's screen, opened from Home's list.
/**
 * A folder's subfolders and notes, in the folder's sort order; the top level when `title` is
 * "Folders". New note (T38) makes a note in this folder.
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
    onNoteLongPress: ((NoteItem) -> Unit)? = null,
    /** The folder's path from the top (T40 P4), shown under its name. */
    subtitle: String? = null,
    /** The folder's sort order (T40 P4, NT6), from the Sort icon. */
    sortMode: String = "manual",
    onSort: (String) -> Unit = {},
    /** Opens the folder's menu ([FolderSheet][app.penmoss.ui.folders.FolderSheet]), the one its row has; no ⋮ when null. */
    onMore: (() -> Unit)? = null,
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
                        onMore?.let { more ->
                            TipIconButton(Icons.Default.MoreVert, "Folder Actions", onClick = trackedClick("folders.more", more), modifier = Modifier.testTag("folderMore"))
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            if (onNewNote != null && !reordering && !choosingNotes()) {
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
