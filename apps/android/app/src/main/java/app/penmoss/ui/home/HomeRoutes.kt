package app.penmoss.ui.home

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import app.penmoss.analytics.TreeEvents
import app.penmoss.capture.RefusedCapturesScreen
import app.penmoss.data.CapturesWaiting
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.engine.settings.Bookmark
import app.penmoss.engine.settings.Bookmarks
import app.penmoss.engine.settings.DadJokes
import app.penmoss.engine.settings.JokeDeck
import app.penmoss.engine.settings.NotebookBadges
import app.penmoss.engine.settings.PluginFeatures
import app.penmoss.engine.settings.SidebarLayout
import app.penmoss.git.NotebookTab
import app.penmoss.ui.Choosing
import app.penmoss.ui.FolderNaming
import app.penmoss.ui.MainActivity
import app.penmoss.ui.RootUi
import app.penmoss.ui.TemplatePick
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.collectKept
import app.penmoss.ui.graph.graphRoute
import app.penmoss.ui.keys.openCapture
import app.penmoss.ui.leave
import app.penmoss.ui.open
import app.penmoss.ui.plugins.rememberFeatureOn
import app.penmoss.ui.properties.PROPERTIES_ROUTE
import app.penmoss.ui.settings.HomeLayout
import app.penmoss.ui.settings.HomeShortcuts
import app.penmoss.ui.settings.SettingsRoutes
import app.penmoss.ui.trash.TrashRoutes
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map

/** How many recently changed notes Home reads: Recent Notes' longest (Settings → Display sets how many show, T53). */
private const val RECENT = SidebarLayout.RECENT_MAX

/**
 * The notebook's sync line (T39, A651), as Home's dot and Settings show it: [text] says a stop
 * when sync has stopped, else the last pass ([pass]); [alert] the phone is offline.
 */
@Immutable
internal data class SyncLine(
    val text: String = "",
    val pass: String = "",
    val alert: Boolean = false,
    val syncing: Boolean = false,
    val stopped: Boolean = false,
)

