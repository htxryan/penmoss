package app.penmoss.ui.home

import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import app.penmoss.engine.settings.SidebarLayout
import app.penmoss.ui.common.FolderItem
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.settings.HomeLayout
import app.penmoss.ui.settings.HomeShortcuts

// Home's state and actions, which HomeScreen shows and calls.
/**
 * The notebook screen's pages (Ryan's Android feedback, 15 Nov 2026, item 11; A1608): the Mac
 * sidebar's sections, each a page of its own that the drawer picks, instead of one long Home.
 * A notebook opens on its notes list.
 */
enum class HomePage(val title: String?) {
    /** The notebook's folders and its top-level notes, under its heading; titled by the notebook. */
    NOTES(null),
    QUICK_ACCESS(SidebarLayout.NAMES.getValue(SidebarLayout.QUICK_ACCESS)),
    RECENT(SidebarLayout.NAMES.getValue(SidebarLayout.RECENT)),
}

/** What Home shows (A6): its lists, the sync state and the person's layout. */
@Immutable
data class HomeUi(
    /** The page shown (A1608). */
    val page: HomePage = HomePage.NOTES,
    /** The notebook's top-level notes, under its folders on the notes list (A1608). */
    val notes: List<NoteItem> = emptyList(),
    val recent: List<NoteItem> = emptyList(),
    val folders: List<FolderItem> = emptyList(),
    val status: String = "",
    val syncing: Boolean = false,
    /** Notes holding edits kept apart that wait for a conflict copy (A323). */
    val keptApart: Int = 0,
    /** Captures saved on the phone and not sent yet, and those Penmoss refused (A337). */
    val capturesWaiting: Int = 0,
    val capturesRefused: Int = 0,
    /** Why captures still wait, when it is worth saying (A345): their age, or the server. */
    val capturesWaitingWhy: String? = null,
    /**
     * The status needs attention (offline, or the server failing): TalkBack reads it out when it
     * changes. "Synced 2 min ago" changes after every pass and is not read out (A530).
     */
    val statusAlert: Boolean = false,
    /** The top level's sort order (T40 P4, NT6), from the Sort icon. */
    val sortMode: String = "manual",
    /** Manual order (T40 P4, NT7): the folders list becomes handles to drag. */
    val reordering: Boolean = false,
    /** Which of Home's shortcuts show (T42 on Android, ST12, A650): Settings → Display. */
    val shortcuts: HomeShortcuts = HomeShortcuts(),
    /** Sync has stopped (T42 on Android, AC12, A651): the status line is a link to what resolves it. */
    val stopped: Boolean = false,
    /**
     * The notebook's name, on the heading over [folders] and under Quick Access's notes: the git
     * notebook's, as the web's sidebar names its section (A1538).
     */
    val notebook: String = "",
    /** The notebook's badge (A1579), before its name on that heading, as the Mac's sidebar has it. */
    val badge: app.penmoss.engine.settings.NotebookBadge? = null,
    /** The top bar's title: Penmoss, or a git notebook's name (T50 G7, A880). */
    val title: String = "Penmoss",
    /** The notes pinned to Quick Access (T51, A946); the section shows with none too, saying No Notes. */
    val quickAccess: List<NoteItem> = emptyList(),
    /**
     * Quick Access's bookmarks (PEN-370): notes, folders, headings, saved searches and groups, as
     * Home lists them (a group, then its bookmarks); empty while there are only [quickAccess]'s notes.
     */
    val bookmarks: List<HomeBookmark> = emptyList(),
    /** Home's sections, their order and which show (T53 item 8, A983): the synced settings. */
    val layout: HomeLayout = HomeLayout(),
    /** Each Quick Access note's notebook, by note id, when Settings shows it (T53 item 10). */
    val quickAccessNotebooks: Map<String, String> = emptyMap(),
    /** This notebook's local id, which the drawer marks among [notebooks] (A1604). */
    val notebookId: String = "",
    /** The notebooks on this phone, the drawer's Notebooks (A1604). */
    val notebooks: List<DrawerNotebook> = emptyList(),
    /**
     * Dad Jokes (PEN-10, the Mac's A1576 and A1598): the joke heading the notes list, a new one
     * each time Home shows; null with Settings → Appearance → Dad Jokes off, Home as it was.
     */
    val joke: String? = null,
    /** Notes sharing a duplicate sequential key (Always Manual Resolution). */
    val keyConflictNotes: List<NoteItem> = emptyList(),
)

