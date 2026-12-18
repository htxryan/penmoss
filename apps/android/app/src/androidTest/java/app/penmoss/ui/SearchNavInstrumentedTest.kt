package app.penmoss.ui

import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.engine.settings.Bookmark
import app.penmoss.proof.ProofShot
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.graph.GraphColourGroup
import app.penmoss.ui.graph.GraphFilters
import app.penmoss.ui.graph.GraphFiltersSheet
import app.penmoss.ui.graph.GraphTuningSheet
import app.penmoss.ui.graph.graphSwatches
import app.penmoss.ui.home.HomeActions
import app.penmoss.ui.home.HomePage
import app.penmoss.ui.home.HomeScreen
import app.penmoss.ui.home.HomeUi
import app.penmoss.ui.home.homeBookmarks
import app.penmoss.ui.note.HeadingBookmarkSheet
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-370 and PEN-379's Android proof: Quick Access on Home with a folder, a heading, a saved
 * search and a group; the note menu's heading picker; and the graph's Filters sheet with a
 * colour group. Run with `task proof:android -- app.penmoss.ui.SearchNavInstrumentedTest`.
 * Reads the screen through Compose's semantics tree, as the other proofs here do.
 */
@RunWith(AndroidJUnit4::class)
class SearchNavInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @Test
    fun quickAccessHeadingsAndGraphFiltersShowOnThePhone() {
        val notes = listOf(NoteItem("p1", "Garden Plan", "Where the beans go", "Oct 21"), NoteItem("p2", "Reading List", "", "Oct 20"))
        val bookmarks = listOf(
            Bookmark.Folder("folder-1", "f1"),
            Bookmark.Heading("heading-1", "p1", "Spring Planting"),
            Bookmark.Search("search-1", "Open Tasks", "task-todo: path:Garden"),
            Bookmark.Group("group-1", "Reading", listOf(Bookmark.Note("p2"))),
        )
        var stage by mutableStateOf(0)
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    PenmossTheme {
                        when (stage) {
                            0 -> HomeScreen(
                                HomeUi(
                                    page = HomePage.QUICK_ACCESS,
                                    recent = emptyList(),
                                    folders = emptyList(),
                                    status = "Synced",
                                    syncing = false,
                                    quickAccess = notes,
                                    bookmarks = homeBookmarks(bookmarks, notes, mapOf("f1" to "Projects"), null),
                                ),
                                HomeActions(),
                            )
                            1 -> HeadingBookmarkSheet(listOf("Spring Planting", "Watering", "Harvest"), onPick = {}, onDismiss = {})
                            3 -> GraphTuningSheet(
                                GraphFilters().tuned("nodeSize", 1.5).tuned("linkDistance", 2.0),
                                onChange = {},
                                onDismiss = {},
                            )
                            else -> GraphFiltersSheet(
                                GraphFilters(
                                    query = "path:Garden -tag:archive",
                                    unresolved = true,
                                    colourGroups = listOf(GraphColourGroup("tag:veg", 0), GraphColourGroup("[status:draft]", 2)),
                                ),
                                onChange = {},
                                swatches = graphSwatches(emptyMap(), dark = false),
                                onDismiss = {},
                            )
                        }
                    }
                }
            }
            waitFor("Quick Access's bookmarks") { nodes(scenario).firstOrNull { "Spring Planting" in it.texts() } }
            assertTrue(nodes(scenario).any { "Open Tasks" in it.texts() })
            assertTrue(nodes(scenario).any { "Projects" in it.texts() })
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-370-quick-access-android")

            stage = 1
            waitFor("the heading picker") { nodes(scenario).firstOrNull { "Add Heading to Quick Access" in it.texts() } }
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-370-heading-picker-android")

            stage = 2
            waitFor("the graph's Filters sheet") { nodes(scenario).firstOrNull { "Graph Filters" in it.texts() } }
            assertTrue(nodes(scenario).any { "Unresolved Links" in it.texts() })
            waitFor("the sheet's colour groups") { nodes(scenario).firstOrNull { "New Colour Group" in it.texts() } }
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-379-graph-filters-android")

            // Ryan's "add the sliders": the Display and Forces sheet.
            stage = 3
            waitFor("the Display and Forces sheet") { nodes(scenario).firstOrNull { "Display and Forces" in it.texts() } }
            // Each slider says its own name (its label is seen, not read).
            waitFor("the sheet's forces") { nodes(scenario).firstOrNull { "Link Distance" in it.described() } }
            assertTrue(nodes(scenario).any { "Text Fade Threshold" in it.described() })
            SystemClock.sleep(1_000)
            ProofShot.capture("pen-379-graph-display-and-forces-android")
            ProofShot.take()
        }
    }

    private fun SemanticsNode.texts(): List<String> =
        config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }

    private fun SemanticsNode.described(): List<String> = config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()

    /** Every laid-out Compose semantics node on screen now, in every window (a sheet's too). */
    private fun nodes(scenario: ActivityScenario<ComponentActivity>): List<SemanticsNode> {
        instrumentation.waitForIdleSync()
        var found = emptyList<SemanticsNode>()
        scenario.onActivity { activity ->
            val roots = mutableListOf<ViewRootForTest>()
            fun walk(v: View) {
                if (v is ViewRootForTest) roots += v
                if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
            }
            // A sheet is a window of its own: every window of the app, not only the activity's.
            val windows = android.view.inspector.WindowInspector.getGlobalWindowViews()
            for (view in windows.ifEmpty { listOf(activity.window.decorView) }) walk(view)
            found = roots.flatMap { root ->
                root.semanticsOwner.getAllSemanticsNodes(mergingEnabled = false).filter { it.boundsInWindow.width > 0f }
            }
        }
        return found
    }

    private fun <T : Any> waitFor(what: String, read: () -> T?): T {
        val deadline = SystemClock.uptimeMillis() + 30_000
        do {
            read()?.let { return it }
            SystemClock.sleep(250)
        } while (SystemClock.uptimeMillis() < deadline)
        throw AssertionError("no $what on screen")
    }
}
