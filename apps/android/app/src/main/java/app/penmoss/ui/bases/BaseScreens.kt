package app.penmoss.ui.bases

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.graphics.vector.ImageVector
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
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.roles

/** The sheet or dialog open over a base's screen. */
internal sealed interface BaseSheet {
    data object Actions : BaseSheet
    data object Settings : BaseSheet
    data object RenameBase : BaseSheet
    data object MoveBase : BaseSheet
    data object History : BaseSheet
    data object Filter : BaseSheet
    data class ColumnFilter(val property: String) : BaseSheet
    data object Sort : BaseSheet
    data object Group : BaseSheet
    data object More : BaseSheet
    data object Properties : BaseSheet
    data object Results : BaseSheet
    data object ViewSettings : BaseSheet
    data object NewView : BaseSheet
    data object RenameView : BaseSheet
    data object DeleteView : BaseSheet
    data class Card(val noteId: String) : BaseSheet
    data class Cell(val noteId: String, val property: String) : BaseSheet
    data class Summary(val property: String) : BaseSheet
}

/**
 * A base's screen (PEN-27, PEN-271, B12): its name in the bar with Base Actions, the views as tabs
 * (each with its layout's icon and its name, scrolling when many) with Add View, the view's
 * layout, and the foot bar's Filter, Sort, Group and More, with New Note. It opens from the same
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
    onCopyAgentReference: () -> Unit = {},
    say: (Said) -> Unit = {},
) {
    TrackedScreen("base")
    val note by remember(id) { graph.store.editor.observeNote(id) }.collectAsStateWithLifecycle(initialValue = null)
    val state = rememberBaseScreenState(graph, id, say)
    var sheet by remember { mutableStateOf<BaseSheet?>(null) }
    val reply = state.reply
    val title = Items.noteTitle(reply?.base?.title ?: note?.title.orEmpty())
    BackHandler(enabled = sheet != null) { sheet = null }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("baseTitle")) },
                navigationIcon = { BackButton(onBack) },
                actions = {
                    TipIconButton(Icons.Default.MoreVert, "Base Actions", onClick = trackedClick("base.actions.open") { sheet = BaseSheet.Actions }, modifier = Modifier.testTag("baseActions"))
                },
            )
        },
        bottomBar = { if (reply != null) BaseFootBar(reply, onOpen = { sheet = it }) },
        floatingActionButton = {
            if (reply != null) {
                FloatingActionButton(
                    onClick = trackedClick("base.new-note") { state.newNote(open = onOpenNote) },
                    shape = RectangleShape,
                    modifier = Modifier.testTag("baseNewNote").semantics { contentDescription = "New Note" },
                ) { Icon(Icons.Default.Add, contentDescription = null) }
            }
        },
        modifier = Modifier.testTag("baseScreen"),
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            when {
                reply == null && state.problem != null -> EmptyMessage("Couldn’t read the base: ${state.problem!!.trimEnd('.')}.")
                reply == null -> Box(Modifier.fillMaxSize())
                else -> {
                    ViewTabs(reply, onPick = state::pick, onAdd = { sheet = BaseSheet.NewView })
                    HorizontalDivider()
                    BaseBody(graph, state, reply, onOpenNote, onSheet = { sheet = it })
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
            onSheet = { sheet = it },
            onOpenNote = onOpenNote,
            onTrash = onTrash,
            onCopyAgentReference = onCopyAgentReference,
            say = say,
        )
    }
}

/** The view's layout: a Table, a Board or Cards; a layout Penmoss doesn't show says so. */
@Composable
private fun BaseBody(graph: NotebookGraph, state: BaseScreenState, reply: BaseScreenReply, onOpenNote: (String) -> Unit, onSheet: (BaseSheet) -> Unit) {
    val view = reply.shownView ?: return
    when (view.type) {
        "table" -> BaseTable(state, reply, view, onOpenNote, onSheet)
        "kanban" -> BaseBoard(state, reply, view, onOpenNote, onSheet)
        "cards" -> BaseCards(graph, state, reply, view, onOpenNote)
        else -> EmptyMessage("Penmoss doesn’t show this layout. Obsidian keeps it in the base’s file.")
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

/** The foot bar: Filter (with how many conditions it holds), Sort, Group and More, filling it. */
@Composable
private fun BaseFootBar(reply: BaseScreenReply, onOpen: (BaseSheet) -> Unit) {
    val filters = reply.filters.all.count() + reply.filters.view.count()
    Surface(tonalElevation = 2.dp) {
        Row(
            Modifier.fillMaxWidth().navigationBarsPadding().heightIn(min = 56.dp).testTag("baseFoot").semantics { contentDescription = "View Tools" },
            horizontalArrangement = Arrangement.SpaceEvenly,
        ) {
            FootButton(FilterIcon, if (filters > 0) "Filter · $filters" else "Filter", "base.options.filter", "baseFootFilter") { onOpen(BaseSheet.Filter) }
            FootButton(SortIcon, "Sort", "base.options.sort", "baseFootSort") { onOpen(BaseSheet.Sort) }
            FootButton(GroupIcon, "Group", "base.options.group", "baseFootGroup") { onOpen(BaseSheet.Group) }
            FootButton(MoreIcon, "More", "base.options.open", "baseFootMore") { onOpen(BaseSheet.More) }
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.FootButton(icon: ImageVector, label: String, event: String, tag: String, onClick: () -> Unit) {
    Column(
        Modifier
            .weight(1f)
            .heightIn(min = 56.dp)
            .selectable(selected = false, role = Role.Button, onClick = trackedClick(event, onClick))
            .padding(vertical = 6.dp)
            .testTag(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(icon, contentDescription = null, Modifier.size(20.dp))
        Text(label, style = MaterialTheme.roles.meta, maxLines = 1)
    }
}
