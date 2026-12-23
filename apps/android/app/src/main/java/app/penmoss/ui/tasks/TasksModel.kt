package app.penmoss.ui.tasks

import android.content.Context
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.DueChoice
import app.penmoss.engine.api.TaskDueReply
import app.penmoss.engine.api.TaskHead
import app.penmoss.engine.api.TaskItem
import app.penmoss.engine.api.TaskListReply
import app.penmoss.engine.attempt
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.note.PanelMemory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch

/** What the list is asked for: [sort] is `note` or `due`, [limit] how many tasks are read. */
internal data class TasksAsk(val status: String, val query: String?, val sort: String, val limit: Int)

/** A due date just changed here: the [task] as it was, and what the notebook answered. */
internal data class Dated(val task: TaskItem, val reply: TaskDueReply)

/** How this phone last sorted the Tasks page (PEN-434), as the web keeps it on its device. */
internal class TasksSortMemory(private val context: Context) {
    private val prefs get() = context.getSharedPreferences(PanelMemory.FILE, Context.MODE_PRIVATE)

    var sort: String
        get() = if (prefs.getString(KEY, null) == BY_DUE) BY_DUE else BY_NOTE
        set(value) = prefs.edit().putString(KEY, value).apply()

    private companion object {
        const val KEY = "tasks.sort"
    }
}

/**
 * State holder for the Tasks screen (PEN-214, PEN-412). A ViewModel, so the filter, what was typed
 * and the list are as they were left when a task's note closes ([scope] in tests, else its own).
 */
