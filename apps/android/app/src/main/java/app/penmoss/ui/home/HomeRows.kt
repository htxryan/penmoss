package app.penmoss.ui.home

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.search.SearchNavCore
import app.penmoss.engine.settings.Bookmark
import app.penmoss.ui.common.Button
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.LocalKeyConflicts
import app.penmoss.ui.common.LucideAssets
import app.penmoss.ui.common.NameField
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.rememberLucideIcons
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.HomeShortcuts
import app.penmoss.ui.settings.SettingsIcons

// Home's rows and notices above the list: Quick Access, the shortcut row, the joke and the notices.
/** Home's dad joke (PEN-10): a heading, in the group-head role the Mac's empty window gives it. */
@Composable
internal fun HomeJoke(joke: String) {
    Text(
        joke,
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 12.dp)
            .testTag("homeJoke")
            .semantics { heading() },
        style = MaterialTheme.roles.groupHead,
        color = MaterialTheme.colorScheme.onSurface,
    )
}

/**
 * A Quick Access note on Home (T51, A946): its title, and its notebook in subtle text under it
 * when Settings → Display says so (T53 item 10). A long press offers Remove from Quick Access, and
 * Move Up and Move Down for its place in the list (the web drags it).
 */
@Composable
internal fun QuickAccessRow(
    note: NoteItem,
    notebook: String?,
    onOpen: (String) -> Unit,
    onRemove: () -> Unit,
    onMoveUp: (() -> Unit)?,
    onMoveDown: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    var menu by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    Box(modifier) {
        Column(
            Modifier
                .fillMaxWidth()
                .combinedClickable(
                    role = Role.Button,
                    onClickLabel = "Open",
                    onLongClickLabel = "Quick Access Actions",
                    onLongClick = {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        menu = true
                    },
                    onClick = trackedClick("sidebar.quick-access.note") { onOpen(note.id) },
                )
                .padding(horizontal = 16.dp, vertical = 10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (note.key != null) {
                    val isConflict = note.key in LocalKeyConflicts.current
                    KeyChip(note.key, Modifier.padding(end = 8.dp), conflict = isConflict)
                }
                Text(note.title, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (notebook != null) {
                Text(
                    notebook,
                    style = MaterialTheme.roles.meta,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag("quickAccessNotebook"),
                )
            }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text("Remove from Quick Access") }, onClick = trackedClick("sidebar.quick-access.remove") { menu = false; onRemove() }, modifier = Modifier.testTag("quickAccessRemove"))
            if (onMoveUp != null) DropdownMenuItem(text = { Text("Move Up") }, onClick = trackedClick("sidebar.quick-access.move-up") { menu = false; onMoveUp() }, modifier = Modifier.testTag("quickAccessMoveUp"))
            if (onMoveDown != null) DropdownMenuItem(text = { Text("Move Down") }, onClick = trackedClick("sidebar.quick-access.move-down") { menu = false; onMoveDown() }, modifier = Modifier.testTag("quickAccessMoveDown"))
        }
    }
}

/**
 * Edits sync kept apart, possibly in the background, where no conflict copy can be made: only
 * the editor page reads Yjs (A306, A323). They wait on the phone until a note is open.
 */
@Composable
internal fun KeptApartNotice(notes: Int) {
    Text(
        "Edits on this phone to ${noteCount(notes)} could not sync: the note was " +
            "restored or deleted elsewhere, or Penmoss refused them. They are kept here and become " +
            "conflict copies the next time you open a note.",
        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("keptApart"),
        style = MaterialTheme.roles.body,
        color = MaterialTheme.colorScheme.error,
    )
}

/**
 * Captures saved offline wait on the phone until sync sends them (A337); those that cannot go
 * as they are open in a list, to copy, try again or discard (A345).
 */
