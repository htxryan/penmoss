package app.penmoss.ui.note

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import app.penmoss.engine.api.PropertyName
import app.penmoss.engine.bridge.InfoProperty
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.rememberTypedText
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The Metadata sheet's Properties on Android (PEN-208 T3), as the Mac's section (A1758): each
 * type's control in order, the name's sheet, a lossy type change asked about first, and Add
 * Property… with the names other notes use, refusing what core refuses.
 */
@RunWith(RobolectricTestRunner::class)
class PropertiesTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val calls = mutableListOf<String>()

    private val properties = listOf(
        InfoProperty("author", "text", "Richard Powers", lossy = listOf("number", "checkbox", "date", "datetime")),
        InfoProperty("rating", "number", "4.5", lossy = listOf("checkbox", "date", "datetime")),
        InfoProperty("finished", "checkbox", "true"),
        InfoProperty("started", "date", "2026-11-30"),
        InfoProperty("shelves", "list", "", items = listOf("fiction", "trees")),
        InfoProperty("shop", "other", "{\"name\":\"Daunt\"}"),
    )

    private fun show(list: List<InfoProperty> = properties) {
        compose.setContent {
            PenmossTheme {
                PropertiesSection(
                    PropertiesUi(
                        properties = list,
                        editable = true,
                        known = { listOf(PropertyName("rating", "number", 3), PropertyName("status", "text", 2)) },
                        onSet = { name, type, input, items -> calls += "set:$name:$type:$input:${items.joinToString(",")}" },
                        onRename = { from, to -> calls += "rename:$from:$to" },
                        onRetype = { name, type -> calls += "retype:$name:$type" },
                        onRemove = { name -> calls += "remove:$name" },
                    ),
                )
            }
        }
    }

    @Test
    fun showsEachPropertyWithItsTypesControl() {
        show()
        compose.onNodeWithText("Properties").assertExists()
        compose.onNodeWithTag("propertyValue-author").assertExists()
        compose.onNodeWithText("Richard Powers").assertExists()
        compose.onNodeWithTag("propertyValue-finished").assertIsOn()
        compose.onNodeWithText("2026-11-30").assertExists()
        compose.onNodeWithTag("propertyItem-fiction").assertExists()
        compose.onNodeWithText("{\"name\":\"Daunt\"}").assertExists()
        // A tap on a list's item removes it; a checkbox saves true or false.
        compose.onNodeWithTag("propertyItem-fiction").performClick()
        compose.onNodeWithTag("propertyValue-finished").performClick()
        assertEquals(listOf("set:shelves:list::trees", "set:finished:checkbox:false:"), calls)
    }

    @Test
    fun theNamesSheetRenamesRetypesAndRemoves() {
        show()
        compose.onNodeWithTag("propertyName-rating").performClick()
        compose.onNodeWithTag("propertyMenu").assertExists()
        // A change that keeps the value just happens.
        compose.onNodeWithTag("propertyType-text").performClick()
        // One that loses it asks first, naming it; Cancel keeps it.
        compose.onNodeWithTag("propertyName-author").performClick()
        compose.onNodeWithTag("propertyType-number").performClick()
        compose.onNodeWithText("Change “author” to Number?").assertExists()
        compose.onNodeWithText("Its value, “Richard Powers”, can’t be kept as number and will be cleared.").assertExists()
        compose.onNodeWithTag("propertyRetypeCancel").performClick()
        compose.onNodeWithTag("propertyName-author").performClick()
        compose.onNodeWithTag("propertyType-number").performClick()
        compose.onNodeWithTag("propertyRetypeConfirm").performClick()
        compose.onNodeWithTag("propertyName-started").performClick()
        compose.onNodeWithTag("propertyAction-rename").performClick()
        compose.onNodeWithTag("propertyFormName").performTextClearance()
        compose.onNodeWithTag("propertyFormName").performTextInput("started-on")
        compose.onNodeWithTag("propertyFormSubmit").performClick()
        compose.onNodeWithTag("propertyName-finished").performClick()
        compose.onNodeWithTag("propertyAction-remove").performScrollTo().performClick()
        // It has a value: asked first, naming it.
        compose.onNodeWithText("Remove “finished”?").assertExists()
        compose.onNodeWithText("Its value, “true”, goes with it.").assertExists()
        compose.onNodeWithTag("propertyRemoveConfirm").performClick()
        assertEquals(
            listOf("retype:rating:text", "retype:author:number", "rename:started:started-on", "remove:finished"),
            calls,
        )
    }

    /** A sync while someone types never takes their words, and closing the sheet saves them (A2034). */
    @Test
    fun whatIsTypedOutlivesANewValueAndTheSheet() {
        var saved by mutableStateOf("Richard Powers")
        var open by mutableStateOf(true)
        compose.setContent {
            PenmossTheme {
                if (open) {
                    val draft = rememberTypedText("author", saved) { calls += it }
                    OutlinedTextField(draft.text, draft::type, Modifier.testTag("field"))
                }
            }
        }
        // Nobody is typing: the new value shows.
        compose.runOnIdle { saved = "R. Powers" }
        compose.onNodeWithTag("field").assertTextEquals("R. Powers")
        compose.onNodeWithTag("field").performTextReplacement("Ursula")
        compose.runOnIdle { saved = "Someone Else" }
        compose.onNodeWithTag("field").assertTextEquals("Ursula")
        compose.runOnIdle { open = false }
        compose.waitForIdle()
        assertEquals(listOf("Ursula"), calls)
    }

    /** A number half typed: the engine says why, and the field shows the number the note still has (A2042). */
    @Test
    fun aHalfTypedNumberGoesBackToTheSavedOne() {
        show(properties)
        compose.onNodeWithTag("propertyValue-rating").performTextReplacement("5e")
        compose.onNodeWithTag("propertyValue-rating").performImeAction()
        compose.onNodeWithTag("propertyValue-rating").assertTextEquals("4.5")
        assertEquals(listOf("set:rating:number:5e:"), calls)
    }

    @Test
    fun addPropertySuggestsOtherNotesNamesAndRefusesPenmossOwn() {
        show(properties.take(1))
        compose.onNodeWithTag("propertyAdd").performClick()
        // Suggested: the names other notes use that this one lacks.
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("propertySuggestion-rating").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("propertySuggestion-status").assertExists()
        compose.onNodeWithTag("propertyFormName").performTextInput("title")
        compose.onNodeWithTag("propertyFormSubmit").performClick()
        compose.onNodeWithText("“title” is one of Penmoss’s own fields, not a property.").assertExists()
        compose.onNodeWithTag("propertyFormName").performTextClearance()
        // Choosing one brings its type.
        compose.onNodeWithTag("propertySuggestion-rating").performClick()
        compose.onNodeWithTag("propertyFormType").assertExists()
        compose.onNodeWithText("Number").assertExists()
        compose.onNodeWithTag("propertyFormSubmit").performClick()
        assertEquals(listOf("set:rating:number::"), calls)
    }
}
