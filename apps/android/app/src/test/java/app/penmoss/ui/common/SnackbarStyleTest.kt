package app.penmoss.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

/**
 * PEN-63: every snackbar is the web's toast, a square card on the theme's raised surface with its
 * border and text colour, led by its tone's glyph, centred at the bottom and only as wide as its
 * text (up to 380 dp), light and dark, its action in the accent.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SnackbarStyleTest {
    @get:Rule
    val compose = createComposeRule()

    private class Shown(val message: String, val tone: SnackbarTone, val action: String?, val dark: Boolean)

    @Test
    fun aSnackbarIsARaisedCardCentredAtTheBottomLightAndDark() {
        var show by mutableStateOf(Shown("Moved 1 note to “Personal”", SnackbarTone.Done, null, dark = false))
        compose.setContent {
            PenmossTheme(dark = show.dark) {
                val state = remember { SnackbarHostState() }
                LaunchedEffect(show) {
                    state.currentSnackbarData?.dismiss()
                    state.say(show.message, show.tone, actionLabel = show.action, duration = SnackbarDuration.Indefinite)
                }
                Box(Modifier.fillMaxSize().testTag("snackbar-root").background(MaterialTheme.colorScheme.background)) {
                    Text("Penmoss", Modifier.padding(24.dp), color = MaterialTheme.colorScheme.onBackground)
                    SnackbarHost(state, Modifier.align(Alignment.BottomCenter).padding(bottom = 72.dp)) {
                        PenmossSnackbar(it)
                    }
                }
            }
        }
        check(dark = false, message = "Moved 1 note to “Personal”", tone = SnackbarTone.Done)

        show = Shown("Moved “Garden plan” to Trash", SnackbarTone.Trash, "Undo", dark = true)
        check(dark = true, message = "Moved “Garden plan” to Trash", tone = SnackbarTone.Trash, action = "Undo")
    }

    private fun check(dark: Boolean, message: String, tone: SnackbarTone, action: String? = null) {
        compose.waitForIdle()
        compose.onNodeWithText(message, useUnmergedTree = true).assertIsDisplayed()
        if (action != null) compose.onNodeWithText(action, useUnmergedTree = true).assertIsDisplayed()

        val root = compose.onNodeWithTag("snackbar-root").getUnclippedBoundsInRoot()
        val bounds = compose.onNodeWithTag(SNACKBAR_TAG).getUnclippedBoundsInRoot()
        val lead = compose.onNodeWithTag(snackbarGlyphTag(tone), useUnmergedTree = true).getUnclippedBoundsInRoot()

        assertTrue("glyph $lead in $bounds", lead.left >= bounds.left && lead.right <= bounds.right && lead.left - bounds.left < 24.dp)

        val rootWidth = root.right - root.left
        val cardWidth = bounds.right - bounds.left
        val cardCenterX = (bounds.left + bounds.right) / 2f
        val rootCenterX = (root.left + root.right) / 2f
        assertTrue("centre $cardCenterX on $rootWidth", abs((cardCenterX - rootCenterX).value) <= 2f)
        assertTrue("width $cardWidth of $rootWidth", cardWidth < rootWidth - 24.dp)
        assertTrue("width $cardWidth", cardWidth <= 381.dp)
        assertTrue("top ${bounds.top} of ${root.bottom}", bounds.top > (root.top + root.bottom) / 2f)

        val theme = penmossColours(emptyMap(), dark)
        val colours = snackbarColours(theme)
        val shot = compose.onNodeWithTag(SNACKBAR_TAG).captureToImage().asAndroidBitmap()
        // Inside the 1 dp border and above the vertically centred glyph: pure raised surface.
        val inside = shot.getPixel(minOf(shot.width - 2, 6), minOf(shot.height - 2, 4))
        assertClose("surface", colours.container, inside)
        val edge = shot.getPixel(0, shot.height / 2)
        assertClose("border", colours.border, edge, tolerance = 24)
    }

    private fun assertClose(what: String, expected: Color, pixel: Int, tolerance: Int = 3) {
        val want = expected.toArgb()
        val channels = listOf(16, 8, 0).map { shift -> abs(((want shr shift) and 0xFF) - ((pixel shr shift) and 0xFF)) }
        assertTrue("$what: #%06x, not #%06x".format(pixel and 0xFFFFFF, want and 0xFFFFFF), channels.all { it <= tolerance })
    }
}