@Composable
internal fun CapturesNotice(waiting: Int, refused: Int, why: String?, onRefused: () -> Unit) {
    if (waiting > 0) {
        Text(
            "${if (waiting == 1) "1 capture is" else "$waiting captures are"} saved on this phone and will be added once it syncs.",
            Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("capturesWaiting"),
            style = MaterialTheme.roles.help,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (why != null) {
            Text(
                why,
                Modifier.padding(horizontal = 16.dp).testTag("capturesWaitingWhy"),
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    if (refused > 0) {
        Text(
            "Penmoss refused ${counted(refused, "capture")}. " +
                "${if (refused == 1) "It is" else "They are"} kept on this phone.",
            Modifier.padding(horizontal = 16.dp, vertical = 4.dp).testTag("capturesRefused"),
            style = MaterialTheme.roles.body,
            color = MaterialTheme.colorScheme.error,
        )
        TextButton(onClick = trackedClick("home.captures-refused.open", onRefused), Modifier.padding(horizontal = 4.dp).testTag("capturesRefusedOpen")) {
            Text(if (refused == 1) "See It" else "See Them")
        }
    }
}

/**
 * Home's shortcuts as one row of icons (T51, A932), the sidebar's: Search, Tags (A1438), Today,
 * This Week, then the phone's own Journal (A1613), Graph, Commands and the phone's
 * Capture, each with its name as a tooltip and content description. They are the drawer's
 * places no longer (A1613): this row is where they are. Settings → Home hides any but Search;
 * hidden, they still run from their keys and Search's actions (A576). More than fit scroll sideways.
 */
@Composable
internal fun HomeShortcutRow(
    shortcuts: HomeShortcuts,
    onSearch: () -> Unit,
    onToday: () -> Unit,
    onThisWeek: () -> Unit,
    onGraph: () -> Unit,
    onCommands: () -> Unit,
    onTags: () -> Unit = {},
    onTasks: () -> Unit = {},
    onJournal: () -> Unit = {},
    onCapture: () -> Unit = {},
    onProperties: () -> Unit = {},
) {
    val lucide = rememberLucideIcons()
    @Composable
    fun Lucide(name: String, label: String, tag: String, onClick: () -> Unit) {
        val glyph = lucide?.icon(name) ?: return
        // untracked: a pass-through; both callers below give it their own trackedClick
        TipIconButton(LucideAssets.vector(glyph, LucideAssets.LINE), label, onClick = onClick, modifier = Modifier.testTag(tag))
    }
    // Six 48dp targets fit a 320dp phone with no gap between them (each icon is 24dp in its 48);
    // with more shown, the row scrolls sideways rather than squeeze them.
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp).testTag("homeShortcuts")) {
        TipIconButton(SettingsIcons.Search, "Search", onClick = trackedClick("home.shortcut.search", onSearch), modifier = Modifier.testTag("homeSearch"))
        if (shortcuts.tags) TipIconButton(SettingsIcons.Tag, "Tags", onClick = trackedClick("home.shortcut.tags", onTags), modifier = Modifier.testTag("homeTagsShortcut"))
        // Lucide's archive, as the Mac's sidebar draws Properties (PEN-377).
        if (shortcuts.properties) Lucide("archive", "Properties", "homeProperties", trackedClick("home.shortcut.properties", onProperties))
        if (shortcuts.tasks) TipIconButton(SettingsIcons.Checklist, "Tasks", onClick = trackedClick("home.shortcut.tasks", onTasks), modifier = Modifier.testTag("homeTasksShortcut"))
        if (shortcuts.today) TipIconButton(SettingsIcons.Today, "Today", onClick = trackedClick("home.shortcut.today", onToday), modifier = Modifier.testTag("homeToday"))
        if (shortcuts.thisWeek) TipIconButton(SettingsIcons.Week, "This Week", onClick = trackedClick("home.shortcut.this-week", onThisWeek), modifier = Modifier.testTag("homeThisWeek"))
        if (shortcuts.journal) Lucide("book-open", "Journal", "homeJournal", trackedClick("home.shortcut.journal", onJournal))
        if (shortcuts.graph) TipIconButton(SettingsIcons.Graph, "Graph", onClick = trackedClick("home.shortcut.graph", onGraph), modifier = Modifier.testTag("homeGraph"))
        if (shortcuts.commands) TipIconButton(SettingsIcons.Command, "Commands", onClick = trackedClick("home.shortcut.commands", onCommands), modifier = Modifier.testTag("homeCommands"))
        if (shortcuts.capture) Lucide("zap", "Capture", "homeCapture", trackedClick("home.shortcut.capture", onCapture))
    }
}

/** One choice in a Quick Access bookmark's long-press menu (PEN-370). */
internal data class BookmarkMenuItem(val label: String, val tag: String, val event: String, val action: () -> Unit)

/** A bookmark's icon, on Home and in the drawer; a group's says whether it is [open]. */
internal fun bookmarkIcon(bookmark: Bookmark, open: Boolean): String = when (bookmark) {
    is Bookmark.Folder -> "folder"
    is Bookmark.Heading -> "heading"
    is Bookmark.Search -> "search"
    is Bookmark.Group -> if (open) "chevron-down" else "chevron-right"
    is Bookmark.Note -> "file-text"
}

/** What a tap on a bookmark counts as (usage analytics). */
internal fun bookmarkEvent(bookmark: Bookmark): String = when (bookmark) {
    is Bookmark.Folder -> "sidebar.quick-access.folder"
    is Bookmark.Heading -> "sidebar.quick-access.heading"
    is Bookmark.Search -> "sidebar.quick-access.search"
    is Bookmark.Group -> "sidebar.quick-access.group.toggle"
    is Bookmark.Note -> "sidebar.quick-access.note"
}

/**
 * A Quick Access bookmark on Home that is not a note (PEN-370): a folder, a heading, a saved
 * search, or a group (its bookmarks under it, one step in, unless it is closed). A long press
 * offers [menu]: Rename…, the groups to move it to, Remove from Quick Access, Move Up and Move Down.
 */
@Composable
internal fun BookmarkRow(
    row: HomeBookmark,
    onOpen: () -> Unit,
    menu: List<BookmarkMenuItem>,
    modifier: Modifier = Modifier,
    /** A group's: whether its bookmarks show, and how many it holds. */
    open: Boolean = true,
    count: Int = 0,
) {
    var showing by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    val lucide = rememberLucideIcons()
    val bookmark = row.bookmark
    val group = bookmark is Bookmark.Group
    val icon = bookmarkIcon(bookmark, open)
    val clickId = bookmarkEvent(bookmark)
    Box(modifier) {
        Row(
            Modifier
                .fillMaxWidth()
                .combinedClickable(
                    role = Role.Button,
                    onClickLabel = if (group) (if (open) "Close" else "Open") else "Open",
                    onLongClickLabel = "Quick Access Actions",
                    onLongClick = {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        showing = true
                    },
                    onClick = trackedClick(clickId, onOpen),
                )
                .padding(start = if (row.group != null) 40.dp else 16.dp, end = 16.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val glyph = lucide?.icon(icon)
            if (glyph != null) {
                Icon(
                    LucideAssets.vector(glyph),
                    contentDescription = null,
                    modifier = Modifier.padding(end = 12.dp).size(18.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Column(Modifier.weight(1f)) {
                Text(row.label, style = MaterialTheme.roles.rowLabel, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (row.detail != null) {
                    Text(
                        row.detail,
                        style = MaterialTheme.roles.meta,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag("quickAccessDetail"),
                    )
                }
            }
            if (group) Text(count.toString(), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        DropdownMenu(expanded = showing, onDismissRequest = { showing = false }) {
            for (item in menu) {
                DropdownMenuItem(
                    text = { Text(item.label) },
                    onClick = trackedClick(item.event) {
                        showing = false
                        item.action()
                    },
                    modifier = Modifier.testTag(item.tag),
                )
            }
        }
    }
}

/** Rename… for a group or a saved search in Quick Access (PEN-370). */
@Composable
internal fun BookmarkRenameDialog(current: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    val tracked = rememberTrackedDialog("quickAccessRename")
    var text by remember { mutableStateOf(current) }
    val ok = text.isNotBlank()
    val save = { if (ok) tracked.done { onDismiss(); onSave(text.trim()) }() }
    PenmossDialog(
        title = "Rename",
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        confirm = { DialogButton("Save", event = "sidebar.quick-access.rename.save", onClick = save, enabled = ok, modifier = Modifier.testTag("quickAccessRenameSave")) },
        dismiss = { DialogButton("Cancel", event = "sidebar.quick-access.rename.cancel", onClick = onDismiss) },
    ) {
        NameField(
            value = text,
            onValueChange = { text = it.replace("\n", " ").take(SearchNavCore.MAX_BOOKMARK_NAME) },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { save() }),
            modifier = Modifier.fillMaxWidth().testTag("quickAccessRenameField").typedLength("quickAccessRename", "name", text),
        )
    }
}
