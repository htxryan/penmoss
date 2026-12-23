package app.penmoss.ui.note

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.bridge.CopyFormat
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.open

// The note's ⋮ menu.
/**
 * The note's ⋮ menu (T51, A937), in the web's groups with the phone's own tools: the panel's
 * tabs and Markdown source; the copies (with Copy Agent Reference, T52 item 4); Find in Note, Find and Replace, Fold All, Unfold All and Word Count;
 * Insert Template…, Extract to New Note… and Merge into Note… (PEN-363, PEN-373); then Pin to Quick Access,
 * Set as Homepage (PEN-372), Move to Folder… and Move to Trash, last as on the web (T39 pass 3, A890). Tags are in the
 * Metadata tab and Send Feedback in Home's ⋮ and Settings → About.
 */
@Composable
internal fun NoteMenu(
    open: Boolean,
    onOpen: (Boolean) -> Unit,
    /** The note is open in the editor: the tools, Version History and Move to Trash wait for it. */
    ready: Boolean,
    onPanel: (PanelTab) -> Unit,
    /** Whether the Markdown source shows (View Note then), and showing it or the note. */
    source: Boolean = false,
    onSource: (Boolean) -> Unit = {},
    onCopy: (CopyFormat) -> Unit = {},
    onFind: () -> Unit = {},
    onFindReplace: () -> Unit = {},
    onFoldAll: () -> Unit = {},
    onUnfoldAll: () -> Unit = {},
    onCount: () -> Unit = {},
    /** Whether the note is in Quick Access (T51, A946); none offered when null (a git notebook's note). */
    pinned: Boolean? = null,
    onPin: () -> Unit = {},
    /** Add Heading to Quick Access… (PEN-370): pick one of the note's headings; none when null. */
    onBookmarkHeading: (() -> Unit)? = null,
    canMove: Boolean = true,
    onMove: () -> Unit = {},
    onTrash: () -> Unit = {},
    /** The note's open comment threads (T48), shown beside Comments; null until the page says. */
    openComments: Int? = null,
    /** Copy Agent Reference (T52 item 4), in the copies; none offered when null (no note yet). */
    onCopyAgentReference: (() -> Unit)? = null,
    /** Open in Browser via Relay (PEN-354); hidden when null (no Relay URL configured). */
    onOpenInBrowser: (() -> Unit)? = null,
    /** Set as Homepage (PEN-372); none offered when null. */
    onSetHomepage: (() -> Unit)? = null,
    /** Insert Template… (PEN-363); none offered when null. */
    onInsertTemplate: (() -> Unit)? = null,
    /** Extract to New Note… and Merge into Note… (PEN-373); none offered when null. */
    onExtract: (() -> Unit)? = null,
    onMerge: (() -> Unit)? = null,
) {
    Box {
        TipIconButton(Icons.Default.MoreVert, "Note Actions", onClick = trackedClick("note.actions.open") { onOpen(true) }, modifier = Modifier.testTag("noteMore"))
        DropdownMenu(expanded = open, onDismissRequest = { onOpen(false) }) {
            val close = { onOpen(false) }
            NoteMenuItem("View Metadata", "noteMetadata", true, close, event = "note.menu.metadata") { onPanel(PanelTab.METADATA) }
            DropdownMenuItem(
                text = { Text("Comments") },
                trailingIcon = { if (openComments != null && openComments > 0) Text(openComments.toString()) },
                onClick = trackedClick("note.menu.comments") {
                    onOpen(false)
                    onPanel(PanelTab.COMMENTS)
                },
                modifier = Modifier.testTag("noteComments"),
            )
            NoteMenuItem("Version History", "noteHistory", ready, close, event = "note.menu.history") { onPanel(PanelTab.HISTORY) }
            NoteMenuItem("Local Graph", "noteLocalGraph", true, close, event = "note.menu.local-graph") { onPanel(PanelTab.GRAPH) }
            // Markdown Source, as the web names it, ticked while it shows (a second tap shows the note).
            DropdownMenuItem(
                text = { Text("Markdown Source") },
                enabled = ready,
                trailingIcon = { if (source) Icon(Icons.Default.Check, contentDescription = null) },
                onClick = trackedClick("note.menu.source") {
                    onOpen(false)
                    onSource(!source)
                },
                modifier = Modifier.testTag("noteSource").semantics {
                    role = Role.Checkbox
                    selected = source
                },
            )
            HorizontalDivider()
            NoteMenuItem("Copy Note as Markdown", "noteCopyMarkdown", ready, close, event = "note.menu.copy-markdown") { onCopy(CopyFormat.MARKDOWN) }
            NoteMenuItem("Copy Note as Rich Text", "noteCopyRich", ready, close, event = "note.menu.copy-rich") { onCopy(CopyFormat.RICH) }
            if (onCopyAgentReference != null) {
                NoteMenuItem("Copy Agent Reference", "noteCopyAgentReference", true, close, event = "note.menu.copy-agent-reference", action = onCopyAgentReference)
            }
            HorizontalDivider()
            NoteMenuItem("Find in Note", "noteFind", ready, close, event = "note.menu.find", action = onFind)
            NoteMenuItem("Find and Replace", "noteFindReplace", ready, close, event = "note.menu.find-replace", action = onFindReplace)
            NoteMenuItem("Fold All", "noteFoldAll", ready, close, event = "note.menu.fold-all", action = onFoldAll)
            NoteMenuItem("Unfold All", "noteUnfoldAll", ready, close, event = "note.menu.unfold-all", action = onUnfoldAll)
            NoteMenuItem("Word Count", "noteWordCount", ready, close, event = "note.menu.word-count", action = onCount)
            HorizontalDivider()
            // Templates and Note Composer (PEN-363, PEN-373), as the Mac's Note menu has them.
            if (onInsertTemplate != null) {
                NoteMenuItem("Insert Template…", "noteInsertTemplate", ready && !source, close, event = "note.menu.insert-template", action = onInsertTemplate)
            }
            if (onExtract != null) {
                NoteMenuItem("Extract to New Note…", "noteExtract", ready && !source, close, event = "note.menu.extract", action = onExtract)
            }
            if (onMerge != null) {
                NoteMenuItem("Merge into Note…", "noteMerge", ready, close, event = "note.menu.merge", action = onMerge)
            }
            if (onInsertTemplate != null || onExtract != null || onMerge != null) HorizontalDivider()
            if (pinned != null) {
                NoteMenuItem(
                    if (pinned) "Unpin from Quick Access" else "Pin to Quick Access",
                    "notePin",
                    true,
                    close,
                    event = if (pinned) "note.menu.quick-access.unpin" else "note.menu.quick-access.pin",
                    action = onPin,
                )
            }
            if (onBookmarkHeading != null) {
                NoteMenuItem("Add Heading to Quick Access…", "noteBookmarkHeading", ready, close, event = "note.menu.quick-access.heading", action = onBookmarkHeading)
            }
            if (onSetHomepage != null) {
                NoteMenuItem("Set as Homepage", "noteSetHomepage", true, close, event = "note.menu.set-homepage", action = onSetHomepage)
            }
            if (onOpenInBrowser != null) {
                NoteMenuItem("Open in Browser", "noteOpenInBrowser", true, close, event = "note.menu.open-in-browser", action = onOpenInBrowser)
            }
            NoteMenuItem("Move to Folder…", "noteMove", canMove, close, event = "note.menu.move", action = onMove)
            NoteMenuItem("Move to Trash", "noteTrash", ready, close, event = "note.menu.trash", danger = true, action = onTrash)
        }
    }
}

