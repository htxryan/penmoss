package app.penmoss.ui.bases

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.TrackedScreen
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.trash.InTrashNotice

/** The sheet or dialog open over a base's screen. */
internal sealed interface BaseSheet {
    data object Actions : BaseSheet
    data object Settings : BaseSheet
    data object RenameBase : BaseSheet
    data object MoveBase : BaseSheet
    data object History : BaseSheet

    /** PEN-311 item 11: the base's Metadata and Comments, as a note's. */
    data object Info : BaseSheet
    data object Comments : BaseSheet
    data object Filter : BaseSheet
    data class ColumnFilter(val property: String) : BaseSheet
    data object Sort : BaseSheet
    data object Group : BaseSheet
    data object Options : BaseSheet
    data object Properties : BaseSheet
    data object Results : BaseSheet
    data object ViewSettings : BaseSheet
    data object NewView : BaseSheet
    data object RenameView : BaseSheet
    data object DeleteView : BaseSheet
    data class Card(val noteId: String) : BaseSheet
    data class Cell(val noteId: String, val property: String) : BaseSheet
    data class Summary(val property: String) : BaseSheet
    data object BulkProperty : BaseSheet
    data class BulkTag(val add: Boolean) : BaseSheet
    data object BulkMove : BaseSheet
    data object BulkMoveLane : BaseSheet
    data object BulkTrash : BaseSheet
}

