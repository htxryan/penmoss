package app.penmoss.ui.common

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.ui.bases.Segments
import app.penmoss.ui.journal.JournalMarks
import app.penmoss.ui.journal.JournalMonth
import app.penmoss.ui.journal.JournalScreen
import app.penmoss.ui.note.PeriodNavRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The phone's largest usual text size: words in a fixed width are read whole, not cut off. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w411dp-h900dp")
class LargeTextTest {
    @get:Rule
    val compose = createComposeRule()

    private fun large(content: @Composable () -> Unit) = compose.setContent {
        PenmossTheme {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, 1.6f)) { content() }
        }
    }

    private fun layoutOf(matcher: SemanticsMatcher): TextLayoutResult {
        val results = mutableListOf<TextLayoutResult>()
        val node = compose.onNode(matcher, useUnmergedTree = true).fetchSemanticsNode()
        node.config[SemanticsActions.GetTextLayoutResult].action!!.invoke(results)
        return results.single()
    }

    @Test
    fun segmentsKeepTheirWords() {
        large { Segments(listOf("open" to "Open", "done" to "Completed", "all" to "All"), "open", "tasks.filter.status", "seg") {} }
        assertFalse(layoutOf(hasText("Completed")).isLineEllipsized(0))
    }

    @Test
    fun textWithRoomKeepsTheFullSize() {
        var inside = 0f
        var outside = 0f
        large {
            outside = LocalDensity.current.fontScale
            FixedWidthText { inside = LocalDensity.current.fontScale }
        }
        compose.waitForIdle()
        assertEquals(1.6f, outside, 0f)
        assertEquals(1.25f, inside, 0f)
    }

    /** The week numbers' column is narrower than a day's: "52" stood on two lines. */
    @Test
    fun weekNumbersStandOnOneLine() {
        compose.setContent {
            PenmossTheme {
                JournalScreen("America/Chicago", JournalMarks(), onBack = {}, onOpenDay = {}, onOpenWeek = {}, onOpenToday = {}, initial = JournalMonth(2026, 12))
            }
        }
        val week = layoutOf(hasText("52"))
        assertEquals(1, week.lineCount)
        assertTrue(week.getLineRight(0) - week.getLineLeft(0) <= week.size.width)
    }

    @Test
    fun thePeriodIsNamedWholeBetweenItsNeighbours() {
        val target = { day: String -> FromEditor.NavTarget(day, day, day, day) }
        large {
            PeriodNavRow(
                FromEditor.PeriodicNavData(PeriodKind.DAILY, "2026-12-23", "Wednesday 23 December 2026", target("2026-12-22"), target("2026-12-24"), null, null),
                onOpenPeriodic = { _, _ -> },
            )
        }
        val label = layoutOf(hasText("Wednesday 23 December 2026"))
        assertFalse(label.isLineEllipsized(label.lineCount - 1))
    }

    @Test
    fun aLabelTooLongForItsSegmentEndsInAnEllipsis() {
        large { Box(Modifier.width(40.dp)) { SegmentLabel("The Theme’s Width") } }
        assertTrue(layoutOf(hasText("The Theme’s Width")).isLineEllipsized(0))
    }
}