/** One item of the note's ⋮ menu: it closes the menu, then does [action], counted as [event]. */
@Composable
internal fun NoteMenuItem(
    label: String,
    tag: String,
    enabled: Boolean,
    close: () -> Unit,
    event: String,
    /** In the danger colour, as the Mac's menus have what deletes. */
    danger: Boolean = false,
    action: () -> Unit,
) {
    DropdownMenuItem(
        text = { Text(label) },
        colors = if (danger) MenuDefaults.itemColors(textColor = MaterialTheme.colorScheme.error) else MenuDefaults.itemColors(),
        enabled = enabled,
        onClick = trackedClick(event) {
            close()
            action()
        },
        modifier = Modifier.testTag(tag),
    )
}

/**
 * Add Heading to Quick Access… (PEN-370): the note's headings, one to pick; the Mac adds the
 * heading above the caret, which a phone's keyboard-less reading rarely has.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun HeadingBookmarkSheet(headings: List<String>, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("headingBookmark")
    ModalBottomSheet(onDismissRequest = onDismiss) {
        SheetTitle("Add Heading to Quick Access")
        if (headings.isEmpty()) {
            Text(
                "This note has no headings yet.",
                Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("headingBookmarkNone"),
            )
        }
        LazyColumn(Modifier.testTag("headingBookmarkChoices")) {
            items(headings.size) { index ->
                val heading = headings[index]
                DropdownMenuItem(
                    text = { Text(heading, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    onClick = trackedClick("note.menu.quick-access.heading.pick", tracked.done { onPick(heading) }),
                    modifier = Modifier.testTag("headingBookmark-$index"),
                )
            }
        }
    }
}