/**
 * A base's screen (PEN-27, PEN-271, B12, PEN-278): its name in the bar with New Note and Base
 * Actions, the view's stats with Options under it, the views as tabs (each with its layout's icon
 * and its name, scrolling when many) with Add View, and the view's layout. It opens from the same
 * `note/{id}` route as a note, so links, Recent and the back stack treat it as one.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BaseRoute(
    graph: NotebookGraph,
    id: String,
    onBack: () -> Unit,
    onOpenNote: (String) -> Unit = {},
    onTrash: () -> Unit = {},
    onTrashNotes: (List<String>) -> Unit = {},
    onCopyAgentReference: () -> Unit = {},
    say: (Said) -> Unit = {},
    sayUndoable: (Said, suspend () -> Said?) -> Unit = { said, _ -> say(said) },
) {
    TrackedScreen("base")
    val note by remember(id) { graph.store.editor.observeNote(id) }.collectAsStateWithLifecycle(initialValue = null)
    val state = rememberBaseScreenState(graph, id, say, sayUndoable)
    var sheet by remember { mutableStateOf<BaseSheet?>(null) }
    var selected by remember(id) { mutableStateOf<Set<String>>(emptySet()) }
    val reply = state.reply
    val title = Items.noteTitle(reply?.base?.title ?: note?.title.orEmpty())
    LaunchedEffect(state.shown) {
        if (selected.isNotEmpty()) selected = emptySet()
    }
    LaunchedEffect(reply?.rows) {
        val visible = reply?.rows?.mapTo(HashSet()) { it.id }.orEmpty()
        if (selected.any { it !in visible }) selected = selected.filterTo(LinkedHashSet()) { it in visible }
    }
    val toggleSelect = { noteId: String ->
        selected = if (noteId in selected) selected - noteId else selected + noteId
    }
    BackHandler(enabled = sheet != null || selected.isNotEmpty()) {
        if (sheet != null) sheet = null else selected = emptySet()
    }
    Scaffold(
        topBar = {
            if (selected.isNotEmpty() && reply != null) {
                BaseBulkTopBar(
                    count = selected.size,
                    canMoveLane = reply.shownView?.type == "kanban" && reply.laneKind != "fixed" && reply.lanes.orEmpty().size > 1,
                    onClear = { selected = emptySet() },
                    onSheet = { sheet = it },
                )
            } else {
                TopAppBar(
                    title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("baseTitle")) },
                    navigationIcon = { BackButton(onBack) },
                    actions = {
                        if (reply != null) NewNoteButton { state.newNote(open = onOpenNote) }
                        TipIconButton(Icons.Default.MoreVert, "Base Actions", onClick = trackedClick("base.actions.open") { sheet = BaseSheet.Actions }, modifier = Modifier.testTag("baseActions"))
                    },
                )
            }
        },
        modifier = Modifier.testTag("baseScreen"),
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            InTrashNotice(graph, id, "base", say)
            when {
                reply == null && state.problem != null -> EmptyMessage("Couldn’t read the base: ${state.problem!!.trimEnd('.')}.")
                reply == null -> Box(Modifier.fillMaxSize())
                else -> {
                    StatsRow(reply, onOptions = { sheet = BaseSheet.Options })
                    ViewTabs(reply, onPick = state::pick, onAdd = { sheet = BaseSheet.NewView })
                    HorizontalDivider()
                    BaseBody(graph, state, reply, selected, toggleSelect, onOpenNote, onSheet = { sheet = it }, say = say)
                }
            }
        }
    }
    if (reply != null) {
        BaseSheets(
            graph = graph,
            state = state,
            reply = reply,
            sheet = sheet,
            selected = selected,
            onToggleSelect = toggleSelect,
            onClearSelection = { selected = emptySet() },
            onSheet = { sheet = it },
            onOpenNote = onOpenNote,
            onTrash = onTrash,
            onTrashNotes = onTrashNotes,
            onCopyAgentReference = onCopyAgentReference,
            say = say,
            sayUndoable = sayUndoable,
        )
    }
}

/** Contextual top bar while base rows or cards are selected (PEN-352). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BaseBulkTopBar(
    count: Int,
    canMoveLane: Boolean,
    onClear: () -> Unit,
    onSheet: (BaseSheet) -> Unit,
) {
    var more by remember { mutableStateOf(false) }
    TopAppBar(
        modifier = Modifier.testTag("baseBulkBar"),
        navigationIcon = {
            TipIconButton(
                Icons.Default.Close,
                "Clear Selection",
                onClick = trackedClick("base.bulk.clear", onClear),
                modifier = Modifier.testTag("baseBulkClear"),
            )
        },
        title = {
            Text("$count Selected", maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("baseBulkCount"))
        },
        actions = {
            TipIconButton(
                SlidersIcon,
                "Set Property…",
                onClick = trackedClick("base.bulk.property") { onSheet(BaseSheet.BulkProperty) },
                modifier = Modifier.testTag("baseBulkProperty"),
            )
            Box {
                TipIconButton(
                    Icons.Default.MoreVert,
                    "Bulk Actions",
                    onClick = trackedClick("base.bulk.tags") { more = true },
                    modifier = Modifier.testTag("baseBulkMore"),
                )
                DropdownMenu(expanded = more, onDismissRequest = { more = false }) {
                    DropdownMenuItem(
                        text = { Text("Add Tag…") },
                        onClick = trackedClick("base.bulk.tag-add") {
                            more = false
                            onSheet(BaseSheet.BulkTag(add = true))
                        },
                        modifier = Modifier.testTag("baseBulkAddTag"),
                    )
                    DropdownMenuItem(
                        text = { Text("Remove Tag…") },
                        onClick = trackedClick("base.bulk.tag-remove") {
                            more = false
                            onSheet(BaseSheet.BulkTag(add = false))
                        },
                        modifier = Modifier.testTag("baseBulkRemoveTag"),
                    )
                    if (canMoveLane) {
                        DropdownMenuItem(
                            text = { Text("Move to Lane…") },
                            onClick = trackedClick("base.bulk.move-lane") {
                                more = false
                                onSheet(BaseSheet.BulkMoveLane)
                            },
                            modifier = Modifier.testTag("baseBulkMoveLane"),
                        )
                    }
                    DropdownMenuItem(
                        text = { Text("Move to Folder…") },
                        onClick = trackedClick("base.bulk.move") {
                            more = false
                            onSheet(BaseSheet.BulkMove)
                        },
                        modifier = Modifier.testTag("baseBulkMove"),
                    )
                    DropdownMenuItem(
                        text = { Text("Move to Trash", color = MaterialTheme.colorScheme.error) },
                        onClick = trackedClick("base.bulk.trash") {
                            more = false
                            onSheet(BaseSheet.BulkTrash)
                        },
                        modifier = Modifier.testTag("baseBulkTrash"),
                    )
                }
            }
        },
    )
}

/**
 * The view's layout: a Table, a Board, Cards or a List; a plugin's (a Map) in its frame, or what
 * turns it on; a layout nothing here draws says so.
 */
