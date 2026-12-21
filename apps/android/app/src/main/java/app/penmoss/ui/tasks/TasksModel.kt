package app.penmoss.ui.tasks

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.TaskItem
import app.penmoss.engine.attempt
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** State holder for the Tasks screen (PEN-214, PEN-412). */
@Stable
internal class TasksModel(
    private val graph: NotebookGraph,
    private val scope: CoroutineScope,
    private val say: (Said) -> Unit,
) {
    var status by mutableStateOf("open")
    var query by mutableStateOf("")
    var tasks by mutableStateOf<List<TaskItem>>(emptyList())
        private set
    var loaded by mutableStateOf(false)
        private set

    suspend fun reload() {
        attempt {
            graph.api.listTasks(status = status, query = query.trim().ifEmpty { null }).tasks
        }.onSuccess {
            tasks = it
            loaded = true
        }.onFailure { error ->
            loaded = true
            say(Said(error.message ?: "Couldn’t load tasks.", SnackbarTone.Error))
        }
    }

    fun toggle(task: TaskItem, checked: Boolean) {
        scope.launch {
            attempt {
                graph.api.toggleTask(task.noteId, task.index, checked, task.text)
            }.onSuccess {
                graph.sync.requestSync()
                reload()
            }.onFailure { error ->
                say(Said(error.message ?: "Couldn’t update task.", SnackbarTone.Error))
            }
        }
    }
}
