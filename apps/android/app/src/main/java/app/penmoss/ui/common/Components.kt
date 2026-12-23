package app.penmoss.ui.common

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle

/** Material's folder icon (Apache 2.0); the core icon set has none. */
val FolderIcon: ImageVector by lazy {
    ImageVector.Builder("Folder", 24.dp, 24.dp, 24f, 24f).apply {
        path(fill = SolidColor(Color.Black)) {
            moveTo(10f, 4f)
            horizontalLineTo(4f)
            curveToRelative(-1.1f, 0f, -2f, 0.9f, -2f, 2f)
            verticalLineToRelative(12f)
            curveToRelative(0f, 1.1f, 0.9f, 2f, 2f, 2f)
            horizontalLineToRelative(16f)
            curveToRelative(1.1f, 0f, 2f, -0.9f, 2f, -2f)
            verticalLineTo(8f)
            curveToRelative(0f, -1.1f, -0.9f, -2f, -2f, -2f)
            horizontalLineToRelative(-8f)
            lineToRelative(-2f, -2f)
            close()
        }
    }.build()
}

/** A base's icon (PEN-27): `@penmoss/core/icon-paths`'s `base` line icon, a small table. */
val BaseIcon: ImageVector by lazy { KindIcons.of("base") }

/** A sequential key badge (e.g. `PEN-342`), styled from Material theme tokens. */
@Composable
fun KeyChip(
    key: String,
    modifier: Modifier = Modifier,
    conflict: Boolean = false,
    event: String? = null,
    onClick: (() -> Unit)? = null,
) {
    // Keys show only while the Note Keys plugin is on (PEN-389).
    if (!LocalNoteKeys.current) return
    val bg = if (conflict) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.surfaceVariant
    val fg = if (conflict) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSurfaceVariant
    val stroke = if (conflict) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outlineVariant
    val clickMod = if (onClick != null && event != null) {
        Modifier.clickable(role = Role.Button, onClick = trackedClick(event, onClick))
    } else {
        Modifier
    }
    Text(
        key,
        modifier
            .then(clickMod)
            .background(bg)
            .border(BorderStroke(1.dp, stroke))
            .padding(horizontal = 6.dp, vertical = 2.dp),
        style = MaterialTheme.roles.meta.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium),
        color = fg,
        maxLines = 1,
    )
}

/** A plugin kind's icon, named for TalkBack by its kind (Page), following what the phone knows. */
@Composable
fun KindIcon(kind: String, modifier: Modifier = Modifier) {
    val looks by PluginKinds.looks.collectAsState()
    val look = PluginKinds.look(kind, looks)
    Icon(KindIcons.of(look.icon), contentDescription = look.name, modifier.testTag("kindIcon"), tint = MaterialTheme.colorScheme.primary)
}

/** Whether the notebook's Note Keys plugin is on (PEN-389): off hides every key chip and key menu. */
val LocalNoteKeys = compositionLocalOf { true }

/** Conflicting sequential note keys across the open notebook, observed from Room. */
val LocalKeyConflicts = staticCompositionLocalOf<Set<String>> { emptySet() }

/**
 * One note in a list: title, first line, date. Plain Text, no per-row state. A long press
 * ([onLongPress], T38) offers what can be done with it: in a list that takes part in selection
 * mode ([selectable], with a [LocalNoteSelection]; T42 on Android, A652), it starts selection
 * mode, where a tap adds or takes out the note; elsewhere the list's own long press, never
 * "Select" (#137, A658).
 */