@Composable
private fun BaseBody(
    graph: NotebookGraph,
    state: BaseScreenState,
    reply: BaseScreenReply,
    selected: Set<String>,
    onToggleSelect: (String) -> Unit,
    onOpenNote: (String) -> Unit,
    onSheet: (BaseSheet) -> Unit,
    say: (Said) -> Unit,
) {
    val view = reply.shownView ?: return
    when (view.type) {
        "table" -> BaseTable(state, reply, view, selected, onToggleSelect, onOpenNote, onSheet)
        "kanban" -> BaseBoard(state, reply, view, selected, onToggleSelect, onOpenNote, onSheet)
        "cards" -> BaseCards(graph, state, reply, view, selected, onToggleSelect, onOpenNote)
        "list" -> BaseList(state, reply, view, onOpenNote)
        else -> {
            val choice = state.layouts[view.type]
            val layoutState = state.layoutState
            when {
                choice == null -> EmptyMessage("Penmoss doesn’t show this layout. Obsidian keeps it in the base’s file.")
                !choice.on -> EmptyMessage("Turn on ${choice.plugin.name} in Settings → Plugins to show this view.", Modifier.testTag("baseLayoutOff"))
                layoutState == null -> Box(Modifier.fillMaxSize())
                else -> BasePluginLayout(graph, state, view.id, choice, layoutState, onOpenNote, say)
            }
        }
    }
}

/** The views as tabs, each with its layout's icon and its name, scrolling when many; Add View last. */
@Composable
private fun ViewTabs(reply: BaseScreenReply, onPick: (String) -> Unit, onAdd: () -> Unit) {
    val scroll = rememberScrollState()
    val selected = reply.view.id
    val views = reply.definition.views
    // The shown view's tab stays in sight when it changes.
    LaunchedEffect(selected, views.size) {
        val at = views.indexOfFirst { it.id == selected }
        if (at == views.lastIndex) scroll.animateScrollTo(scroll.maxValue) else if (at == 0) scroll.animateScrollTo(0)
    }
    Row(
        Modifier.fillMaxWidth().horizontalScroll(scroll).padding(horizontal = 8.dp).testTag("baseViews").semantics { contentDescription = "Views" },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (view in views) {
            val on = view.id == selected
            Row(
                Modifier
                    .heightIn(min = 48.dp)
                    .selectable(selected = on, role = Role.Tab, onClick = trackedClick("base.view.pick") { onPick(view.id) })
                    .padding(horizontal = 12.dp)
                    .testTag("baseView-${view.name}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(layoutIcon(view.type), contentDescription = null, Modifier.size(16.dp), tint = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(6.dp))
                Column {
                    Text(view.name, style = MaterialTheme.roles.rowLabel, color = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                    Box(Modifier.height(2.dp).fillMaxWidth().then(if (on) Modifier.padding(top = 0.dp) else Modifier)) {
                        if (on) Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.primary, shape = RectangleShape) {}
                    }
                }
            }
        }
        TipIconButton(Icons.Default.Add, "Add View", onClick = trackedClick("base.view.add", onAdd), modifier = Modifier.testTag("baseAddView"))
    }
}

/** New Note in the app bar (PEN-278): the screen's one filled accent control, square as the Mac's. */
@Composable
private fun NewNoteButton(onClick: () -> Unit) {
    Surface(
        onClick = trackedClick("base.new-note", onClick),
        color = MaterialTheme.colorScheme.primary,
        contentColor = MaterialTheme.colorScheme.onPrimary,
        shape = RectangleShape,
        modifier = Modifier.size(48.dp).testTag("baseNewNote").semantics { contentDescription = "New Note" },
    ) {
        Box(contentAlignment = Alignment.Center) { Icon(Icons.Default.Add, contentDescription = null) }
    }
}

/**
 * The view's stats under the app bar (PEN-278), core's words joined as the Mac joins them, with
 * Options at the row's end: Filter, Sort, Group, Properties, Results and the view's own actions.
 */
@Composable
private fun StatsRow(reply: BaseScreenReply, onOptions: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("baseStatsRow"), verticalAlignment = Alignment.CenterVertically) {
        Text(
            reply.stats.joinToString(" · "),
            style = MaterialTheme.roles.meta,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).padding(horizontal = 16.dp).testTag("baseStats"),
        )
        VerticalDivider(Modifier.height(44.dp), color = MaterialTheme.colorScheme.outlineVariant)
        Row(
            Modifier
                .heightIn(min = 44.dp)
                .selectable(selected = false, role = Role.Button, onClick = trackedClick("base.options.open", onOptions))
                .padding(horizontal = 14.dp)
                .testTag("baseOptions"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(SlidersIcon, contentDescription = null, Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("Options", style = MaterialTheme.roles.rowLabel)
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}
