package app.penmoss.ui.common

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.settings.Settings
import app.penmoss.ui.settings.DisplayScreen
import app.penmoss.ui.settings.HomeLayout
import app.penmoss.ui.settings.displayChoices
import app.penmoss.ui.settings.displaySummary
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-70 (A1247): the web and Mac apps' synced "Show Tooltips After" (`tooltip.delay`) has no row
 * on the phone, and a synced value, Never included, changes nothing on Settings → Display. Phones
 * have no hover, and Android times a long press itself (A657).
 */
@RunWith(AndroidJUnit4::class)
class TooltipDelayTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun displayHasNoTooltipRowAndIgnoresTheSyncedDelay() {
        for (value in listOf(JsonPrimitive(500), JsonPrimitive(2000), JsonPrimitive("never"))) {
            val synced = Settings().with("tooltip.delay", value)
            assertEquals(displayChoices(Settings()), displayChoices(synced))
            assertEquals(HomeLayout.of(Settings()), HomeLayout.of(synced))
            assertEquals(displaySummary(Settings()), displaySummary(synced))
        }

        val synced = Settings().with("tooltip.delay", JsonPrimitive("never"))
        compose.setContent {
            PenmossTheme {
                DisplayScreen(displayChoices(synced), enabled = true, onChange = { _, _ -> }, onBack = {}, layout = HomeLayout.of(synced))
            }
        }
        // The whole screen, scrolled-off rows included: Display's own rows are there...
        compose.onNodeWithText("Today", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Recent Notes", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Show Notebook Names", useUnmergedTree = true).assertExists()
        // ...and nothing names the web's tooltip field or its choices.
        assertTrue(compose.onAllNodesWithText("Tooltip", substring = true, ignoreCase = true, useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("Never", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("(Default)", substring = true, useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("Seconds", substring = true, useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
    }
}