@Composable
fun NoteRowView(
    item: NoteItem,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    onLongPress: ((NoteItem) -> Unit)? = null,
    /** Where a search matched in [NoteItem.excerpt]: shown bold, on two lines so the match is seen (T39). */
    matches: List<IntRange> = emptyList(),
    /** Whether this row's list takes part in selection mode: opted into, never by being in the app (#137). */
    selectable: Boolean = false,
) {
    val haptics = LocalHapticFeedback.current
    // Selection mode (T42 on Android, NT26, A652): only a list that takes part joins it (A658).
    val selection = LocalNoteSelection.current?.takeIf { selectable && onLongPress != null }
    val selecting = selection?.active == true
    val chosen = selecting && selection.contains(item.id)
    Row(
        modifier
            .fillMaxWidth()
            .then(if (chosen) Modifier.background(MaterialTheme.colorScheme.secondaryContainer) else Modifier)
            .then(
                if (selecting) {
                    // A tap adds or takes out the note; TalkBack reads a checkbox with its state.
                    Modifier.toggleable(value = chosen, role = Role.Checkbox, onValueChange = trackedToggle("note-list.select") {
                        haptics.performHapticFeedback(if (it) HapticFeedbackType.ToggleOn else HapticFeedbackType.ToggleOff)
                        selection.toggle(item)
                    })
                } else {
                    Modifier.combinedClickable(
                        role = Role.Button,
                        onClickLabel = "Open",
                        onLongClickLabel = when {
                            onLongPress == null -> null
                            selection != null -> "Select"
                            else -> "Note Actions"
                        },
                        onLongClick = onLongPress?.let { press ->
                            {
                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                press(item)
                            }
                        },
                        onClick = trackedClick("note-list.note") { onOpen(item.id) },
                    )
                },
            )
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (selecting) {
            Checkbox(checked = chosen, onCheckedChange = null, modifier = Modifier.padding(end = 12.dp).testTag("noteChosen:${item.id}"))
        }
        val chosenIcon = LocalItemIcons.current.of("note", item.id)
        if (chosenIcon != null) {
            // The note's own icon (PEN-371), in place of its kind's.
            ItemIconView(chosenIcon, Modifier.padding(end = 12.dp))
        } else if (item.base) {
            // A base's row (PEN-27): its icon says it opens to a table, not a page; TalkBack says "Base".
            Icon(BaseIcon, contentDescription = "Base", Modifier.padding(end = 12.dp).size(20.dp), tint = MaterialTheme.colorScheme.primary)
        } else if (item.kind != null) {
            // A plugin's item (PEN-296): its kind's icon; TalkBack says its kind, "Page".
            KindIcon(item.kind, Modifier.padding(end = 12.dp).size(20.dp))
        }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (item.key != null) {
                    val isConflict = item.key in LocalKeyConflicts.current
                    KeyChip(item.key, Modifier.padding(end = 8.dp).testTag("noteKey:${item.id}"), conflict = isConflict)
                }
                Text(
                    item.title,
                    Modifier.weight(1f),
                    style = MaterialTheme.roles.rowLabel,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (item.date.isNotEmpty()) {
                    Spacer(Modifier.width(12.dp))
                    Text(item.date, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (item.excerpt.isNotEmpty()) {
                val strong = MaterialTheme.colorScheme.onSurface
                val excerpt = remember(item.excerpt, matches, strong) {
                    buildAnnotatedString {
                        append(item.excerpt)
                        for (match in matches) {
                            if (match.first < 0 || match.last >= item.excerpt.length) continue
                            addStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = strong), match.first, match.last + 1)
                        }
                    }
                }
                Text(
                    excerpt,
                    style = MaterialTheme.roles.help,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = if (matches.isEmpty()) 1 else 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
fun FolderRowView(
    item: FolderItem,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    /** A long press on a folder (T40 P4, NT3–NT5): rename it, make a subfolder, move or delete it. */
    onLongPress: ((FolderItem) -> Unit)? = null,
    /**
     * False while notes are chosen (A652, review N2): opening the folder would drop the selection
     * out of sight, so it waits, dimmed, and TalkBack says it is unavailable.
     */
    enabled: Boolean = true,
) {
    val haptics = LocalHapticFeedback.current
    Row(
        modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else DISABLED_ALPHA)
            .combinedClickable(
                enabled = enabled,
                role = Role.Button,
                onClickLabel = "Open Folder",
                onLongClickLabel = if (onLongPress != null) "Folder Actions" else null,
                onLongClick = onLongPress?.let { press ->
                    {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        press(item)
                    }
                },
                onClick = trackedClick("note-list.folder") { onOpen(item.id) },
            )
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // The folder's own icon (PEN-371), in place of the folder.
        val chosenIcon = LocalItemIcons.current.of("folder", item.id)
        if (chosenIcon != null) ItemIconView(chosenIcon) else Icon(FolderIcon, contentDescription = null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
        Text(item.name, Modifier.weight(1f), style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (item.keyPrefix != null) {
            KeyChip(item.keyPrefix, Modifier.testTag("folderKey:${item.id}"))
        }
    }
}

/**
 * Folders, then notes, in one lazy list (A285): rows are keyed by id with a
 * content type per kind, so Compose reuses them while scrolling and composes
 * only those on screen, whether the list holds 50 notes or 5,000.
 */
@Composable
fun NoteList(
    notes: List<NoteItem>,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    folders: List<FolderItem> = emptyList(),
    onFolder: (String) -> Unit = {},
    state: LazyListState = rememberLazyListState(),
    contentPadding: PaddingValues = PaddingValues(),
    header: (LazyListScope.() -> Unit)? = null,
    /** A long press on a note (T38): moving it. */
    onLongPress: ((NoteItem) -> Unit)? = null,
    /** A long press on a folder (T40 P4, NT3–NT5): rename it, make a subfolder, move or delete it. */
    onFolderLongPress: ((FolderItem) -> Unit)? = null,
    /** A heading over the notes (Home's "Recent notes", T39); without one, a divider after the folders. */
    notesTitle: String? = null,
    /**
     * Whether a long press on a note starts selection mode (T42 on Android, A652): Home, a folder,
     * All notes and a tag's notes say so; any other list keeps its own long press (#137, A658).
     */
    selectable: Boolean = false,
) {
    // Folders wait while this list's notes are chosen (A652, review N2).
    val choosing = selectable && onLongPress != null && LocalNoteSelection.current?.active == true
    LazyColumn(modifier.testTag("noteList"), state = state, contentPadding = contentPadding) {
        header?.invoke(this)
        items(folders, key = { "folder:${it.id}" }, contentType = { "folder" }) { folder ->
            FolderRowView(folder, onFolder, Modifier.animateItem(), onLongPress = onFolderLongPress, enabled = !choosing)
        }
        if (notesTitle != null && notes.isNotEmpty()) {
            item(key = "notesTitle", contentType = "title") {
                SectionTitle(notesTitle)
            }
        } else if (folders.isNotEmpty() && notes.isNotEmpty()) {
            item(key = "divider", contentType = "divider") { HorizontalDivider() }
        }
        items(notes, key = { it.id }, contentType = { "note" }) { note ->
            // A note that moves, arrives or goes slides, rather than the rows jumping under the finger.
            NoteRowView(note, onOpen, Modifier.animateItem(), onLongPress = onLongPress, selectable = selectable)
        }
    }
}

/** The mark at the end of a row that opens another screen. */
@Composable
fun RowChevron() = Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        // A heading for TalkBack's headings navigation (T40 P9, PL14, A498).
        modifier.padding(start = 16.dp, end = 16.dp, top = 20.dp, bottom = 4.dp).semantics { heading() },
        style = MaterialTheme.roles.listHead,
        color = MaterialTheme.colorScheme.primary,
    )
}

/**
 * A long-press sheet's or a picker sheet's title over its actions (a note's, a folder's, a tag's;
 * Move to Folder, the tag filter): the group-head role, at most two lines. A sheet whose column
 * pads its content already (Insert and Turn Into, a note's Tags, a theme's colour) passes
 * `padded = false` and its own [modifier].
 */
@Composable
fun SheetTitle(text: String, modifier: Modifier = Modifier, padded: Boolean = true) {
    Text(
        text,
        if (padded) modifier.padding(horizontal = 24.dp, vertical = 8.dp) else modifier,
        style = MaterialTheme.roles.groupHead,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
    )
}

/**
 * One action in a long-press sheet (a note's, a folder's, a tag's): a full-width row of the
 * action's name, tapped to run [onClick], counted as [event] and found by tests as [tag]. A
 * choice among several ([checked] not null, as a property's types) shows a check by the chosen
 * one, as the Mac's menu does. [detail] is said quietly at the row's end, as a day beside "Tomorrow".
 */
@Composable
fun SheetAction(
    text: String,
    tag: String,
    event: String,
    onClick: () -> Unit,
    checked: Boolean? = null,
    /** In the danger colour, as the Mac's menus have what deletes. */
    danger: Boolean = false,
    detail: String? = null,
) {
    if (checked == null) {
        Text(
            text,
            Modifier
                .fillMaxWidth()
                .combinedClickable(role = Role.Button, onClick = trackedClick(event, onClick))
                .padding(horizontal = 24.dp, vertical = 16.dp)
                .testTag(tag),
            style = MaterialTheme.roles.rowLabel,
            color = if (danger) MaterialTheme.colorScheme.error else Color.Unspecified,
        )
        return
    }
    Row(
        Modifier
            .fillMaxWidth()
            .combinedClickable(role = Role.RadioButton, onClick = trackedClick(event, onClick))
            .semantics { selected = checked }
            .padding(horizontal = 24.dp, vertical = 16.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(32.dp)) {
            if (checked) Icon(Icons.Default.Check, contentDescription = null, Modifier.size(20.dp))
        }
        Text(text, Modifier.weight(1f), style = MaterialTheme.roles.rowLabel)
        if (detail != null) Text(detail, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * New in a phone's sheet (PEN-341): the Mac's flyout, as a row that opens its items under it,
 * each with its icon ([SheetIconAction]).
 */
@Composable
fun SheetSubmenu(text: String, tag: String, event: String, content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(
        Modifier
            .fillMaxWidth()
            .combinedClickable(role = Role.Button, onClick = trackedClick(event) { open = !open })
            .padding(horizontal = 24.dp, vertical = 16.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, Modifier.weight(1f), style = MaterialTheme.roles.rowLabel)
        Icon(
            if (open) Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown,
            contentDescription = null,
            Modifier.size(20.dp),
        )
    }
    if (open) Column(Modifier.padding(start = 16.dp)) { content() }
}

/**
 * New in a ⋮ menu (PEN-341): an item that opens its items under it, indented, as the Mac's
 * flyout; each is a [DropdownIconItem].
 */
@Composable
fun DropdownSubmenu(text: String, tag: String, event: String, content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    DropdownMenuItem(
        text = { Text(text) },
        trailingIcon = { Icon(if (open) Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown, contentDescription = null) },
        onClick = trackedClick(event) { open = !open },
        modifier = Modifier.testTag(tag),
    )
    if (open) Column(Modifier.padding(start = 12.dp)) { content() }
}

/** One of New's items in a ⋮ menu (PEN-341): its icon, then its name. */
@Composable
fun DropdownIconItem(icon: ImageVector, text: String, tag: String, event: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(text) },
        leadingIcon = { Icon(icon, contentDescription = null, Modifier.size(20.dp)) },
        onClick = trackedClick(event, onClick),
        modifier = Modifier.testTag(tag),
    )
}

/** The field over a list that narrows it as it is typed: Tags' and Properties'. */
@Composable
fun ListFilterField(value: String, onValue: (String) -> Unit, hint: String, tag: String) {
    OutlinedTextField(
        value = value,
        onValueChange = onValue,
        singleLine = true,
        placeholder = { Text(hint) },
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).testTag(tag),
    )
}

/** One of New's items in a sheet (PEN-341): its icon, then its name. */
@Composable
fun SheetIconAction(icon: ImageVector, text: String, tag: String, event: String, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .combinedClickable(role = Role.Button, onClick = trackedClick(event, onClick))
            .padding(horizontal = 24.dp, vertical = 14.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(text, Modifier.padding(start = 16.dp), style = MaterialTheme.roles.rowLabel)
    }
}

@Composable
fun EmptyMessage(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        // In line with the rows it stands in for.
        modifier.padding(horizontal = 16.dp, vertical = 24.dp),
        style = MaterialTheme.roles.body,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** Material's opacity for content that is unavailable for now. */
private const val DISABLED_ALPHA = 0.38f
