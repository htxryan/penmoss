package app.penmoss.ui.tasks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import app.penmoss.NotebookGraph
import app.penmoss.analytics.TrackedScreen
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.engine.api.TaskItem
import app.penmoss.ui.RootUi
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.SQUARE
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SegmentLabel
import app.penmoss.ui.common.roles
import app.penmoss.ui.leave
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.debounce

private val STATUS_OPTIONS = listOf(
    "open" to "Open",
    "completed" to "Completed",
    "all" to "All",
)

/** Tasks across notes route (PEN-214): open/completed/all checklist items and checkbox symbols. */
internal fun NavGraphBuilder.taskRoutes(root: RootUi) {
    composable("tasks") { entry ->
        TasksRoute(
            graph = root.graph,
            onBack = { root.nav.leave(entry) },
            onOpenNote = root::openNote,
            onOpenTask = { noteId, heading -> root.openNoteAt(noteId, heading) },
            say = root::say,
            sayUndoable = root::sayUndoable,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class, FlowPreview::class)
@Composable
internal fun TasksRoute(
    graph: NotebookGraph,
    onBack: () -> Unit,
    onOpenNote: (String) -> Unit,
    onOpenTask: (noteId: String, heading: String?) -> Unit,
    say: (Said) -> Unit,
    sayUndoable: (Said, suspend () -> Said?) -> Unit,
) {
    TrackedScreen("tasks")
    val model = viewModel { TasksModel(graph) }
    val sayNow by rememberUpdatedState(say)
    val sayUndoableNow by rememberUpdatedState(sayUndoable)
    LaunchedEffect(model) { model.said.collect { sayNow(it) } }
    LaunchedEffect(model) { model.left.collect { task -> sayUndoableNow(tickedSaid(task)) { model.undo(task) } } }

    LaunchedEffect(model.status, model.query) {
        // Typing asks once it pauses, not for every letter.
        if (model.query.isNotEmpty()) delay(TYPING_PAUSE_MS)
        model.reload()
    }

    LaunchedEffect(graph) {
        graph.store.editor.observeList().debounce(150).collect {
            model.reload()
        }
    }

    val grouped = remember(model.tasks) {
        val map = LinkedHashMap<String, MutableList<TaskItem>>()
        for (task in model.tasks) {
            map.getOrPut(task.noteId) { mutableListOf() }.add(task)
        }
        map.values.toList()
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Tasks", modifier = Modifier.testTag("tasksTitle")) },
                navigationIcon = { BackButton(onBack) },
            )
        },
        modifier = Modifier.testTag("tasksScreen"),
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            TasksFilters(model)
            HorizontalDivider(Modifier.padding(top = 8.dp))
            when {
                !model.loaded -> Spacer(Modifier.fillMaxSize())
                grouped.isEmpty() -> EmptyMessage(noTasks(model.status, model.query.trim()))
                else -> LazyColumn(Modifier.fillMaxSize().testTag("tasksList")) {
                    for (group in grouped) {
                        val first = group.first()
                        item(key = "head-${first.noteId}") {
                            TasksNoteHead(first, group.size) { onOpenNote(first.noteId) }
                        }
                        items(group, key = { "${it.noteId}-${it.index}" }) { task ->
                            TaskRow(task, { model.toggle(task, it) }, Modifier.animateItem()) { onOpenTask(task.noteId, task.heading) }
                        }
                        item(key = "div-${first.noteId}") {
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                        }
                    }
                }
            }
        }
    }
}

/** Which tasks the list shows: Open, Completed or All, and those holding what is typed. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TasksFilters(model: TasksModel) {
    SingleChoiceSegmentedButtonRow(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).testTag("tasksStatus"),
    ) {
        STATUS_OPTIONS.forEachIndexed { index, (value, label) ->
            SegmentedButton(
                selected = model.status == value,
                onClick = trackedClick("tasks.filter.status") { model.status = value },
                shape = SegmentedButtonDefaults.itemShape(index, STATUS_OPTIONS.size, SQUARE),
                icon = {},
                modifier = Modifier.testTag("tasksStatus-$value"),
            ) { SegmentLabel(label) }
        }
    }
    OutlinedTextField(
        value = model.query,
        onValueChange = { model.query = it },
        singleLine = true,
        placeholder = { Text("Filter tasks") },
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).testTag("tasksFilter"),
    )
}

/** Why the list is empty. */
private fun noTasks(status: String, query: String): String = when {
    query.isNotEmpty() -> "No tasks match “$query”."
    status == "open" -> "Every task here is complete."
    status == "completed" -> "Completed tasks appear here once ticked."
    else -> "Checklist items and checkbox symbols in your notes show up here."
}

/** The note its tasks below are in, and how many show. */
@Composable
private fun TasksNoteHead(first: TaskItem, count: Int, onOpen: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = trackedClick("tasks.open-note", onOpen))
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag("tasksGroup-${first.noteId}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        first.noteKey?.takeIf { it.isNotEmpty() }?.let { KeyChip(it) }
        Text(
            Items.noteTitle(first.noteTitle),
            style = MaterialTheme.roles.listHead,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Text(count.toString(), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun TaskRow(task: TaskItem, onToggle: (Boolean) -> Unit, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    Row(
        modifier
            .fillMaxWidth()
            .clickable(
                role = Role.Button,
                onClick = trackedClick("tasks.open", onOpen),
            )
            .padding(start = 8.dp, end = 16.dp, top = 4.dp, bottom = 4.dp)
            .testTag("taskRow-${task.noteId}-${task.index}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(
            checked = task.checked,
            onCheckedChange = trackedToggle("tasks.toggle") { checked ->
                haptics.performHapticFeedback(if (checked) HapticFeedbackType.ToggleOn else HapticFeedbackType.ToggleOff)
                onToggle(checked)
            },
            modifier = Modifier
                .semantics { contentDescription = task.text.ifEmpty { "Untitled task" } }
                .testTag("taskCheck-${task.noteId}-${task.index}"),
        )
        Spacer(Modifier.width(4.dp))
        Column(Modifier.weight(1f)) {
            Text(
                task.text.ifEmpty { "Untitled task" },
                style = MaterialTheme.roles.body.copy(
                    textDecoration = if (task.checked) TextDecoration.LineThrough else TextDecoration.None,
                ),
                color = if (task.checked) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            task.heading?.takeIf { it.isNotEmpty() }?.let { heading ->
                Text(
                    heading,
                    style = MaterialTheme.roles.meta,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** How long typing in the filter pauses before the tasks are asked for again. */
private const val TYPING_PAUSE_MS = 150L