/** What Home's taps, presses and pulls do (A6). */
class HomeActions(
    /** A bookmark that is not a note chosen in Quick Access (PEN-370): its folder, heading or search. */
    val onBookmark: (app.penmoss.engine.settings.Bookmark) -> Unit = {},
    /** Quick Access's bookmarks changed from a row's long press (PEN-370): the new list from the one shown. */
    val onBookmarks: ((List<app.penmoss.engine.settings.Bookmark>) -> List<app.penmoss.engine.settings.Bookmark>?) -> Unit = {},
    val onSearch: () -> Unit = {},
    val onSettings: () -> Unit = {},
    val onFolder: (String) -> Unit = {},
    val onOpen: (String) -> Unit = {},
    val onToday: () -> Unit = {},
    /** This week's note, made from the template offline too (T40 P5, JR2). */
    val onThisWeek: () -> Unit = {},
    val onNewNote: () -> Unit = {},
    /** Opens the list of refused captures (A345). */
    val onRefusedCaptures: () -> Unit = {},
    /** A long press on a note: its actions, Move to folder… and Move to Trash (T38, T40 P3a). */
    val onNoteLongPress: ((NoteItem) -> Unit)? = null,
    /**
     * Pulling the list down, or Sync now, asks for a sync now (T39), and returns once the pass
     * it asked for has ended (SyncCoordinator.syncNow).
     */
    val onRefresh: suspend () -> Unit = {},
    /** Opens Trash (T40 P3a, NT13), from the top bar's overflow menu. */
    val onTrash: () -> Unit = {},
    /** Opens the Journal calendar (T40 P5, JR3), from the top bar's overflow menu. */
    val onJournal: () -> Unit = {},
    /** Opens the graph (T40 P7, LK7), from the top bar's overflow menu. */
    val onGraph: () -> Unit = {},
    /** Opens Tags (T40 P6, TG1), from the top bar's overflow menu. */
    val onTags: () -> Unit = {},
    /** Opens Properties (PEN-377), from Home's row of shortcuts. */
    val onProperties: () -> Unit = {},
    val onTasks: () -> Unit = {},
    /** Makes a folder at the top level (T40 P4, NT2), from the overflow menu. */
    val onNewFolder: () -> Unit = {},
    /** Makes a base at the top level, over every note (PEN-27), from the overflow menu. */
    val onNewBase: () -> Unit = {},
    /** New Note from Template… (PEN-363) at the top level, from the overflow menu. */
    val onNewFromTemplate: () -> Unit = {},
    /** New <Kind>… for each kind a plugin on here makes (PEN-296): New Page…. */
    val newItems: List<app.penmoss.engine.api.PluginKindSummary> = emptyList(),
    val onNewItem: (app.penmoss.engine.api.PluginKindSummary) -> Unit = {},
    val onSort: (String) -> Unit = {},
    val onReorder: (Boolean) -> Unit = {},
    val onMoveFolder: (id: String, before: String?, after: String?) -> Unit = { _, _, _ -> },
    /** A long press on a folder (T40 P4, NT3–NT5): rename it, make a subfolder, move or delete it. */
    val onFolderLongPress: ((FolderItem) -> Unit)? = null,
    /** Quick capture inside the app (T40 P9, PL1): the sheet the tile and widget open. */
    val onCapture: () -> Unit = {},
    /** Search with every action listed, the web's Commands (FD6), from the overflow menu. */
    val onCommands: () -> Unit = {},
    /** A stopped sync's dot opens what resolves it (T42 on Android, AC12, A651). */
    val onStatus: () -> Unit = {},
    /** Send feedback (T49, D41), last in the overflow menu; none when null. */
    val onFeedback: (() -> Unit)? = null,
    /** A Quick Access note's long press: Remove from Quick Access (T53 item 10). */
    val onQuickAccessRemove: (String) -> Unit = {},
    /** Moves a pinned note to an index in Quick Access (its Move Up and Move Down). */
    val onQuickAccessMove: (id: String, index: Int) -> Unit = { _, _ -> },
    /** A new note at the notebook's top level, from its heading's long press (T53 item 4). */
    val onNotebookNewNote: () -> Unit = onNewNote,
    /** Opens another notebook on this phone, from the drawer (A1604). */
    val onNotebook: (localId: String) -> Unit = {},
    /** The app's first screen, every notebook on this phone (A1604). */
    val onAllNotebooks: () -> Unit = {},
    /** Shows one of the notebook screen's pages, from the drawer, or the notes list on Back (A1608). */
    val onPage: (HomePage) -> Unit = {},
)

