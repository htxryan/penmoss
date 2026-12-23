package app.penmoss.ui.home

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.TrackScroll
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.settings.Bookmark
import app.penmoss.engine.settings.NotebookBadge
import app.penmoss.engine.settings.SidebarLayout
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.LucideAssets
import app.penmoss.ui.common.NotebookBadgeView
import app.penmoss.ui.common.rememberLucideIcons
import app.penmoss.ui.common.roles

/** Quick Access with nothing in it, on its page and in the drawer: how to fill it. */
internal const val NO_QUICK_ACCESS = "No notes yet: a note’s ⋮ → Pin to Quick Access adds it."

/** A notebook on this phone, as the drawer lists it. */
data class DrawerNotebook(val localId: String, val name: String, val badge: NotebookBadge? = null)

/**
 * The notebook screen's drawer (Ryan's Android feedback, 15 Nov 2026; A1604, A1607, A1608):
 * Android's hamburger menu with the Mac sidebar's areas. Its places (Search, Today, Journal,
 * Capture…) left it for the notes list's row of shortcuts, which shows them already (item 16,
 * A1613), so it starts with the sidebar's sections as pages: Quick Access, Recent Notes, and
 * Notebooks, the ones on this phone, each opening its notes list and this one marked while it
 * shows (All Notebooks is Settings', A1614); then Trash, Settings (the bar has no gear) and Send
 * Feedback. A pick closes the drawer, then goes.
 */
@Composable
internal fun HomeDrawerSheet(ui: HomeUi, actions: HomeActions, close: () -> Unit) {
    fun go(action: () -> Unit): () -> Unit = {
        close()
        action()
    }
    ModalDrawerSheet(Modifier.testTag("homeDrawer"), drawerShape = RectangleShape) {
        val scroll = rememberScrollState()
        // How far down the drawer is, as the Mac's sidebar (PEN-175); another notebook's starts again.
        TrackScroll("sidebar", scroll, ui.notebookId)
        Column(Modifier.verticalScroll(scroll).padding(horizontal = 12.dp).testTag("homeDrawerList")) {
            Spacer(Modifier.height(16.dp))
            // The sidebar's sections as pages (item 11, A1608): Quick Access and Recent Notes here,
            // and each notebook's notes list under Notebooks.
            if (ui.layout.quickAccessInDrawer) {
                // Settings → Home → Notes in the Sidebar (Ryan, 18 Nov 2026; A1622): the notes
                // themselves, each one tap away, in place of the Quick Access page.
                Heading(SidebarLayout.NAMES.getValue(SidebarLayout.QUICK_ACCESS))
                if (ui.quickAccess.isEmpty() && ui.bookmarks.isEmpty()) {
                    Text(
                        NO_QUICK_ACCESS,
                        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("drawerQuickAccessNone"),
                        style = MaterialTheme.roles.help,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (ui.bookmarks.isEmpty()) {
                    for (note in ui.quickAccess) {
                        Item(Items.noteTitle(note.title), "file-text", "drawerQuickAccessNote-${note.id}", event = "sidebar.quick-access.note", onClick = go { actions.onOpen(note.id) })
                    }
                } else {
                    DrawerBookmarks(ui.bookmarks) { bookmark -> go { if (bookmark is Bookmark.Note) actions.onOpen(bookmark.id) else actions.onBookmark(bookmark) }() }
                }
            } else {
                Item(SidebarLayout.NAMES.getValue(SidebarLayout.QUICK_ACCESS), "star", "drawerQuickAccess", event = "sidebar.drawer.quick-access", selected = ui.page == HomePage.QUICK_ACCESS, onClick = go { actions.onPage(HomePage.QUICK_ACCESS) })
            }
            Item(SidebarLayout.NAMES.getValue(SidebarLayout.RECENT), "clock", "drawerRecent", event = "sidebar.drawer.recent", selected = ui.page == HomePage.RECENT, onClick = go { actions.onPage(HomePage.RECENT) })
            if (ui.notebooks.isNotEmpty()) {
                Heading(SidebarLayout.NAMES.getValue(SidebarLayout.NOTEBOOKS))
                for (notebook in ui.notebooks) {
                    val here = notebook.localId == ui.notebookId
                    NavigationDrawerItem(
                        label = { Text(notebook.name, maxLines = 1) },
                        selected = here && ui.page == HomePage.NOTES,
                        onClick = trackedClick("sidebar.notebook.open", go { if (here) actions.onPage(HomePage.NOTES) else actions.onNotebook(notebook.localId) }),
                        icon = notebook.badge?.let { badge -> { NotebookBadgeView(badge, notebook.name) } },
                        modifier = Modifier.testTag("drawerNotebook-${notebook.localId}"),
                        // Square, as the app's controls are (SquareControls.kt).
                        shape = RectangleShape,
                    )
                }
            }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            Item("Trash", "trash", "openTrash", event = "sidebar.drawer.trash", onClick = go(actions.onTrash))
            Item("Settings", "settings", "drawerSettings", event = "sidebar.drawer.settings", onClick = go(actions.onSettings))
            actions.onFeedback?.let { Item("Send Feedback", "message-square", "homeFeedback", event = "sidebar.drawer.feedback", onClick = go(it)) }
            Spacer(Modifier.height(12.dp))
        }
    }
}

/**
 * Quick Access's bookmarks of every kind (PEN-370) in the drawer, as on its page: folders, headings
 * and searches with the notes, and groups that open and close where they are.
 */
@Composable
private fun DrawerBookmarks(rows: List<HomeBookmark>, onOpen: (Bookmark) -> Unit) {
    var closed by rememberSaveable { mutableStateOf(emptyList<String>()) }
    for (row in rows) {
        if (row.group != null && row.group in closed) continue
        val bookmark = row.bookmark
        val id = bookmark.id
        Item(
            if (row.note != null) Items.noteTitle(row.note.title) else row.label,
            bookmarkIcon(bookmark, open = id !in closed),
            "drawerQuickAccessNote-$id",
            event = bookmarkEvent(bookmark),
            modifier = Modifier.padding(start = if (row.group != null) 24.dp else 0.dp),
        ) {
            if (bookmark is Bookmark.Group) closed = if (id in closed) closed - id else closed + id else onOpen(bookmark)
        }
    }
}

/** A group's name in the drawer: Quick Access (its notes shown), Notebooks. */
@Composable
private fun Heading(text: String) {
    Text(
        text,
        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics { heading() },
        style = MaterialTheme.roles.listHead,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun Item(label: String, icon: String, tag: String, event: String, selected: Boolean = false, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val glyph = rememberLucideIcons()?.icon(icon)
    NavigationDrawerItem(
        label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        selected = selected,
        onClick = trackedClick(event, onClick),
        icon = { if (glyph != null) Icon(LucideAssets.vector(glyph), contentDescription = null, Modifier.size(22.dp)) else Spacer(Modifier.size(22.dp)) },
        modifier = modifier.testTag(tag),
        shape = RectangleShape,
    )
}
