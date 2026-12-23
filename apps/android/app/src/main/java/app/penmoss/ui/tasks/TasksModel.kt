package app.penmoss.ui.tasks

import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.TaskItem
import app.penmoss.engine.attempt
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch

/**
 * State holder for the Tasks screen (PEN-214, PEN-412). A ViewModel, so the filter, what was typed
 * and the list are as they were left when a task's note closes ([scope] in tests, else its own).
 */
@Stable
internal class TasksModel(
    private val list: suspend (status: String, query: String?) -> List<TaskItem>,
    private val tick: suspend (task: TaskItem, checked: Boolean) -> Unit,
    scope: CoroutineScope? = null,
) : ViewModel() {
    constructor(graph: NotebookGraph) : this(
        list = { status, query -> graph.api.listTasks(status = status, query = query).tasks },
        tick = { task, checked ->
            graph.api.toggleTask(task.noteId, task.index, checked, task.text)
            graph.sync.requestSync()
        },
    )

    private val work = scope ?: viewModelScope

    var status by mutableStateOf("open")
    var query by mutableStateOf("")
    private var read by mutableStateOf<List<TaskItem>>(emptyList())

    /** The boxes ticked here whose save is still on its way, by note and place: shown as ticked at once. */
    private var ticking by mutableStateOf<Map<Pair<String, Int>, Boolean>>(emptyMap())

    /** The tasks to show. */
    val tasks: List<TaskItem> by derivedStateOf {
        if (ticking.isEmpty()) read else read.map { task -> ticking[task.noteId to task.index]?.let { task.copy(checked = it) } ?: task }
    }
    var loaded by mutableStateOf(false)
        private set

    private val saying = Channel<Said>(Channel.UNLIMITED)

    /** What went wrong, in order, for the screen's snackbar. */
    val said: Flow<Said> = saying.receiveAsFlow()

    suspend fun reload() {
        attempt { list(status, query.trim().ifEmpty { null }) }
            .onSuccess { read = it }
            .onFailure { saying.trySend(Said(it.message ?: "Couldn’t load tasks.", SnackbarTone.Error)) }
        loaded = true
    }

    /** Ticks or clears [task]: the box changes under the finger, and goes back if the save is refused. */
    fun toggle(task: TaskItem, checked: Boolean) {
        val place = task.noteId to task.index
        ticking = ticking + (place to checked)
        work.launch {
            attempt { tick(task, checked) }
                .onSuccess { reload() }
                .onFailure { saying.trySend(Said(it.message ?: "Couldn’t update task.", SnackbarTone.Error)) }
            // Ticked again meanwhile: that one's own answer lets go of it.
            if (ticking[place] == checked) ticking = ticking - place
        }
    }
}
