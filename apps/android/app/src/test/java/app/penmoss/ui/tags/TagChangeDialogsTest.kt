package app.penmoss.ui.tags

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.longClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.TagChange
import app.penmoss.engine.api.TagChangeReply
import app.penmoss.engine.notes.TagTree
import app.penmoss.ui.common.PenmossTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** Delete… and Merge Into… on the Tags screen (PEN-216), in the Mac's words, on Robolectric. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TagChangeDialogsTest {
    @get:Rule
    val compose = createComposeRule()

    private val notes = listOf(listOf("garden", "garden/herbs"), listOf("garden/seeds", "shopping"), listOf("tools"))

    @Test
    fun saysWhatADeleteAndAMergeDoAsTheMacDoes() {
        assertEquals(
            "Removes #garden and the 2 tags inside it from 2 notes. The notes stay, and a tag in a note’s text keeps its word, without the #.",
            TagChangeWords.deleteBody("garden", notes),
        )
        assertEquals(
            "Removes #tools from 1 note. The notes stay, and a tag in a note’s text keeps its word, without the #.",
            TagChangeWords.deleteBody("tools", notes),
        )
        assertEquals("Pick the tag to merge #garden into.", TagChangeWords.mergePreview("garden", null, notes, emptyMap()))
        assertEquals(
            "#garden will be merged into #shopping: 1 note retagged, 1 already had #shopping. #shopping has no description, so it takes the one from #garden. #garden is gone.",
            TagChangeWords.mergePreview("garden", "shopping", notes, mapOf("garden" to "The plot.")),
        )
        assertEquals(
            "#tools will be merged into #shopping: 1 note retagged. The description of #shopping is kept. #tools is gone.",
            TagChangeWords.mergePreview("tools", "shopping", notes, mapOf("shopping" to "To buy.")),
        )
        // Not the tag itself, nor those inside it.
        assertEquals(listOf("shopping", "tools"), TagChangeWords.targets(TagTree.build(notes), "garden", "").map { it.tag })
        assertEquals(listOf("tools"), TagChangeWords.targets(TagTree.build(notes), "garden", "#to").map { it.tag })
        // The Mac's toast, word for word.
        assertEquals("Undone: 1 note is as they were.", TagChangeWords.undone(1))
        assertEquals("Undone: 2 notes are as they were.", TagChangeWords.undone(2))
    }

    private fun withStore(test: (NoteStore) -> Unit) {
        val db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        try {
            val store = NoteStore(db, now = { 5_000 })
            runBlocking {
                store.saveChanges(
                    ChangesPage(
                        2,
                        notes = listOf(
                            ChangedNote("a", 1, "Beds", "", 1, tags = listOf("garden", "garden/herbs")),
                            ChangedNote("b", 2, "Shopping", "", 2, tags = listOf("shopping")),
                        ),
                    ),
                )
            }
            test(store)
        } finally {
            db.close()
        }
    }

    private class FakeChanger : TagRenamer {
        val changes = mutableListOf<TagChange>()
        val undos = mutableListOf<String>()
        override suspend fun rename(from: String, to: String, noteIds: List<String>): List<String> = noteIds
        override fun syncNow() = Unit
        override fun syncAfterRename() = Unit
        override suspend fun change(changes: List<TagChange>): TagChangeReply {
            this.changes += changes
            return TagChangeReply(notes = listOf("a"), undo = "1")
        }

        override suspend fun undo(undo: String): TagChangeReply {
            undos += undo
            return TagChangeReply(notes = listOf("a"))
        }
    }

    @Test
    fun deleteAsksNamingWhatGoesThenDeletesWithUndo() = withStore { store ->
        val changer = FakeChanger()
        compose.setContent { PenmossTheme { TagsRoute(store, changer, onBack = {}, onOpenTag = {}, undoFor = 600_000) } }
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("tag-garden").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("tag-garden").performTouchInput { longClick() }
        // The Mac row menu's order: Rename…, Merge Into…, the description, Delete… last.
        compose.onNodeWithTag("tagAction-rename").assertIsDisplayed()
        compose.onNodeWithTag("tagAction-merge").assertTextEquals("Merge Into…")
        compose.onNodeWithTag("tagAction-delete").assertTextEquals("Delete…").performClick()
        compose.onNodeWithText("Delete #garden?").assertIsDisplayed()
        compose.onNodeWithTag("tagDeleteBody").assertTextEquals(
            "Removes #garden and the tag inside it from 1 note. The notes stay, and a tag in a note’s text keeps its word, without the #.",
        )
        compose.onNodeWithTag("tagDeleteConfirm").assertTextEquals("Delete Tag").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Deleted #garden from 1 note.").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf(TagChange("garden", null)), changer.changes)
        // Gone here at once, before any sync.
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("tag-garden").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("Undo").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Undone: 1 note is as they were.").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("1"), changer.undos)
    }

    @Test
    fun mergePicksATagSaysWhatChangesThenMerges() = withStore { store ->
        val changer = FakeChanger()
        compose.setContent { PenmossTheme { TagsRoute(store, changer, onBack = {}, onOpenTag = {}, undoFor = 600_000) } }
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("tag-garden").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("tag-garden").performTouchInput { longClick() }
        compose.onNodeWithTag("tagAction-merge").performClick()
        compose.onNodeWithText("Merge #garden Into…").assertIsDisplayed()
        compose.onNodeWithTag("tagMergeConfirm").assertIsNotEnabled()
        compose.onNodeWithTag("tagMergePreview").assertTextEquals("Pick the tag to merge #garden into.")
        // Not #garden/herbs: it is inside #garden.
        compose.onNodeWithTag("tagMergeTarget-garden/herbs").assertDoesNotExist()
        compose.onNodeWithTag("tagMergeFind").performTextInput("shop")
        compose.onNodeWithTag("tagMergeTarget-shopping").performClick()
        compose.onNodeWithTag("tagMergePreview").assertTextEquals("#garden will be merged into #shopping: 1 note retagged. #garden is gone.")
        compose.onNodeWithTag("tagMergeConfirm").assertTextEquals("Merge Tags").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Merged #garden into #shopping in 1 note.").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf(TagChange("garden", "shopping")), changer.changes)
    }
}
