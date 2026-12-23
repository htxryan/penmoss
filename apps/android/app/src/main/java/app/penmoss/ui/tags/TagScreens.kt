package app.penmoss.ui.tags

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.notes.TagNode
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.ItemIconView
import app.penmoss.ui.common.KeepSelectionShown
import app.penmoss.ui.common.LocalItemIcons
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.NoteList
import app.penmoss.ui.common.PenmossSnackbar
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.underSelectionBar
import app.penmoss.ui.open

/** The rows the tree shows: each node and its depth, children only under an expanded parent. */
internal fun tagRows(tree: List<TagNode>, expanded: Set<String>, depth: Int = 0): List<Pair<TagNode, Int>> =
    tree.flatMap { node ->
        listOf(node to depth) + if (node.tag in expanded) tagRows(node.children, expanded, depth + 1) else emptyList()
    }

/** A description's first line, as the Mac's Tags page shows it until it is chosen. */
internal fun descriptionLine(description: String): String {
    val lines = description.trim().lines()
    return if (lines.size > 1) "${lines.first()} …" else lines.first()
}

/**
 * Tags (T40 P6, TG1; A1677): every tag on the notes this phone holds, nested by `/`, each with
 * how many notes carry it or a tag under it and the first line of what it means, as the Mac's
 * Tags page; offline too. A tap opens its notes (TG2), a long press its menu (Rename…, its
 * description, Generate AI Description), the arrow opens or closes its nested tags, and
 * Generate All… asks before it describes every tag with none. What a change did is said in
 * [snackbar], with Undo, as the Mac's toast.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun TagsScreen(
    /** Every tag; null while the phone's index is still being read. */
    tree: List<TagNode>?,
    onBack: () -> Unit,
    onOpenTag: (String) -> Unit,
    /** A long press: the tag's menu. */
    onMenu: (String) -> Unit,
    /** Where what a rename or description did is said, with its Undo (the Mac's tag toast). */
    snackbar: SnackbarHostState = remember { SnackbarHostState() },
    /** Each described tag's description, by its full path. */
    descriptions: Map<String, String> = emptyMap(),
    /** The tags whose description is being generated now. */
    generating: Set<String> = emptySet(),
    /** Generate All… in the top bar; none offered when null. */
    onGenerateAll: (() -> Unit)? = null,
) {
    var expanded by rememberSaveable { mutableStateOf(listOf<String>()) }
    val haptics = LocalHapticFeedback.current
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) { PenmossSnackbar(it) } },
        topBar = {
            TopAppBar(
                title = { Text("Tags") },
                navigationIcon = { BackButton(onBack) },
                actions = {
                    if (onGenerateAll != null && !tree.isNullOrEmpty()) {
                        TextButton(onClick = trackedClick("tags.generate-all", onGenerateAll), modifier = Modifier.testTag("tagsGenerateAll")) { Text("Generate All…") }
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (tree == null) return@Column
            if (tree.isEmpty()) {
                // The Mac's Tags page's empty state, its heading and line as one (as Trash's, A895).
                EmptyMessage(NO_TAGS, Modifier.testTag("tagsEmpty"))
                return@Column
            }
            LazyColumn(Modifier.fillMaxWidth().testTag("tagTree")) {
                items(tagRows(tree, expanded.toSet()), key = { it.first.tag }) { (node, depth) ->
                    val open = node.tag in expanded
                    val description = descriptions[node.tag]?.takeIf { it.isNotBlank() }
                    val busy = node.tag in generating
                    Row(Modifier.fillMaxWidth().padding(start = (depth * 20).dp), verticalAlignment = Alignment.CenterVertically) {
                        if (node.children.isNotEmpty()) {
                            IconButton(
                                onClick = trackedClick(if (open) "tags.pane.collapse" else "tags.pane.expand") { expanded = if (open) expanded - node.tag else expanded + node.tag },
                                modifier = Modifier.testTag("twisty-${node.tag}"),
                            ) {
                                Icon(
                                    if (open) Icons.Default.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                                    contentDescription = "${if (open) "Collapse" else "Expand"} #${node.tag}",
                                )
                            }
                        } else {
                            Spacer(Modifier.size(48.dp))
                        }
                        Row(
                            Modifier.weight(1f)
                                .combinedClickable(
                                    role = Role.Button,
                                    onClickLabel = "Show Its Notes",
                                    onLongClickLabel = "More Actions",
                                    onLongClick = {
                                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                        onMenu(node.tag)
                                    },
                                    onClick = trackedClick("tags.pane.show") { onOpenTag(node.tag) },
                                )
                                .semantics(mergeDescendants = true) {
                                    contentDescription = "#${node.tag}, ${noteCount(node.count)}" + (description?.let { ", $it" } ?: "")
                                }
                                .padding(end = 16.dp, top = 12.dp, bottom = 12.dp)
                                .testTag("tag-${node.tag}"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                // The tag's own icon in place of its # (PEN-371), as the Mac's Tags page.
                                val tagIcon = LocalItemIcons.current.of("tag", node.tag)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (tagIcon != null) ItemIconView(tagIcon, Modifier.padding(end = 6.dp), size = 18.dp)
                                    Text(if (tagIcon != null) node.name else "#${node.name}", style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                if (busy) {
                                    Text("Generating…", Modifier.testTag("tagGenerating-${node.tag}"), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                } else if (description != null) {
                                    Text(
                                        descriptionLine(description),
                                        Modifier.testTag("tagDescription-${node.tag}"),
                                        style = MaterialTheme.roles.help,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            Spacer(Modifier.width(8.dp))
                            Text("${node.count}", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

/** Tags' empty state: the Mac's Tags page's heading and its line, as one sentence pair. */
internal const val NO_TAGS = "No tags yet. Tag a note with #name in its text, and the tag shows here."

/**
 * A tag's notes (T40 P6, TG2): those tagged with it or a tag under it, newest first, from the
 * phone's own index, offline too. The top bar names the tag; Back is the web's "All notes".
 * [notes] null: still reading.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TaggedNotesScreen(tag: String, notes: List<NoteItem>?, onBack: () -> Unit, onOpen: (String) -> Unit, onNoteLongPress: ((NoteItem) -> Unit)? = null) {
    // Selection mode (A652): a chosen note the tag stops listing is let go (review S2), and the
    // bar under the selection bar is out of TalkBack's reach (review S4).
    if (onNoteLongPress != null && notes != null) KeepSelectionShown(notes)
    Scaffold(
        topBar = {
            TopAppBar(
                modifier = Modifier.underSelectionBar(),
                title = {
                    Column {
                        Text("#$tag", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (notes != null) Text(noteCount(notes.size), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                },
                navigationIcon = { BackButton(onBack) },
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            if (notes == null) return@Box
            if (notes.isEmpty()) EmptyMessage("No notes use this tag.") else NoteList(notes = notes, onOpen = onOpen, onLongPress = onNoteLongPress, selectable = true)
        }
    }
}
