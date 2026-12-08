package app.penmoss.ui

import app.penmoss.ui.NotebookStack.Shown
import app.penmoss.ui.keys.LauncherAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the app's one activity shows (PEN-293): the notebooks opened in it, and All Notebooks over them. */
class NotebookStackTest {
    private val work = Shown.Notebook("work")
    private val home = Shown.Notebook("home")

    @Test
    fun emptyUntilTheAppDecidesWhereItOpens() {
        val stack = NotebookStack()
        assertNull(stack.top)
        assertNull(stack.front)
        assertFalse(stack.canGoBack)
        assertFalse(stack.back())
    }

    @Test
    fun openingANotebookBringsItToTheTopOnceAndBackReturnsToTheOneBefore() {
        val stack = NotebookStack()
        stack.open("work")
        stack.open("home")
        assertEquals(listOf(work, home), stack.shown.value)
        assertEquals("home", stack.front)
        // Opened again: moved to the top, never twice in the stack.
        stack.open("work")
        assertEquals(listOf(home, work), stack.shown.value)
        assertTrue(stack.back())
        assertEquals(home, stack.top)
        // Back from the only one is the app's to handle (it leaves).
        assertFalse(stack.back())
        assertEquals(listOf(home), stack.shown.value)
    }

    @Test
    fun allNotebooksShowsOverWhatIsOpenAndOpeningANotebookPutsItAway() {
        val stack = NotebookStack()
        stack.open("work")
        stack.openHome()
        assertEquals(listOf(work, Shown.Home), stack.shown.value)
        assertNull(stack.front)
        // Back returns to the notebook under it.
        assertTrue(stack.back())
        assertEquals(work, stack.top)
        // Opening a notebook from it takes it away.
        stack.openHome()
        stack.open("home")
        assertEquals(listOf(work, home), stack.shown.value)
        // The first run: All Notebooks alone, then the notebook it made in its place.
        val first = NotebookStack()
        first.openHome()
        first.open("work")
        assertEquals(listOf(work), first.shown.value)
    }

    @Test
    fun aRemovedNotebookLeavesAndWithNoneLeftAllNotebooksShows() {
        val stack = NotebookStack()
        stack.open("work")
        stack.open("home")
        stack.inbox("home").offer("note-1")
        assertEquals(listOf(home), stack.keepOnly(setOf("work")))
        assertEquals(listOf(work), stack.shown.value)
        // Its inbox went with it: nothing it was waiting for opens later.
        assertNull(stack.inbox("home").note.value)
        assertEquals(listOf(work), stack.keepOnly(emptySet()))
        assertEquals(listOf(Shown.Home), stack.shown.value)
        // Nothing decided yet: nothing to keep.
        assertEquals(emptyList<Shown>(), NotebookStack().keepOnly(emptySet()))
    }

    @Test
    fun eachNotebookHasItsOwnInboxAndTheStackSurvivesTheActivitysRebuild() {
        val stack = NotebookStack()
        stack.open("work")
        stack.openHome()
        stack.inbox("work").offer(LauncherAction.Today)
        assertNull(stack.inbox("home").action.value)
        assertEquals(LauncherAction.Today, stack.inbox("work").action.value)
        val saved = stack.save()
        assertEquals(listOf(work, Shown.Home), NotebookStack.restore(saved).shown.value)
        assertEquals(emptyList<Shown>(), NotebookStack.restore(null).shown.value)
        assertEquals(listOf(work), NotebookStack.restore(listOf("notebook:work", "something else")).shown.value)
    }
}
