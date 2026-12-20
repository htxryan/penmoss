package app.penmoss.ui.home

import app.penmoss.ui.plugins.PAGES_KIND
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.settings.SidebarLayout
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.DotState
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.FolderRowView
import app.penmoss.ui.common.KeepSelectionShown
import app.penmoss.ui.common.LocalNoteSelection
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteList
import app.penmoss.ui.common.NoteRowView
import app.penmoss.ui.common.NotebookBadgeView
import app.penmoss.ui.common.SyncDot
import app.penmoss.ui.common.SyncStateDot
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.underSelectionBar
import app.penmoss.ui.folders.ReorderList
import app.penmoss.ui.folders.SortMenu
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(ui: HomeUi, actions: HomeActions) {
    // The spinner shows until the pass asked for ends: not one already running, and not 3 s
    // more when the pass fails at once (T39 review).
    var pulled by remember { mutableStateOf(false) }
    // Quick Access's closed groups, and the group or saved search being renamed (PEN-370).
    var closedGroups by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(listOf<String>()) }
    var renaming by remember { mutableStateOf<app.penmoss.engine.settings.Bookmark?>(null) }
    renaming?.let { item ->
        val name = (item as? app.penmoss.engine.settings.Bookmark.Group)?.name ?: (item as? app.penmoss.engine.settings.Bookmark.Search)?.name.orEmpty()
        BookmarkRenameDialog(name, onDismiss = { renaming = null }) { next ->
            actions.onBookmarks { app.penmoss.engine.settings.Bookmarks.renamed(it, item.id, next) }
        }
    }
    // System Back ends Reorder mode first, instead of leaving Home (T40 P4 review S6).
    BackHandler(enabled = ui.reordering) { actions.onReorder(false) }
    val refresh by rememberUpdatedState(actions.onRefresh)
    val pull = { pulled = true }
    // The minute's pass usually takes well under a second: the bar shows only for a longer one,
    // so Home does not flicker every minute (T39).
    val slowSync by produceState(false, ui.syncing) {
        if (ui.syncing) {
            delay(SLOW_SYNC_MS)
            value = true
        } else {
            value = false
        }
    }
    LaunchedEffect(pulled) {
        if (!pulled) return@LaunchedEffect
        refresh()
        pulled = false
    }
    // A chosen note the page stops listing is no longer chosen (A652, review S2).
    if (actions.onNoteLongPress != null) KeepSelectionShown(if (ui.page == HomePage.RECENT) ui.recent else ui.notes)
    // Back from Quick Access or Recent Notes goes to the notes list, the notebook's first page (A1608).
    BackHandler(enabled = ui.page != HomePage.NOTES && !ui.reordering) { actions.onPage(HomePage.NOTES) }
    val notesPage = ui.page == HomePage.NOTES
    // The notebook's sync state as a dot (T51, A933), with the status line's words.
    val personalDot = when {
        ui.stopped -> SyncDot(DotState.STOPPED, ui.status, actions.onStatus)
        ui.statusAlert -> SyncDot(DotState.OFFLINE, ui.status)
        slowSync || pulled -> SyncDot(DotState.SYNCING, "Syncing…")
        ui.status.isEmpty() -> SyncDot(DotState.IDLE, "Not Synced Yet")
        else -> SyncDot(DotState.SYNCED, ui.status)
    }
    // The hamburger's drawer, with the Mac sidebar's areas (A1604).
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val drawerScope = rememberCoroutineScope()
    BackHandler(enabled = drawer.isOpen) { drawerScope.launch { drawer.close() } }
    // Shown or hidden, in the layout usage analytics records (PEN-174).
    app.penmoss.analytics.TrackDrawer(drawer.isOpen)
    app.penmoss.analytics.TrackNoPanel()
    ModalNavigationDrawer(
        drawerState = drawer,
        gesturesEnabled = !ui.reordering,
        drawerContent = { HomeDrawerSheet(ui, actions) { drawerScope.launch { drawer.close() } } },
    ) {
    Scaffold(
        topBar = {
            TopAppBar(
                // Under the selection bar while notes are chosen: out of TalkBack's reach (review S4).
                modifier = Modifier.underSelectionBar(),
                // The notes list is titled by its notebook: its badge, its name and its sync dot
                // (A1613), once, where the list had a heading of its own under the bar (A933).
                title = {
                    val name = if (ui.reordering) "Reorder Folders" else ui.page.title ?: ui.notebook.ifEmpty { ui.title }
                    if (notesPage && !ui.reordering) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            ui.badge?.let {
                                NotebookBadgeView(it, ui.notebook, size = 24.dp, decorative = true)
                                Spacer(Modifier.width(12.dp))
                            }
                            Text(name, Modifier.weight(1f, fill = false).testTag("homeTitle"), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            SyncStateDot(personalDot, Modifier.testTag("syncDot"))
                        }
                    } else {
                        Text(name, Modifier.testTag("homeTitle"))
                    }
                },
                navigationIcon = {
                    if (ui.reordering) {
                        BackButton { actions.onReorder(false) }
                    } else {
                        TipIconButton(Icons.Default.Menu, "Open Menu", onClick = trackedClick("sidebar.drawer.open") { drawerScope.launch { drawer.open() } }, modifier = Modifier.testTag("homeMenu"))
                    }
                },
                actions = {
                    if (ui.reordering) {
                        TextButton(onClick = trackedClick("tree.reorder.done") { actions.onReorder(false) }, modifier = Modifier.testTag("reorderDone")) { Text("Done") }
                    } else {
                        // Pull to refresh as a button, for TalkBack, Switch Access and anyone who doesn't pull.
                        TipIconButton(Icons.Default.Refresh, "Sync Now", onClick = trackedClick("home.sync-now", pull), enabled = !pulled, modifier = Modifier.testTag("homeSyncNow"))
                        // Sort moved to the notebook's heading, beside New Folder and Trash (T52 item 10).
                        // No gear: Settings is the drawer's (item 17, A1614).
                        var more by remember { mutableStateOf(false) }
                        var sorting by remember { mutableStateOf(false) }
                        // New Folder and Reorder Folders act on the notes list; the other pages have no ⋮.
                        if (notesPage) Box {
                            TipIconButton(Icons.Default.MoreVert, "More Options", onClick = trackedClick("tree.more") { more = true }, modifier = Modifier.testTag("homeMore"))
                            DropdownMenu(expanded = more, onDismissRequest = { more = false }) {
                                DropdownMenuItem(
                                    text = { Text("New Folder") },
                                    onClick = trackedClick("tree.more.new-folder") {
                                        more = false
                                        actions.onNewFolder()
                                    },
                                    modifier = Modifier.testTag("homeNewFolder"),
                                )
                                // New Base (PEN-27): a base over every note, as the Mac's notebook menu makes it.
                                DropdownMenuItem(
                                    text = { Text(app.penmoss.ui.bases.newBaseWords(here = false)) },
                                    onClick = trackedClick("tree.more.new-base") {
                                        more = false
                                        actions.onNewBase()
                                    },
                                    modifier = Modifier.testTag("homeNewBase"),
                                )
                                // New Note from Template… (PEN-363), at the top level, as the Mac's New menu.
                                DropdownMenuItem(
                                    text = { Text("New Note from Template…") },
                                    onClick = trackedClick("tree.new-from-template") {
                                        more = false
                                        actions.onNewFromTemplate()
                                    },
                                    modifier = Modifier.testTag("homeNewFromTemplate"),
                                )
                                // New <Kind>… (PEN-296): New Page…, and another maker's kinds.
                                for (kind in actions.newItems) {
                                    val pages = kind.kind == PAGES_KIND
                                    DropdownMenuItem(
                                        text = { Text(kind.newTitle ?: "New ${kind.name}…") },
                                        onClick = if (pages) {
                                            trackedClick("tree.more.new-item.page") {
                                                more = false
                                                actions.onNewItem(kind)
                                            }
                                        } else {
                                            trackedClick("tree.more.new-item") {
                                                more = false
                                                actions.onNewItem(kind)
                                            }
                                        },
                                        modifier = Modifier.testTag("homeNew-${kind.id}"),
                                    )
                                }
                                // The notebook heading's actions (T52 item 10), now the heading is the title (A1613).
                                DropdownMenuItem(
                                    text = { Text("Sort Order…") },
                                    onClick = trackedClick("tree.more.sort-order") {
                                        more = false
                                        sorting = true
                                    },
                                    modifier = Modifier.testTag("homeSort"),
                                )
                                if (ui.sortMode == "manual") {
                                    DropdownMenuItem(
                                        text = { Text("Reorder Folders") },
                                        onClick = trackedClick("tree.more.reorder") {
                                            more = false
                                            actions.onReorder(true)
                                        },
                                        modifier = Modifier.testTag("homeReorder"),
                                    )
                                }
                            }
                            SortMenu(expanded = sorting, current = ui.sortMode, onPick = { sorting = false; actions.onSort(it) }, onDismiss = { sorting = false })
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            if (!ui.reordering) {
                FloatingActionButton(onClick = trackedClick("tree.new-note", actions.onNewNote)) { Icon(Icons.Default.Add, contentDescription = "New Note") }
            }
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = pulled,
            onRefresh = trackedClick("home.pull-to-refresh", pull),
            modifier = Modifier.fillMaxSize().padding(padding).testTag("homeRefresh"),
        ) {
            Column(Modifier.fillMaxSize()) {
                if (slowSync && !pulled) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("syncProgress"))
                // The sidebar's shortcuts as one row of icons (T51, A932); Display hides any but Search.
                if (!ui.reordering && notesPage) HomeShortcutRow(ui.shortcuts, actions.onSearch, actions.onToday, actions.onThisWeek, actions.onGraph, actions.onCommands, actions.onTags, actions.onTasks, actions.onJournal, actions.onCapture, actions.onProperties)
                // The status line became a dot on the section titles (T51, A933). Going offline or
                // stopping is still announced, from above the list, which a dot in it scrolled
                // away would not be (A530).
                Box(
                    Modifier
                        .size(1.dp)
                        .testTag("syncStatus")
                        .semantics {
                            contentDescription = ui.status
                            if (ui.statusAlert || ui.stopped) liveRegion = LiveRegionMode.Polite
                        },
                )
                if (ui.reordering) {
                    ReorderList(
                        folders = ui.folders,
                        notes = emptyList(),
                        onCommitFolder = { id, before, after -> actions.onMoveFolder(id, before, after) },
                        onCommitNote = { _, _, _ -> },
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                val choosing = actions.onNoteLongPress != null && LocalNoteSelection.current?.active == true
                // Each page starts at its top (A1608).
                val homeList = remember(ui.page) { androidx.compose.foundation.lazy.LazyListState() }
                // Each page is one of the sidebar's sections (A1608), so no section titles.
                val shown = listOf(
                    when (ui.page) {
                        HomePage.NOTES -> SidebarLayout.NOTEBOOKS
                        HomePage.QUICK_ACCESS -> SidebarLayout.QUICK_ACCESS
                        HomePage.RECENT -> SidebarLayout.RECENT
                    },
                )
                // A notice at the top coming or going (kept-apart edits, captures waiting) while the
                // list is at its top stays in view (T53 pass): the list keeps its first item in place
                // by key, so it would land above the screen. Asked before the next measure.
                val top = Pair(shown, listOf(ui.keptApart > 0, ui.capturesWaiting > 0 || ui.capturesRefused > 0))
                val topBefore = remember { arrayOf(top) }
                SideEffect {
                    if (top != topBefore[0]) {
                        val atTop = homeList.firstVisibleItemScrollOffset == 0 && homeList.firstVisibleItemIndex <= 1
                        if (atTop) homeList.requestScrollToItem(0)
                        topBefore[0] = top
                    }
                }
                NoteList(
                    notes = emptyList(),
                    onOpen = actions.onOpen,
                    state = homeList,
                    contentPadding = PaddingValues(bottom = FAB_CLEARANCE),
                    header = {
                        // The notes list's heading is a dad joke (PEN-10), as the Mac's window with
                        // no note open has one; the bar keeps the notebook's name (A1613).
                        val joke = ui.joke
                        if (notesPage && joke != null) {
                            item(key = "joke", contentType = "joke") { HomeJoke(joke) }
                        }
                        item(key = "actions", contentType = "actions") {
                            if (ui.keyConflictNotes.isNotEmpty() && app.penmoss.ui.common.LocalNoteKeys.current) {
                                val distinctKeys = ui.keyConflictNotes.mapNotNull { it.key }.distinct().size
                                Column(
                                    Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 16.dp, vertical = 6.dp)
                                        .background(MaterialTheme.colorScheme.errorContainer)
                                        .padding(12.dp)
                                        .testTag("homeKeyConflicts"),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text(
                                        "$distinctKeys Key Conflict${if (distinctKeys == 1) "" else "s"}",
                                        style = MaterialTheme.roles.rowLabel,
                                        color = MaterialTheme.colorScheme.onErrorContainer,
                                    )
                                    for (conflictNote in ui.keyConflictNotes) {
                                        Row(
                                            Modifier
                                                .fillMaxWidth()
                                                .clickable(onClick = trackedClick("tree.key-conflict.open") { actions.onOpen(conflictNote.id) })
                                                .padding(vertical = 4.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            conflictNote.key?.let { app.penmoss.ui.common.KeyChip(it, conflict = true) }
                                            Text(
                                                conflictNote.title,
                                                style = MaterialTheme.roles.item,
                                                color = MaterialTheme.colorScheme.onErrorContainer,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                }
                            }
                            if (ui.keptApart > 0) KeptApartNotice(ui.keptApart)
                            if (ui.capturesWaiting > 0 || ui.capturesRefused > 0) {
                                CapturesNotice(ui.capturesWaiting, ui.capturesRefused, ui.capturesWaitingWhy, actions.onRefusedCaptures)
                            }
                        }
                        for (section in shown) {
                            when (section) {
                                // Quick Access (T51, A946): the pinned notes. With none it still shows, as
                                // on the web (T53 pass).
                                SidebarLayout.QUICK_ACCESS -> {
                                    if (ui.quickAccess.isEmpty() && ui.bookmarks.isEmpty()) {
                                        item(key = "quickAccessEmpty", contentType = "hint") {
                                            Text(
                                                // No drag to pin here, so not the web's "Drag Here to Pin"; as quiet.
                                                "No Notes",
                                                Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("homeQuickAccessEmpty"),
                                                style = MaterialTheme.roles.help,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        }
                                    }
                                    if (ui.bookmarks.isEmpty()) {
                                        items(ui.quickAccess, key = { "quick:${it.id}" }, contentType = { "pin" }) { note ->
                                            val at = ui.quickAccess.indexOf(note)
                                            QuickAccessRow(
                                                note = note,
                                                notebook = ui.quickAccessNotebooks[note.id].takeIf { ui.layout.quickAccessNotebook },
                                                onOpen = actions.onOpen,
                                                onRemove = { actions.onQuickAccessRemove(note.id) },
                                                onMoveUp = if (at > 0) ({ actions.onQuickAccessMove(note.id, at - 1) }) else null,
                                                onMoveDown = if (at < ui.quickAccess.size - 1) ({ actions.onQuickAccessMove(note.id, at + 1) }) else null,
                                                modifier = Modifier.testTag("homeQuickAccess-${note.id}"),
                                            )
                                        }
                                    } else {
                                        // Bookmarks of every kind, and groups (PEN-370).
                                        val shownRows = ui.bookmarks.filter { it.group == null || it.group !in closedGroups }
                                        items(shownRows, key = { "bookmark:${it.bookmark.id}" }, contentType = { "bookmark" }) { row ->
                                            val menu = bookmarkMenu(ui.bookmarks, row, actions) { renaming = it }
                                            val note = row.note
                                            if (note != null) {
                                                BookmarkNoteRow(row, note, ui, actions, menu)
                                            } else {
                                                val id = row.bookmark.id
                                                BookmarkRow(
                                                    row,
                                                    onOpen = {
                                                        if (row.bookmark is app.penmoss.engine.settings.Bookmark.Group) {
                                                            closedGroups = if (id in closedGroups) closedGroups - id else closedGroups + id
                                                        } else {
                                                            actions.onBookmark(row.bookmark)
                                                        }
                                                    },
                                                    menu = menu,
                                                    open = id !in closedGroups,
                                                    count = ui.bookmarks.count { it.group == id },
                                                    modifier = Modifier.testTag("homeBookmark-$id"),
                                                )
                                            }
                                        }
                                    }
                                }
                                SidebarLayout.NOTEBOOKS -> {
                                    // No heading: the bar's title is the notebook, with its badge and dot (A1613).
                                    items(ui.folders, key = { "folder:${it.id}" }, contentType = { "folder" }) { folder ->
                                        FolderRowView(folder, actions.onFolder, onLongPress = actions.onFolderLongPress, enabled = !choosing)
                                    }
                                    // Then its top-level notes, as a folder's page lists its own (A1608).
                                    items(ui.notes, key = { "note:${it.id}" }, contentType = { "note" }) { note ->
                                        // A top-level note opened from the tree (PEN-177).
                                        val open: (String) -> Unit = { id ->
                                            app.penmoss.analytics.TreeEvents.open(id, null, 0)
                                            actions.onOpen(id)
                                        }
                                        NoteRowView(note, open, onLongPress = actions.onNoteLongPress, selectable = true)
                                    }
                                }
                                SidebarLayout.RECENT -> {
                                    items(ui.recent.take(ui.layout.recentCount), key = { it.id }, contentType = { "note" }) { note ->
                                        NoteRowView(note, actions.onOpen, onLongPress = actions.onNoteLongPress, selectable = true)
                                    }
                                }
                            }
                        }
                        val empty = when (ui.page) {
                            HomePage.NOTES -> ui.folders.isEmpty() && ui.notes.isEmpty()
                            HomePage.RECENT -> ui.recent.isEmpty()
                            HomePage.QUICK_ACCESS -> false
                        }
                        if (empty) {
                            item(key = "empty") { EmptyMessage("No notes yet. They appear here once the phone has synced.") }
                        }
                    },
                )
                }
            }
        }
    }
    }
}

/** A pass shorter than this shows no progress bar on Home (T39). */
internal const val SLOW_SYNC_MS = 1_000L

/** Room under a list for a floating button (56 dp, its 16 dp margin, and some air). */
internal val FAB_CLEARANCE = 88.dp

/**
 * A pinned note among Quick Access's bookmarks (PEN-370): the row it always had, one step in when
 * it sits in a group, with the bookmark's menu.
 */
@Composable
private fun BookmarkNoteRow(row: HomeBookmark, note: NoteItem, ui: HomeUi, actions: HomeActions, menu: List<BookmarkMenuItem>) {
    BookmarkRow(
        row.copy(label = note.title, detail = ui.quickAccessNotebooks[note.id].takeIf { ui.layout.quickAccessNotebook }),
        onOpen = { actions.onOpen(note.id) },
        menu = menu,
        modifier = Modifier.testTag("homeQuickAccess-${note.id}"),
    )
}

/**
 * A Quick Access bookmark's long-press menu (PEN-370), as the Mac's: Rename… for a group or a
 * saved search; Move to “Group” for each group it is not in, Move Out of Group, Move to New
 * Group; Remove from Quick Access (Remove Group keeps its bookmarks); Move Up and Move Down
 * among its neighbours.
 */
internal fun bookmarkMenu(rows: List<HomeBookmark>, row: HomeBookmark, actions: HomeActions, onRename: (app.penmoss.engine.settings.Bookmark) -> Unit): List<BookmarkMenuItem> {
    val item = row.bookmark
    val id = item.id
    val isGroup = item is app.penmoss.engine.settings.Bookmark.Group
    val change = actions.onBookmarks
    val out = mutableListOf<BookmarkMenuItem>()
    if (isGroup || item is app.penmoss.engine.settings.Bookmark.Search) {
        out += BookmarkMenuItem("Rename…", "quickAccessRename", "sidebar.quick-access.rename") { onRename(item) }
    }
    if (!isGroup) {
        for (group in rows.filter { it.bookmark is app.penmoss.engine.settings.Bookmark.Group && it.bookmark.id != row.group }) {
            out += BookmarkMenuItem("Move to “${group.label}”", "quickAccessMoveToGroup-${group.bookmark.id}", "sidebar.quick-access.move-to-group") {
                change { app.penmoss.engine.settings.Bookmarks.moved(it, id, group.bookmark.id, Int.MAX_VALUE) }
            }
        }
        if (row.group != null) {
            out += BookmarkMenuItem("Move Out of Group", "quickAccessMoveOut", "sidebar.quick-access.move-out") {
                change { list ->
                    val at = list.indexOfFirst { it.id == row.group } + 1
                    app.penmoss.engine.settings.Bookmarks.moved(list, id, null, at)
                }
            }
        }
        out += BookmarkMenuItem("Move to New Group", "quickAccessNewGroup", "sidebar.quick-access.new-group") {
            // Named New Group, and renamed at once, as on the Mac.
            val group = app.penmoss.engine.settings.Bookmark.Group(app.penmoss.engine.settings.Bookmarks.newId("group"), "New Group", emptyList())
            onRename(group)
            change { list ->
                val at = app.penmoss.engine.settings.Bookmarks.locate(list, id)
                val placed = app.penmoss.engine.settings.Bookmarks.added(list, group) ?: return@change null
                val moved = app.penmoss.engine.settings.Bookmarks.moved(placed, group.id, null, if (at?.first == null) at?.second ?: placed.size else list.indexOfFirst { it.id == at.first } + 1)
                app.penmoss.engine.settings.Bookmarks.moved(moved, id, group.id, 0)
            }
        }
    }
    out += if (isGroup) {
        BookmarkMenuItem("Remove Group", "quickAccessRemoveGroup", "sidebar.quick-access.remove-group") {
            change { app.penmoss.engine.settings.Bookmarks.removed(it, id) }
        }
    } else {
        BookmarkMenuItem("Remove from Quick Access", "quickAccessRemove", "sidebar.quick-access.remove") {
            change { app.penmoss.engine.settings.Bookmarks.removed(it, id) }
        }
    }
    // Its neighbours: the rows at its level, in its group or at the top.
    val level = rows.filter { it.group == row.group && (row.group != null || it.group == null) }
    val at = level.indexOfFirst { it.bookmark.id == id }
    fun moveTo(target: HomeBookmark) = change { list ->
        val place = app.penmoss.engine.settings.Bookmarks.locate(list, target.bookmark.id) ?: return@change null
        app.penmoss.engine.settings.Bookmarks.moved(list, id, row.group, place.second)
    }
    if (at > 0) out += BookmarkMenuItem("Move Up", "quickAccessMoveUp", "sidebar.quick-access.move-up") { moveTo(level[at - 1]) }
    if (at in 0 until level.size - 1) out += BookmarkMenuItem("Move Down", "quickAccessMoveDown", "sidebar.quick-access.move-down") { moveTo(level[at + 1]) }
    return out
}
