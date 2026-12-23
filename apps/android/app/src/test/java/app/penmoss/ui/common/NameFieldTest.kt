package app.penmoss.ui.common

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** The app's fields: the name a dialog asks for is ready to type over, and any text starts on its own side. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NameFieldTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun typingReplacesTheNameItOpensWithThenAddsToIt() {
        var name by mutableStateOf("Garden")
        compose.setContent { PenmossTheme { NameField(name, { name = it.replace("\n", " ") }, Modifier.testTag("name")) } }
        compose.onNodeWithTag("name").assertIsFocused()
        compose.onNodeWithTag("name").performTextInput("Orchard")
        compose.runOnIdle { assertEquals("Orchard", name) }
        compose.onNodeWithTag("name").performTextInput(" Plan")
        compose.runOnIdle { assertEquals("Orchard Plan", name) }
    }

    /** Hebrew and Arabic start at the right on a phone in English, and English at the left (A2034). */
    @Test
    fun whatIsTypedStartsOnTheSideItIsReadFrom() {
        var text by mutableStateOf("Garden")
        compose.setContent { PenmossTheme { OutlinedTextField(text, { text = it }, Modifier.testTag("field")) } }
        fun direction(): ResolvedTextDirection {
            val laid = mutableListOf<TextLayoutResult>()
            compose.onNodeWithTag("field").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(laid) }
            return laid.single().getParagraphDirection(0)
        }
        assertEquals(ResolvedTextDirection.Ltr, direction())
        compose.runOnIdle { text = "רשימת קניות" }
        compose.waitForIdle()
        assertEquals(ResolvedTextDirection.Rtl, direction())
    }
}
