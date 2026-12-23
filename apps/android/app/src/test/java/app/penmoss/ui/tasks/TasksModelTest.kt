package app.penmoss.ui.tasks

import app.penmoss.engine.api.TaskDueReply
import app.penmoss.engine.api.TaskItem
import app.penmoss.engine.api.TaskListReply
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class TasksModelTest {
    private fun task(index: Int, checked: Boolean = false) = TaskItem(noteId = "n", noteTitle = "Plan", index = index, text = "Task $index", checked = checked)

    private fun listed(tasks: List<TaskItem>, truncated: Boolean = false) = TaskListReply(tasks = tasks, total = tasks.size, truncated = truncated)

    /** The box changes under the finger, not once the save and the list's next read are done. */
    @Test
    fun aTickShowsBeforeItIsSaved() = runTest(UnconfinedTestDispatcher()) {
        var saved = listOf(task(0), task(1))
        val save = CompletableDeferred<Unit>()
        val model = TasksModel(
            list = { listed(saved) },
            tick = { task, checked ->
                save.await()
                saved = saved.map { if (it.index == task.index) it.copy(checked = checked) else it }
            },
            scope = backgroundScope,
        )
        assertFalse(model.loaded)
        model.reload()
        assertTrue(model.loaded)
        model.toggle(model.tasks[0], true)
        assertEquals(listOf(true, false), model.tasks.map { it.checked })
        save.complete(Unit)
        assertEquals(listOf(true, false), model.tasks.map { it.checked })
    }

    @Test
    fun aRefusedTickGoesBackAndSaysWhy() = runTest(UnconfinedTestDispatcher()) {
        val model = TasksModel(
            list = { listed(listOf(task(0))) },
            tick = { _, _ -> error("The task changed on another device.") },
            scope = backgroundScope,
        )
        model.reload()
        model.toggle(model.tasks[0], true)
        assertFalse(model.tasks[0].checked)
        assertEquals("The task changed on another device.", model.said.first().text)
    }

    /** A tick in Open takes the task away, so it is offered back; in All it stays, and nothing is said. */
    @Test
    fun aTickThatTakesATaskAwayCanBeUndone() = runTest(UnconfinedTestDispatcher()) {
        var saved = listOf(task(0), task(1))
        val model = TasksModel(
            list = { ask -> listed(saved.filter { ask.status == "all" || it.checked == (ask.status == "completed") }) },
            tick = { task, checked -> saved = saved.map { if (it.index == task.index) it.copy(checked = checked) else it } },
            scope = backgroundScope,
        )
        val left = mutableListOf<TaskItem>()
        backgroundScope.launch { model.left.collect(left::add) }
        model.reload()
        model.toggle(model.tasks[0], true)
        assertEquals(listOf(1), model.tasks.map { it.index })
        assertEquals("Completed “Task 0”.", tickedSaid(left.single()).text)
        assertNull(model.undo(left.single()))
        assertEquals(listOf(0, 1), model.tasks.map { it.index })
        assertFalse(model.tasks[0].checked)

        model.status = "all"
        model.reload()
        model.toggle(model.tasks[0], true)
        assertEquals(1, left.size)
    }

    @Test
    fun aLongTaskIsCutWhereItIsSaid() {
        val said = tickedSaid(task(0).copy(words = "a".repeat(200))).text
        assertEquals("Reopened “${"a".repeat(80)}…”.", said)
    }

    /** Ticked and cleared again before the first save lands: the box stays as it was left. */
    @Test
    fun theLastOfTwoQuickTicksStands() = runTest(UnconfinedTestDispatcher()) {
        val saves = List(2) { CompletableDeferred<Unit>() }
        var asked = 0
        var saved = false
        val model = TasksModel(
            list = { listed(listOf(task(0, saved))) },
            tick = { _, checked ->
                saves[asked++].await()
                saved = checked
            },
            scope = backgroundScope,
        )
        model.reload()
        model.toggle(model.tasks[0], true)
        model.toggle(model.tasks[0], false)
        saves[0].complete(Unit)
        assertFalse(model.tasks[0].checked)
        saves[1].complete(Unit)
        assertFalse(model.tasks[0].checked)
    }

    /** A due date is saved, the list read again, and Undo gives the task as it is then its old date back. */
    @Test
    fun aDueDateCanBeUndone() = runTest(UnconfinedTestDispatcher()) {
        val asked = mutableListOf<Triple<Int, String, String?>>()
        var reads = 0
        val model = TasksModel(
            list = { reads++; listed(listOf(task(0).copy(text = "Order 📅 2026-12-24", words = "Order", due = "2026-12-24"))) },
            tick = { _, _ -> },
            date = { task, due ->
                asked += Triple(task.index, task.text, due)
                TaskDueReply(changed = true, index = 1, text = "Order", due = due, previous = "2026-12-24", said = due?.let { "tomorrow" })
            },
            scope = backgroundScope,
        )
        val dated = mutableListOf<Dated>()
        backgroundScope.launch { model.dated.collect(dated::add) }
        model.reload()
        // The date it has is no change.
        model.setDue(model.tasks[0], "2026-12-24")
        assertEquals(0, asked.size)
        model.setDue(model.tasks[0], null)
        assertEquals(2, reads)
        assertEquals("“Order” has no due date.", datedSaid(dated.single()).text)
        assertNull(model.undo(dated.single()))
        assertEquals(listOf(Triple(0, "Order 📅 2026-12-24", null), Triple(1, "Order", "2026-12-24")), asked)
        model.setDue(model.tasks[0], "2026-12-25")
        assertEquals("“Order” is due tomorrow.", datedSaid(dated.last()).text)
    }

    /** The list reads on as it is scrolled, keeps what it read when read again, and another list starts over. */
    @Test
    fun moreAreReadOnlyWhenThereAreMore() = runTest(UnconfinedTestDispatcher()) {
        val asks = mutableListOf<TasksAsk>()
        var kept = ""
        var all = 450
        val model = TasksModel(
            list = { ask -> asks += ask; listed(List(minOf(all, ask.limit)) { task(it) }, truncated = all > ask.limit) },
            tick = { _, _ -> },
            keepSort = { kept = it },
            scope = backgroundScope,
        )
        model.more()
        assertEquals(0, asks.size)
        model.reload()
        model.more()
        model.more()
        model.more()
        assertEquals(listOf(200, 400, 600), asks.map { it.limit })
        assertEquals(450, model.tasks.size)
        model.reload()
        assertEquals(600, asks.last().limit)
        model.sortBy(BY_DUE)
        model.reload()
        assertEquals(TasksAsk("open", null, "due", 200), asks.last())
        assertEquals("due", kept)
    }

    /** An answer to a list no longer asked for never takes the place of the one that is. */
    @Test
    fun aLateAnswerIsLetGo() = runTest(UnconfinedTestDispatcher()) {
        val slow = CompletableDeferred<Unit>()
        val model = TasksModel(
            list = { ask ->
                if (ask.status == "open") slow.await()
                listed(listOf(task(if (ask.status == "open") 0 else 1)))
            },
            tick = { _, _ -> },
            scope = backgroundScope,
        )
        backgroundScope.launch { model.reload() }
        model.status = "all"
        model.reload()
        slow.complete(Unit)
        assertEquals(listOf(1), model.tasks.map { it.index })
    }
}