/**
 * One row of Quick Access on Home (PEN-370): a bookmark, what it shows ([label], and [detail]
 * under it), the note it opens when it is one ([note]), and the group it sits in ([group]).
 */
@androidx.compose.runtime.Immutable
data class HomeBookmark(
    val bookmark: app.penmoss.engine.settings.Bookmark,
    val label: String,
    val detail: String? = null,
    val note: NoteItem? = null,
    val group: String? = null,
)

/**
 * Every note id Quick Access needs to resolve (PEN-370): pinned notes ([quickAccess]) plus any
 * note referenced by a Note or Heading bookmark, top-level or inside a group, so heading
 * bookmarks resolve their note's title even when the note itself isn't pinned.
 */
fun bookmarkNoteIds(list: List<app.penmoss.engine.settings.Bookmark>, quickAccess: List<String>): List<String> {
    fun idsOf(item: app.penmoss.engine.settings.Bookmark): List<String> = when (item) {
        is app.penmoss.engine.settings.Bookmark.Note -> listOf(item.id)
        is app.penmoss.engine.settings.Bookmark.Heading -> listOf(item.noteId)
        is app.penmoss.engine.settings.Bookmark.Group -> item.items.flatMap(::idsOf)
        else -> emptyList()
    }
    return (quickAccess + list.flatMap(::idsOf)).distinct()
}

/**
 * Quick Access's rows (PEN-370): each bookmark whose note this notebook lists ([notes], the pinned
 * ones Home shows; a trashed note's bookmark stays, unshown, as A946's pins do), each folder it
 * knows ([folders], by id), every heading and search, and every group with its rows.
 */
fun homeBookmarks(list: List<app.penmoss.engine.settings.Bookmark>, notes: List<NoteItem>, folders: Map<String, String>, notebook: String?): List<HomeBookmark> {
    val byId = notes.associateBy { it.id }
    val titles = notes.associate { it.id to it.title }
    fun row(item: app.penmoss.engine.settings.Bookmark, group: String?): HomeBookmark? = when (item) {
        is app.penmoss.engine.settings.Bookmark.Note -> byId[item.id]?.let { HomeBookmark(item, it.title, notebook, it, group) }
        is app.penmoss.engine.settings.Bookmark.Folder -> folders[item.folderId]?.let { HomeBookmark(item, it, notebook, group = group) }
        is app.penmoss.engine.settings.Bookmark.Heading -> titles[item.noteId]?.let { HomeBookmark(item, item.heading, it, group = group) }
        is app.penmoss.engine.settings.Bookmark.Search -> HomeBookmark(item, item.name, item.query.takeIf { it != item.name }, group = group)
        is app.penmoss.engine.settings.Bookmark.Group -> HomeBookmark(item, item.name, group = null)
    }
    return list.flatMap { item ->
        if (item is app.penmoss.engine.settings.Bookmark.Group) listOfNotNull(row(item, null)) + item.items.mapNotNull { row(it, item.id) }
        else listOfNotNull(row(item, null))
    }
}
