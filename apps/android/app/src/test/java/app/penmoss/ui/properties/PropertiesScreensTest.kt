package app.penmoss.ui.properties

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.api.PropertyRow
import app.penmoss.ui.common.PenmossTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** Properties on the phone (PEN-377): the rows, a row's menu, Change Type… and Rename…. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PropertiesScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private val rows = listOf(
        PropertyRow("rating", "number", 1),
        PropertyRow("status", "select", 3, listOf(PropertyOption("Reading", "teal"), PropertyOption("Finished", "moss"))),
    )

    @Test
    fun listsEachPropertyWithItsTypeAndNotesAndOpensItsMenu() {
        val menus = mutableListOf<String>()
        compose.setContent { PenmossTheme { PropertiesScreen(rows, onBack = {}, onMenu = { menus += it.name }) } }
        compose.onNodeWithContentDescription("rating, Number · 1 note").assertIsDisplayed()
        compose.onNodeWithContentDescription("status, Select · 3 notes").assertIsDisplayed()
        // A Select's options under its name.
        compose.onNodeWithText("Reading, Finished").assertIsDisplayed()
        compose.onNodeWithTag("property-status").performClick()
        assertEquals(listOf("status"), menus)
    }

    @Test
    fun saysSoWhenTheNotebookHasNone() {
        compose.setContent { PenmossTheme { PropertiesScreen(emptyList(), onBack = {}, onMenu = {}) } }
        compose.onNodeWithTag("propertiesEmpty").assertTextEquals(NO_PROPERTIES)
    }

    @Test
    fun theMenuOffersEditOptionsOnlyForAChoice() {
        val picked = mutableListOf<String>()
        compose.setContent {
            PenmossTheme {
                PropertyMenuSheet(
                    rows[0],
                    onChangeType = { picked += "type" },
                    onShowNotes = { picked += "notes" },
                    onEditOptions = { picked += "options" },
                    onRename = { picked += "rename" },
                    onDelete = { picked += "delete" },
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithTag("propertyAction-options").assertDoesNotExist()
        compose.onNodeWithTag("propertyAction-rename").performClick()
        assertEquals(listOf("rename"), picked)
    }

    @Test
    fun renameRefusesANameTakenOrReservedAndSendsAGoodOne() {
        val renamed = mutableListOf<String>()
        compose.setContent {
            PenmossTheme {
                RenamePropertyDialog(rows[1], taken = setOf("rating", "status"), onRename = { renamed += it; null }, onDismiss = {})
            }
        }
        val field = compose.onNodeWithTag("propertyRenameField")
        field.performTextClearance()
        field.performTextInput("rating")
        compose.onNodeWithTag("propertyRenameSave").performClick()
        compose.onNodeWithTag("propertyRenameError").assertTextEquals("rating exists already: rename it first, or delete it.")
        field.performTextClearance()
        field.performTextInput("tags")
        compose.onNodeWithTag("propertyRenameSave").performClick()
        compose.onNodeWithTag("propertyRenameError").assertTextEquals("“tags” is one of Penmoss’s own fields, not a property.")
        field.performTextClearance()
        field.performTextInput("stage")
        compose.onNodeWithTag("propertyRenameSave").performClick()
        compose.waitForIdle()
        assertEquals(listOf("stage"), renamed)
    }
}
