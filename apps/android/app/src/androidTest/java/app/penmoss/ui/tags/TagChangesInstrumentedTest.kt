package app.penmoss.ui.tags

import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.analytics.OnScreen
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.TagChange
import app.penmoss.engine.api.TagChangeReply
import app.penmoss.proof.ProofShot
import app.penmoss.ui.common.PenmossTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-216's Android proof: a tag's long press offers Merge Into… and Delete… as the Mac's row
 * menu does; Delete… asks first, naming what goes, and says what it did with Undo; Merge Into…
 * picks the tag to merge into and says what changes before it does. Run with
 * `task proof:android -- app.penmoss.ui.tags.TagChangesInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class TagChangesInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @Test
    fun deleteAsksNamingWhatGoesThenSaysItWithUndo() {
        Phone().use { phone ->
            ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
                phone.show(scenario)
                val screen = OnScreen(scenario)
                longPress(screen, "tag-garden")
                // The Mac's row menu: Rename…, Merge Into…, the description, Delete… last.
                val actions = listOf("Rename…", "Merge Into…", "Add Description…", "Generate AI Description", "Delete…")
                val tops = actions.map { action ->
                    val bounds = android.graphics.Rect()
                    screen.dialogText(action).getBoundsInScreen(bounds)
                    bounds.top
                }
                assertEquals(tops.sorted(), tops)
                screen.dialogTap("Delete…")
                screen.dialogText("Delete #garden?")
                screen.dialogText("Removes #garden and the tag inside it from 2 notes. The notes stay, and a tag in a note’s text keeps its word, without the #.")
                SystemClock.sleep(1_000)
                ProofShot.take()
                screen.dialogTap("Delete Tag")
                screen.text("Deleted #garden from 2 notes.")
                screen.text("Undo")
                assertEquals(listOf(TagChange("garden", null)), phone.changer.changes)
                SystemClock.sleep(2_000)
                ProofShot.take()
            }
        }
    }

    @Test
    fun mergeIntoPicksATagAndSaysWhatChanges() {
        Phone().use { phone ->
            ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
                phone.show(scenario)
                val screen = OnScreen(scenario)
                longPress(screen, "tag-garden")
                screen.dialogTap("Merge Into…")
                screen.dialogText("Merge #garden Into…")
                screen.dialogText("Pick the tag to merge #garden into.")
                screen.dialogTap("#summer")
                screen.dialogText("#garden will be merged into #summer: 1 note retagged, 1 already had #summer. #garden is gone.")
                SystemClock.sleep(1_000)
                ProofShot.take()
                screen.dialogTap("Merge Tags")
                screen.text("Merged #garden into #summer in 2 notes.")
                assertEquals(listOf(TagChange("garden", "summer")), phone.changer.changes)
                SystemClock.sleep(2_000)
                ProofShot.take()
            }
        }
    }

    /** Runs [tag]'s long press, as a finger held on it. */
    private fun longPress(screen: OnScreen, tag: String) {
        val node = screen.tagged(tag)
        var ok = false
        instrumentation.runOnMainSync { ok = node.config.getOrNull(SemanticsActions.OnLongClick)?.action?.invoke() == true }
        assertTrue("no long press on [$tag]", ok)
        instrumentation.waitForIdleSync()
    }

    /** The notebook's page as Tags' route asks it: what it was asked to change. */
    private class FakeChanger : TagRenamer {
        val changes = mutableListOf<TagChange>()

        override suspend fun rename(from: String, to: String, noteIds: List<String>) = noteIds

        override fun syncNow() = Unit

        override fun syncAfterRename() = Unit

        override suspend fun change(changes: List<TagChange>): TagChangeReply {
            this.changes += changes
            return TagChangeReply(notes = listOf("a", "b"), undo = "1")
        }

        override suspend fun undo(undo: String) = TagChangeReply(notes = listOf("a", "b"))
    }

    /** A phone's notes in memory, tagged, and Tags' route over them. */
    private inner class Phone : AutoCloseable {
        val db = PenmossDatabase.inMemory(instrumentation.targetContext)
        val store = NoteStore(db)
        val changer = FakeChanger()

        init {
            runBlocking {
                store.saveChanges(
                    ChangesPage(
                        2,
                        notes = listOf(
                            ChangedNote("a", 1, "Beds", "", 1, tags = listOf("garden", "summer")),
                            ChangedNote("b", 2, "Seeds", "", 2, tags = listOf("garden/seeds")),
                        ),
                    ),
                )
            }
        }

        fun show(scenario: ActivityScenario<ComponentActivity>) = scenario.onActivity { activity ->
            activity.setContent { PenmossTheme { TagsRoute(store, changer, onBack = {}, onOpenTag = {}, describer = null, undoFor = 120_000) } }
        }

        override fun close() = db.close()
    }
}