/** Home (T32; T51, T53) and the captures Penmoss refused (A345); All Notes went (A1615). */
internal fun NavGraphBuilder.homeRoutes(root: RootUi, sync: SyncLine) {
    val graph = root.graph
    val nav = root.nav
    composable("home") {
        // Kept while a note is open over Home, so Back finds the list as it was left.
        val home by collectKept("home") {
            // Recent: opened here or edited anywhere, whichever is later (T40 P6, FD7).
            combine(graph.store.editor.observeRecent(RECENT), graph.store.editor.observeListIn(null), graph.store.folders.observeFolders(), graph.store.folders.observeRootSortMode()) { recent, notes, folders, mode ->
                val now = System.currentTimeMillis()
                // The notes list (A1608): the top level's folders, then its notes.
                val (top, filed) = Items.folder(null, mode, folders, notes, now)
                HomeView(Items.notes(recent, now), top, filed)
            }.distinctUntilChanged().flowOn(Dispatchers.Default)
        }
        val rootSort by remember { graph.store.folders.observeRootSortMode().distinctUntilChanged() }.collectAsStateWithLifecycle("manual")
        // The notices over the list are kept too: one arriving a moment later would push the rows down.
        val keptApart by collectKept("keptApart") { graph.store.conflicts.observeConflictNotes().distinctUntilChanged() }
        val waiting by collectKept("capturesWaiting") { graph.captures.observeWaitingSummary().distinctUntilChanged() }
        val capturesWaiting = waiting ?: CapturesWaiting()
        val capturesRefused by collectKept("capturesRefused") { graph.captures.observeRefused().distinctUntilChanged() }
        val settingsNow by graph.device.settings.collectAsStateWithLifecycle()
        // The notebook's own settings: its badge (A1579).
        val own by graph.settings.collectAsStateWithLifecycle()
        // Quick Access (T51, A946): the notes pinned, in pin order.
        val pinned by collectKept("quickAccess") {
            // The device's pins (A1014), this notebook's notes.
            graph.store.editor.observeQuickAccess(graph.device.settings.map { it.settings.quickAccess }).map { Items.notes(it, System.currentTimeMillis()) }.distinctUntilChanged().flowOn(Dispatchers.Default)
        }
        val quickAccess = pinned.orEmpty()
        // Quick Access's bookmarks (PEN-370): every folder's name, and every note referenced by
        // either a Note pin or a Heading bookmark (even when the note itself isn't pinned).
        val bookmarkNotes by collectKept("bookmarkNotes") {
            graph.store.editor.observeQuickAccess(
                graph.device.settings.map { bookmarkNoteIds(it.settings.bookmarks, it.settings.quickAccess) },
            ).map { Items.notes(it, System.currentTimeMillis()) }.distinctUntilChanged().flowOn(Dispatchers.Default)
        }
        val folderNames by collectKept("folderNames") {
            graph.store.folders.observeFolders().map { folders -> folders.associate { it.id to it.name } }.distinctUntilChanged().flowOn(Dispatchers.Default)
        }
        val bookmarkList = settingsNow.settings.bookmarks
        val bookmarks = remember(bookmarkList, bookmarkNotes, folderNames) {
            // Only notes, none in a group: the rows Quick Access always had.
            if (bookmarkList.all { it is Bookmark.Note }) emptyList()
            else homeBookmarks(bookmarkList, bookmarkNotes.orEmpty(), folderNames.orEmpty(), graph.name)
        }
        val layout = HomeLayout.of(settingsNow.settings)
        // The drawer's Notebooks (A1604): every notebook on this phone, with its badge.
        val notebookViews by graph.device.git.list.collectAsStateWithLifecycle()
        val badges by graph.device.git.badges.collectAsStateWithLifecycle(emptyMap())
        // A dad joke for Home's heading (PEN-10): dealt each time Home shows while the Dad Jokes
        // plugin is on in the Primary Notebook (PEN-389), as the Mac deals one each time its
        // empty window shows (A1598); none is used up while it's off.
        val context = LocalContext.current
        val jokes = rememberFeatureOn(graph, PluginFeatures.DAD_JOKES)
        val joke = remember(jokes) { if (jokes) JokeDeck(HomeJokes.store(context)).draw(DadJokes.ALL) else "" }
        val keyConflictNotes by collectKept("keyConflicts") {
            graph.store.editor.observeConflictingNotes().map { rows ->
                Items.notes(rows, System.currentTimeMillis())
            }.distinctUntilChanged().flowOn(Dispatchers.Default)
        }
        // The page shown (A1608): a notebook opens on its notes list; the drawer picks the others.
        var page by rememberSaveable { mutableStateOf(HomePage.NOTES) }
        HomeScreen(
            HomeUi(
                page = page,
                loaded = if (page == HomePage.QUICK_ACCESS) pinned != null && bookmarkNotes != null && folderNames != null else home != null,
                notes = home?.notes.orEmpty(),
                notebookId = graph.localId,
                notebooks = notebookViews.map { DrawerNotebook(it.localId, it.name, badges[it.localId]) },
                title = graph.name,
                notebook = graph.name,
                badge = NotebookBadges.badgeOf(graph.notebookId, graph.name, own.settings.values),
                quickAccess = quickAccess,
                bookmarks = bookmarks,
                // The sidebar's sections and Quick Access (T53 items 8 and 10), synced settings.
                layout = layout,
                // Every pin is this notebook's note, named as its heading is (T53 item 10).
                quickAccessNotebooks = quickAccess.associate { it.id to graph.name },
                recent = home?.recent.orEmpty(),
                folders = home?.folders.orEmpty(),
                status = sync.text,
                statusAlert = sync.alert,
                syncing = sync.syncing,
                keptApart = keptApart ?: 0,
                capturesWaiting = capturesWaiting.count,
                capturesRefused = capturesRefused ?: 0,
                capturesWaitingWhy = capturesWhy(capturesWaiting, System.currentTimeMillis()),
                sortMode = rootSort,
                reordering = root.homeReordering,
                shortcuts = HomeShortcuts.of(settingsNow.settings),
                stopped = sync.stopped,
                joke = joke.takeIf { it.isNotEmpty() },
                keyConflictNotes = keyConflictNotes.orEmpty(),
            ),
            HomeActions(
                onQuickAccessRemove = { id ->
                    if (graph.device.settings.value.known) graph.device.changeBookmarks { Bookmarks.removed(it, id) }
                },
                onQuickAccessMove = { id, index ->
                    val shown = quickAccess.map { it.id }
                    // The index among the pins shown; trashed pins keep their places around them.
                    val target = shown.getOrNull(index)
                    if (target != null && graph.device.settings.value.known) {
                        graph.device.changeBookmarks { list ->
                            val place = Bookmarks.locate(list, target) ?: return@changeBookmarks null
                            Bookmarks.moved(list, id, place.first, place.second)
                        }
                    }
                },
                onBookmark = { bookmark ->
                    when (bookmark) {
                        is Bookmark.Folder -> nav.open("folder/${bookmark.folderId}")
                        is Bookmark.Heading -> root.openNoteAt(bookmark.noteId, bookmark.heading)
                        is Bookmark.Search -> nav.open("search?saved=${bookmark.id}")
                        else -> {}
                    }
                },
                onBookmarks = { change -> if (graph.device.settings.value.known) graph.device.changeBookmarks(change) },
                onNotebookNewNote = { root.newNote(null) },
                onSearch = { nav.open("search") },
                onSettings = { nav.open("settings") },
                onFolder = {
                    // A top-level folder opened from the notebook's list (PEN-177).
                    TreeEvents.expand(it, 0)
                    nav.open("folder/$it")
                },
                onOpen = root::openNote,
                onToday = { root.openPeriodic(PeriodKind.DAILY, null) },
                onThisWeek = { root.openPeriodic(PeriodKind.WEEKLY, null) },
                onJournal = { nav.open("journal") },
                onGraph = { nav.open(graphRoute(null)) },
                // From Home, the top level unless another folder is picked (T38).
                onNewNote = { root.choosing = Choosing.NewNote(null) },
                onRefusedCaptures = { nav.open("captures") },
                onNoteLongPress = root::startSelection,
                onRefresh = { graph.sync.syncNow() },
                onTrash = { nav.open(TrashRoutes.TRASH) },
                onTags = { nav.open("tags") },
                onProperties = { nav.open(PROPERTIES_ROUTE) },
                onTasks = { nav.open("tasks") },
                // Folders at the top level (T40 P4, NT2–NT7).
                onNewFolder = { root.folderNaming = FolderNaming.Create(null) },
                onNewBase = { root.newBase(null) },
                onNewFromTemplate = { root.templatePick = TemplatePick(null) },
                newItems = root.creatable,
                onNewItem = { root.newItem(null, it) },
                onSort = { root.sortFolder(null, it) },
                onReorder = { root.homeReordering = it },
                onMoveFolder = root::reorderFolder,
                onFolderLongPress = { root.folderActing = it },
                onCapture = { openCapture(root.context) },
                onCommands = { nav.open("search?actions=true") },
                onStatus = { nav.open(SettingsRoutes.notebook(graph.localId, NotebookTab.SYNC)) },
                onFeedback = { root.openFeedback("Home's menu", null, null, null, 0) },
                onNotebook = { MainActivity.openNotebook(root.context, it) },
                onPage = { page = it },
                onAllNotebooks = { MainActivity.openAllNotebooks(root.context) },
            ),
        )
    }
    composable("captures") { entry ->
        val refused by remember { graph.captures.observeRefusedList() }.collectAsStateWithLifecycle(emptyList())
        val format = remember { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT) }
        RefusedCapturesScreen(
            captures = refused,
            dateOf = { format.format(Date(it)) },
            onBack = { nav.leave(entry) },
            onCopy = { root.copyCaptures(listOf(it)) },
            // Each outlives the screen: a capture sent again, or discarded, as the person asked.
            onRetry = { graph.device.launchReporting(Dispatchers.Main.immediate) { graph.captures.retry(it.id) } },
            onWithoutPictures = { graph.device.launchReporting(Dispatchers.Main.immediate) { graph.captures.sendWithoutMissingPictures(it.id) } },
            onLinkOnly = { graph.device.launchReporting(Dispatchers.Main.immediate) { graph.captures.linkOnly(it.id) } },
            onDiscard = { graph.device.launchReporting(Dispatchers.Main.immediate) { graph.captures.discard(it.id) } },
        )
    }
}

/** The notebook screen's lists: Recent, and the top level's folders and notes. */
private data class HomeView(
    val recent: List<NoteItem> = emptyList(),
    val folders: List<FolderItem> = emptyList(),
    val notes: List<NoteItem> = emptyList(),
)

/** Why captures still wait, when worth saying (A345): their age. */
internal fun capturesWhy(waiting: CapturesWaiting, now: Long): String? {
    if (waiting.count == 0) return null
    val oldest = waiting.oldest ?: return null
    if (now - oldest < 24 * 60 * 60_000L) return null
    return "The oldest is from ${DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(oldest))}."
}
