package app.penmoss.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.data.NoteStore
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.engine.settings.Bookmark
import app.penmoss.engine.settings.Bookmarks
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.LocalNoteKeys
import app.penmoss.ui.folders.FolderAi
import app.penmoss.ui.folders.FolderClash
import app.penmoss.ui.folders.FolderClashDialog
import app.penmoss.ui.folders.FolderDeleteDialog
import app.penmoss.ui.folders.FolderKeysDialog
import app.penmoss.ui.folders.FolderNameDialog
import app.penmoss.ui.folders.FolderSheet
import app.penmoss.ui.folders.MigrateKeysDialog
import app.penmoss.ui.folders.NewFolderDialog
import app.penmoss.ui.settings.DescribeNotesDialog
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** A folder moved beside one of its name (PEN-311 item 10): merge, or rename one, first. */
@Composable
internal fun FolderClashHost(root: RootUi, clash: FolderClash) {
    FolderClashDialog(
        clash,
        onChoose = { root.resolveClash(clash, it) },
        onDismiss = { root.folderClash = null },
    )
}

/** Folder action sheet hosted over every screen (T40 P4, NT3–NT5). */
@Composable
internal fun FolderSheetHost(root: RootUi, folder: FolderItem, others: List<GitNotebookView>?) {
    // Key Counter… and Migrate Keys… only while the Note Keys plugin is on (PEN-389).
    val keysOn = LocalNoteKeys.current
    var aiValue by remember(folder.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(folder.id) { aiValue = root.sheets.loadFolderAi(folder.id) }
    val menu = root.sheets.folderMenu
    FolderSheet(
        name = folder.name,
        folderId = folder.id,
        onNewNoteIn = {
            root.folderActing = null
            root.choosing = Choosing.NewNote(folder.id)
        }.takeIf { menu?.ofScreen == true },
        onReorder = {
            root.folderActing = null
            root.folderReordering = folder.id
        }.takeIf { menu?.canReorder == true },
        onNewFromTemplateHere = {
            root.folderActing = null
            root.templatePick = TemplatePick(folder.id)
        },
        onRandomNote = {
            root.folderActing = null
            root.openRandomNote(folder.id)
        },
        onRename = {
            root.folderNaming = FolderNaming.Rename(folder.id, folder.name)
            root.folderActing = null
        },
        onNewSubfolder = {
            root.folderNaming = FolderNaming.Create(folder.id)
            root.folderActing = null
        },
        onMove = {
            root.choosing = Choosing.MoveFolder(folder.id, folder.name)
            root.folderActing = null
        },
        onTag = { add ->
            root.folderActing = null
            root.tagFolder(folder, add)
        },
        onKeyCounter = {
            root.folderActing = null
            root.folderKeyCounter = folder
        }.takeIf { keysOn },
        onMigrateKeys = {
            root.folderActing = null
            root.folderMigratingKeys = folder
        }.takeIf { keysOn },
        onDelete = {
            root.folderDeleting = folder
            root.folderActing = null
        },
        onDismiss = { root.folderActing = null },
        bookmarked = Bookmarks.flat(root.graph.device.settings.value.settings.bookmarks)
            .any { it is Bookmark.Folder && it.folderId == folder.id },
        onBookmark = {
            root.folderActing = null
            root.bookmarkFolder(folder.id)
        },
        onNewNoteHere = {
            root.folderActing = null
            root.newNote(folder.id)
        },
        onNewBaseHere = {
            root.folderActing = null
            root.newBase(folder.id)
        },
        newItems = root.creatable,
        onNewItemHere = { kind ->
            root.folderActing = null
            root.newItem(folder.id, kind)
        },
        onTransfer = others?.let {
            { move ->
                root.folderActing = null
                root.transferFolder(folder, move)
            }
        },
        ai = FolderAi(
            value = aiValue,
            onChoose = { next ->
                aiValue = next
                root.setFolderAi(folder.id, next)
            },
            onDescribeAll = {
                root.folderActing = null
                root.sheets.folderDescribing = folder
            },
        ),
    )
}

/** Describe Notes Now in a folder (PEN-161): how many go to the AI provider, asked first. */
@Composable
internal fun FolderDescribeHost(root: RootUi, folder: FolderItem) {
    val close = { root.sheets.folderDescribing = null }
    DescribeNotesDialog(
        name = Items.folderName(folder.name),
        ready = root.graph.device.aiDescriptions.ready,
        count = { root.sheets.countToDescribe(folder.id) },
        onStart = {
            close()
            root.describeAll(folder.id)
        },
        onDismiss = close,
    )
}

/** Create or rename folder dialog host (T40 P4, NT2, NT3). */
@Composable
internal fun FolderNamingHost(root: RootUi, naming: FolderNaming) {
    when (naming) {
        is FolderNaming.Create -> NewFolderDialog(
            onConfirm = { name ->
                root.createFolder(name, naming.parentId)
                root.folderNaming = null
            },
            onDismiss = { root.folderNaming = null },
        )
        is FolderNaming.Rename -> FolderNameDialog(
            title = "Rename Folder",
            initial = naming.current,
            onConfirm = { name ->
                root.renameFolder(naming.id, name)
                root.folderNaming = null
            },
            onDismiss = { root.folderNaming = null },
        )
    }
}

/** Deletes a folder after saying what moves up (T40 P4, NT4); gone meanwhile: nothing to ask. */
@Composable
internal fun FolderDeleteHost(root: RootUi, folder: FolderItem, onDone: () -> Unit) {
    val summary by produceState<NoteStore.FolderDeleteSummary?>(initialValue = null, folder.id) {
        value = root.graph.store.folders.folderDeleteSummary(folder.id)
    }
    val counted = summary ?: return
    FolderDeleteDialog(
        name = folder.name,
        notes = counted.notes,
        subfolders = counted.subfolders,
        onConfirm = {
            root.deleteFolder(folder)
            onDone()
        },
        onDismiss = onDone,
    )
}

/** Folder sequential key counter dialog host (PEN-389). */
@Composable
internal fun FolderKeysHost(root: RootUi, folder: FolderItem) {
    val folderEntity by remember(folder.id) {
        root.graph.store.folders.observeFolders().map { list -> list.firstOrNull { it.id == folder.id } }
    }.collectAsStateWithLifecycle(null)
    var busy by remember(folder.id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    FolderKeysDialog(
        folderName = folder.name,
        currentPrefix = folderEntity?.keyPrefix ?: folder.keyPrefix,
        currentFloor = folderEntity?.keyFloor ?: 0,
        currentInherit = folderEntity?.keyInherit ?: true,
        busy = busy,
        onSave = { prefix, floor, inherit ->
            busy = true
            scope.launch {
                root.sheets.saveFolderKeys(folder.id, prefix, floor, inherit)
                busy = false
            }
        },
        onDismiss = { root.folderKeyCounter = null },
    )
}

/** Folder legacy key migration dialog host (PEN-389). */
@Composable
internal fun FolderMigrateKeysHost(root: RootUi, folder: FolderItem) {
    var busy by remember(folder.id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    MigrateKeysDialog(
        folderName = folder.name,
        defaultPrefix = folder.keyPrefix,
        preview = { prefix -> root.sheets.previewMigrateKeys(folder.id, prefix) },
        busy = busy,
        onApply = { prefix ->
            busy = true
            scope.launch {
                root.sheets.applyMigrateKeys(folder.id, prefix)
                busy = false
            }
        },
        onDismiss = { root.folderMigratingKeys = null },
    )
}
