package app.penmoss.ui.common

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.ui.folders.TagSheet
import app.penmoss.ui.tags.TagMenuSheet
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** On a phone on its side, what opens keeps its answers in sight and its last item in reach (A2058). */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w640dp-h320dp-land")
class ShortWindowTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun aLongDialogScrollsBetweenItsTitleAndItsAnswers() {
        compose.setContent {
            PenmossTheme {
                PenmossDialog(title = "A Long One", onDismiss = {}, confirm = { DialogButton("Done", event = "dialog.close", onClick = {}) }) {
                    Column { for (n in 1..40) Text("Line $n") }
                }
            }
        }
        compose.onNodeWithText("A Long One").assertIsDisplayed()
        compose.onNodeWithText("Done").assertIsDisplayed()
        compose.onNodeWithText("Line 40").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Done").assertIsDisplayed()
    }

    /** What is left above the keyboard on a phone on its side: the answers go beside the title. */
    @Test
    fun aFieldAboveTheKeyboardKeepsItsPlaceWithItsAnswers() {
        compose.setContent {
            PenmossTheme {
                PenmossDialog(
                    title = "New Folder",
                    onDismiss = {},
                    modifier = Modifier.heightIn(max = 124.dp),
                    dismiss = { DialogButton("Cancel", event = "dialog.close", onClick = {}) },
                    confirm = { DialogButton("Create", event = "dialog.close", onClick = {}) },
                ) { OutlinedTextField("Garden", {}, Modifier.testTag("field"), label = { Text("Name") }, singleLine = true) }
            }
        }
        for (words in listOf("New Folder", "Cancel", "Create")) compose.onNodeWithText(words).assertIsDisplayed()
        val field = compose.onNodeWithTag("field").assertIsDisplayed().fetchSemanticsNode()
        val shown = with(compose.density) { field.boundsInRoot.height.toDp() }
        assertTrue("room to see what is typed: $shown", shown >= 48.dp)
        val title = compose.onNodeWithText("New Folder").getUnclippedBoundsInRoot()
        assertTrue("Cancel is beside the title", compose.onNodeWithText("Cancel").getUnclippedBoundsInRoot().top < title.bottom)
    }

    @Test
    fun aDialogWithRoomHasItsAnswersUnderItsBody() {
        compose.setContent {
            PenmossTheme {
                PenmossDialog(title = "Delete It?", onDismiss = {}, confirm = { DialogButton("Delete", event = "dialog.close", onClick = {}) }) { Text("It goes.") }
            }
        }
        val body = compose.onNodeWithText("It goes.").getUnclippedBoundsInRoot()
        assertTrue(compose.onNodeWithText("Delete It?").getUnclippedBoundsInRoot().bottom <= body.top)
        assertTrue(compose.onNodeWithText("Delete").getUnclippedBoundsInRoot().top >= body.bottom)
    }

    @Test
    @Config(qualifiers = "w320dp-h640dp")
    fun answersTooWideForOneLineStackWithTheLastOnTop() {
        compose.setContent {
            PenmossTheme {
                PenmossDialog(
                    title = "Change It?",
                    onDismiss = {},
                    dismiss = { DialogButton("Leave Every Note as It Is", event = "dialog.close", onClick = {}, modifier = Modifier.width(180.dp)) },
                    confirm = { DialogButton("Change Every Note Now", event = "dialog.close", onClick = {}, modifier = Modifier.width(180.dp)) },
                ) { Text("In every note.") }
            }
        }
        val leave = compose.onNodeWithText("Leave Every Note as It Is").assertIsDisplayed().getUnclippedBoundsInRoot()
        assertTrue(compose.onNodeWithText("Change Every Note Now").assertIsDisplayed().getUnclippedBoundsInRoot().bottom <= leave.top)
    }

    @Test
    fun aListThatTakesTheRoomLeftKeepsSome() {
        compose.setContent {
            PenmossTheme {
                FillOrScroll(400.dp, Modifier.height(120.dp)) {
                    Text("Above", Modifier.height(100.dp))
                    LazyColumn(Modifier.weight(1f).testTag("list")) { items(40) { Text("Row $it") } }
                }
            }
        }
        compose.onNodeWithText("Row 0").performScrollTo().assertIsDisplayed()
        assertEquals(300f, compose.onNodeWithTag("list").getUnclippedBoundsInRoot().height.value, 1f)
    }

    @Test
    fun aTagsMenuReachesDelete() {
        compose.setContent {
            PenmossTheme { TagMenuSheet("garden", described = true, onRename = {}, onEditDescription = {}, onGenerate = {}, onClear = {}, onDismiss = {}, onMerge = {}, onDelete = {}) }
        }
        compose.onNodeWithTag("tagAction-delete").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun aNotesManyTagsLeaveTheFieldInReach() {
        compose.setContent {
            PenmossTheme { TagSheet((1..40).map { "garden/bed-$it" }, editable = true, known = emptyList(), onAdd = {}, onRemove = {}, onDismiss = {}) }
        }
        compose.onNodeWithTag("tagField").performScrollTo().assertIsDisplayed()
    }
}
