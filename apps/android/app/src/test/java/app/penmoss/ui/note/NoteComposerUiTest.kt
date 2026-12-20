package app.penmoss.ui.note

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.editor.TemplateQuestionsAsk
import app.penmoss.engine.bridge.TemplateQuestion
import app.penmoss.ui.common.PenmossTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** Templates' and Note Composer's dialogs on the phone (PEN-363, PEN-373), in the Mac's words. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NoteComposerUiTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun fillInTemplateAsksEachQuestionWithItsDefaultAndFillInSendsTheAnswers() {
        val answers = mutableListOf<Map<String, String>?>()
        val ask = TemplateQuestionsAsk(3, "Templater", listOf(TemplateQuestion("Who", "Who is it for?", "Ana"), TemplateQuestion("Topic", "Topic", "")))
        compose.setContent { PenmossTheme { TemplateQuestionsDialog(ask, onAnswer = { answers += it }) } }
        compose.onNodeWithText("Fill in Template").assertExists()
        compose.onNodeWithText("Templater asks:").assertExists()
        compose.onNodeWithTag("templateQuestion:Topic").performTextReplacement("Budget")
        compose.onNodeWithTag("templateQuestionsDone").performClick()
        assertEquals(listOf(mapOf("Who" to "Ana", "Topic" to "Budget")), answers)
    }

    @Test
    fun cancelPutsNothingIn() {
        val answers = mutableListOf<Map<String, String>?>()
        val ask = TemplateQuestionsAsk(3, "Templater", listOf(TemplateQuestion("Who", "Who", "")))
        compose.setContent { PenmossTheme { TemplateQuestionsDialog(ask, onAnswer = { answers += it }) } }
        compose.onNodeWithText("Cancel").performClick()
        assertEquals(listOf<Map<String, String>?>(null), answers)
    }

    @Test
    fun mergeAsksWhereTheTextGoesAndMergesAtTheEndUnlessTheStartIsChosen() {
        val merged = mutableListOf<Boolean>()
        compose.setContent { PenmossTheme { MergeDialog("Ideas", "Plans", busy = false, onMerge = { merged += it }, onDismiss = {}) } }
        compose.onNodeWithText("Merge “Ideas” into “Plans”?").assertExists()
        compose.onNodeWithTag("mergeSubmit").performClick()
        compose.onNodeWithTag("mergePlace:start").performClick()
        compose.onNodeWithTag("mergeSubmit").performClick()
        assertEquals(listOf(false, true), merged)
    }
}
