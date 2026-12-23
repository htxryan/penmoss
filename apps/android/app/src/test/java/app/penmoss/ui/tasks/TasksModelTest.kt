package app.penmoss.ui.tasks

import app.penmoss.engine.api.TaskItem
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

    /** The box changes under the finger, not once the save and the list's next read are done. */
    @Test
    fun aTickShowsBeforeItIsSaved() = runTest(UnconfinedTestDispatcher()) {
        var saved = listOf(task(0), task(1))
        val save = CompletableDeferred<Unit>()
        val model = TasksModel(
            list = { _, _ -> saved },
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
            list = { _, _ -> listOf(task(0)) },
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
            list = { status, _ -> saved.filter { status == "all" || it.checked == (status == "completed") } },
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
        val said = tickedSaid(task(0).copy(text = "a".repeat(200))).text
        assertEquals("Reopened “${"a".repeat(80)}…”.", said)
    }

    /** Ticked and cleared again before the first save lands: the box stays as it was left. */
    @Test
    fun theLastOfTwoQuickTicksStands() = runTest(UnconfinedTestDispatcher()) {
        val saves = List(2) { CompletableDeferred<Unit>() }
        var asked = 0
        var saved = false
        val model = TasksModel(
            list = { _, _ -> listOf(task(0, saved)) },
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
}
