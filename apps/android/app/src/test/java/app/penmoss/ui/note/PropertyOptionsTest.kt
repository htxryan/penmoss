package app.penmoss.ui.note

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import app.penmoss.data.schemaOf
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.api.PropertySchemaEntry
import app.penmoss.engine.bridge.InfoProperty
import app.penmoss.ui.common.PenmossTheme
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Select and Multi-select on Android (PEN-267, B6), as the Mac has them: the schema's type wins
 * when the value fits, the picker sets, creates and clears, and Edit Options… saves renames,
 * deletes (asked first) and the new order.
 */
@RunWith(RobolectricTestRunner::class)
class PropertyOptionsTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val calls = mutableListOf<String>()

    private val status = PropertySchemaEntry(
        "select",
        listOf(PropertyOption("To Read", "slate"), PropertyOption("Reading", "blue"), PropertyOption("Finished", "moss")),
    )
    private val genres = PropertySchemaEntry("multiselect", listOf(PropertyOption("Fiction", "moss"), PropertyOption("Climate", "teal")))

    private fun show(properties: List<InfoProperty>, schema: Map<String, PropertySchemaEntry>) {
        compose.setContent {
            PenmossTheme {
                PropertiesSection(
                    PropertiesUi(
                        properties = properties,
                        editable = true,
                        known = { emptyList() },
                        onSet = { name, type, input, items -> calls += "set:$name:$type:$input:${items.joinToString(",")}" },
                        onRename = { _, _ -> },
                        onRetype = { name, type -> calls += "retype:$name:$type" },
                        onRemove = { },
                        schema = schema,
                        notebook = "Personal",
                        uses = { mapOf("To Read" to 3, "Reading" to 1) },
                        onCreateOption = { name, value -> calls += "create:$name:$value" },
                        onEditOptions = { name, edit ->
                            calls += "options:$name:${edit.options.joinToString(",") { "${it.value}/${it.colour}" }}" +
                                ":${edit.renames}:${edit.deleted.sorted()}"
                        },
                    ),
                )
            }
        }
    }

    @Test
    fun `the schema's type wins when the value fits it, and an empty one takes it`() {
        val schema = mapOf("status" to status, "rating" to PropertySchemaEntry("number"))
        assertEquals("select", shownType(InfoProperty("status", "text", "Reading"), schema))
        assertEquals("select", shownType(InfoProperty("status", "text", ""), schema))
        // A list doesn't fit a Select: shown as the List it is.
        assertEquals("list", shownType(InfoProperty("status", "list", "", items = listOf("a")), schema))
        assertEquals("multiselect", shownType(InfoProperty("genres", "list", "", items = listOf("a")), mapOf("genres" to genres)))
        assertEquals("text", shownType(InfoProperty("rating", "text", "five"), schema))
        assertEquals("text", shownType(InfoProperty("author", "text", "x"), schema))
    }

    @Test
    fun `a Select picks an option, creates one, and clears`() {
        show(listOf(InfoProperty("status", "text", "To Read")), mapOf("status" to status))
        compose.onNodeWithTag("propertyChip-To Read", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithTag("propertyValue-status").performClick()
        compose.onNodeWithTag("option-Reading").performClick()
        assertEquals("set:status:select:Reading:", calls.last())
        // Closed on the pick; open again to make one.
        compose.onNodeWithTag("propertyValue-status").performClick()
        compose.onNodeWithTag("optionFind").performTextInput("Abandoned")
        compose.onNodeWithTag("optionCreate").performClick()
        assertEquals(listOf("create:status:Abandoned", "set:status:select:Abandoned:"), calls.takeLast(2))
        compose.onNodeWithTag("propertyValue-status").performClick()
        compose.onNodeWithTag("optionClear").performClick()
        assertEquals("set:status:select::", calls.last())
    }

    @Test
    fun `a Multi-select adds and takes out options and stays open`() {
        show(listOf(InfoProperty("genres", "list", "", items = listOf("Fiction"))), mapOf("genres" to genres))
        compose.onNodeWithTag("propertyValue-genres").performClick()
        compose.onNodeWithTag("option-Climate").performClick()
        assertEquals("set:genres:multiselect::Fiction,Climate", calls.last())
        // Still open (the value here doesn't change, as the test's set goes nowhere).
        compose.onNodeWithTag("option-Fiction").performClick()
        assertEquals("set:genres:multiselect::", calls.last())
    }

    @Test
    fun `Edit Options renames, recolours, reorders and deletes after asking, then saves`() {
        show(listOf(InfoProperty("status", "text", "To Read")), mapOf("status" to status))
        compose.onNodeWithTag("propertyName-status").performClick()
        compose.onNodeWithTag("propertyAction-options").performClick()
        compose.onNodeWithText("Every note in Personal with a status uses these options and colours.", substring = true).assertIsDisplayed()
        compose.onNodeWithText("3 notes").assertIsDisplayed()
        compose.onNodeWithTag("editOptionName-1").performTextClearance()
        compose.onNodeWithTag("editOptionName-1").performTextInput("In Progress")
        compose.onNodeWithContentDescription("Move In Progress Up").performClick()
        compose.onNodeWithTag("editOptionColour-0").performClick()
        compose.onNodeWithTag("editOptionSwatch-teal").performClick()
        compose.onNodeWithTag("editOptionDelete-2").performClick()
        compose.onNodeWithText("Delete “Finished”?").assertIsDisplayed()
        compose.onNodeWithTag("editOptionDeleteConfirm").performClick()
        compose.onNodeWithTag("editOptionNew").performTextInput("Abandoned")
        compose.onNodeWithTag("editOptionAdd").performScrollTo().performClick()
        compose.onNodeWithTag("editOptionsSave").performScrollTo().performClick()
        assertEquals("options:status:In Progress/teal,To Read/slate,Abandoned/blue:{Reading=In Progress}:[Finished]", calls.last())
    }

    @Test
    fun `Edit Options won't save two options alike`() {
        val rows = listOf(OptionDraft(0, "To Read", "To Read", "slate"), OptionDraft(1, "to read", "Reading", "blue"))
        assertEquals("There are two options called “to read”.", draftProblem(rows))
        val edit = optionsEdit(status.options, listOf(OptionDraft(0, " ", "To Read", "slate"), OptionDraft(1, "Reading", "Reading", "blue")))
        assertEquals(listOf("Reading"), edit.options.map { it.value })
        assertEquals(setOf("To Read", "Finished"), edit.deleted)
        assertNull(draftProblem(listOf(OptionDraft(0, "A", null, "moss"))))
    }

    @Test
    fun `the stored schema reads each entry, leaving out what isn't one`() {
        val json = Json.parseToJsonElement(
            """{"status":{"type":"select","options":[{"value":"A","colour":"blue"}]},"bad":{"type":"colour"},"n":{"type":"number"}}""",
        ) as JsonObject
        assertEquals(
            mapOf("status" to PropertySchemaEntry("select", listOf(PropertyOption("A", "blue"))), "n" to PropertySchemaEntry("number")),
            schemaOf(json),
        )
    }
}