@Stable
internal class TasksModel(
    private val list: suspend (TasksAsk) -> TaskListReply,
    private val tick: suspend (task: TaskItem, checked: Boolean) -> Unit,
    private val date: suspend (task: TaskItem, due: String?) -> TaskDueReply = { _, _ -> TaskDueReply() },
    sort: String = BY_NOTE,
    private val keepSort: (String) -> Unit = {},
    scope: CoroutineScope? = null,
) : ViewModel() {
    constructor(graph: NotebookGraph, memory: TasksSortMemory) : this(
        list = { ask -> graph.api.listTasks(status = ask.status, query = ask.query, limit = ask.limit, sort = ask.sort) },
        tick = { task, checked ->
            graph.api.toggleTask(task.noteId, task.index, checked, task.text)
            graph.sync.requestSync()
        },
        date = { task, due -> graph.api.setTaskDue(task.noteId, task.index, due, task.text).also { graph.sync.requestSync() } },
        sort = memory.sort,
        keepSort = { memory.sort = it },
    )

    private val work = scope ?: viewModelScope

    var status by mutableStateOf("open")
    var query by mutableStateOf("")
    var sort by mutableStateOf(sort)
        private set
    private var read by mutableStateOf(TaskListReply())

    /** How many tasks are read: a screenful or more, and more as the list is scrolled ([more]). */
    private var limit = PAGE
    private var asked: TasksAsk? = null

    /** The boxes ticked here whose save is still on its way, by note and place: shown as ticked at once. */
    private var ticking by mutableStateOf<Map<Pair<String, Int>, Boolean>>(emptyMap())

    /** The tasks to show. */
    val tasks: List<TaskItem> by derivedStateOf {
        if (ticking.isEmpty()) read.tasks else read.tasks.map { task -> ticking[task.noteId to task.index]?.let { task.copy(checked = it) } ?: task }
    }

    /** The headings they are under. */
    val heads: List<TaskHead> get() = read.heads

    /** The days the due date sheet offers, and today, in the notebook's time zone. */
    val choices: List<DueChoice> get() = read.choices
    val today: String get() = read.today
    var loaded by mutableStateOf(false)
        private set

    private val saying = Channel<Said>(Channel.UNLIMITED)

    /** What went wrong, in order, for the screen's snackbar. */
    val said: Flow<Said> = saying.receiveAsFlow()

    private val leaving = Channel<TaskItem>(Channel.UNLIMITED)

    /** Each task a tick took out of the list, as it is now: Open and Completed show only their own. */
    val left: Flow<TaskItem> = leaving.receiveAsFlow()

    private val dating = Channel<Dated>(Channel.UNLIMITED)

    /** Each due date changed here, for its Undo. */
    val dated: Flow<Dated> = dating.receiveAsFlow()

    private fun ask() = TasksAsk(status, query.trim().ifEmpty { null }, sort, limit)

    suspend fun reload() {
        // Another list starts at its first tasks; the same one keeps those scrolled to.
        if (asked?.copy(limit = limit) != ask()) limit = PAGE
        val ask = ask()
        asked = ask
        attempt { list(ask) }
            // Asked for another list meanwhile: that one's own answer is on its way.
            .onSuccess { if (ask == ask()) read = it }
            .onFailure { saying.trySend(Said(it.message ?: "Couldn’t load tasks.", SnackbarTone.Error)) }
        loaded = true
    }

    /** Reads the next tasks, as the list is scrolled near its end. */
    suspend fun more() {
        if (!read.truncated || read.tasks.size < limit) return
        limit += PAGE
        reload()
    }

    fun sortBy(value: String) {
        sort = value
        keepSort(value)
    }

    /** Gives [task] the due date [due] (`2026-12-24`), or none. */
    fun setDue(task: TaskItem, due: String?) {
        if (due == task.due) return
        work.launch {
            attempt { date(task, due) }
                .onSuccess { reply ->
                    reload()
                    if (reply.changed) dating.trySend(Dated(task, reply))
                }
                .onFailure { saying.trySend(refused(it)) }
        }
    }

    /** Puts back the due date [dated] took; what to say when it could not be, else null. */
    suspend fun undo(dated: Dated): Said? {
        val now = dated.task.copy(index = dated.reply.index, text = dated.reply.text)
        attempt { date(now, dated.reply.previous) }.onFailure { return refused(it) }
        reload()
        return null
    }

    /** Ticks or clears [task]: the box changes under the finger, and goes back if the save is refused. */
    fun toggle(task: TaskItem, checked: Boolean) {
        val place = task.noteId to task.index
        ticking = ticking + (place to checked)
        work.launch {
            attempt { tick(task, checked) }
                .onSuccess {
                    reload()
                    if (read.tasks.none { it.noteId == task.noteId && it.index == task.index }) leaving.trySend(task.copy(checked = checked))
                }
                .onFailure { saying.trySend(refused(it)) }
            // Ticked again meanwhile: that one's own answer lets go of it.
            if (ticking[place] == checked) ticking = ticking - place
        }
    }

    /** Takes back the tick that made [task] leave; what to say when it could not be, else null: the row is back. */
    suspend fun undo(task: TaskItem): Said? {
        attempt { tick(task, !task.checked) }.onFailure { return refused(it) }
        reload()
        return null
    }

    private fun refused(why: Throwable) = Said(why.message ?: "Couldn’t update task.", SnackbarTone.Error)
}

/** A task's words as its row and its controls say them: its text without its due date. */
internal val TaskItem.shown: String get() = words.trim().ifEmpty { "Untitled task" }

/** [shown] in a snackbar, cut where it is long. */
private val TaskItem.said: String
    get() = shown.let { if (it.length > SAID_TASK_CHARS) it.take(SAID_TASK_CHARS).trimEnd() + "…" else it }

/** What a tick that took [task] out of the list says, in the Mac's words. */
internal fun tickedSaid(task: TaskItem): Said =
    Said("${if (task.checked) "Completed" else "Reopened"} “${task.said}”.", SnackbarTone.Done)

/** What a changed due date says, in the Mac's words. */
internal fun datedSaid(dated: Dated): Said {
    val due = dated.reply.said
    return Said(if (due == null) "“${dated.task.said}” has no due date." else "“${dated.task.said}” is due $due.", SnackbarTone.Done)
}

/** The two ways the page is sorted: each note's tasks together, or by due date. */
internal const val BY_NOTE = "note"
internal const val BY_DUE = "due"

/** How many more tasks are read at a time. */
private const val PAGE = 200

/** The most of a task's words a snackbar shows: about two of its lines. */
private const val SAID_TASK_CHARS = 80
