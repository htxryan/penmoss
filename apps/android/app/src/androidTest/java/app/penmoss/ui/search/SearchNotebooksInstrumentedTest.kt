package app.penmoss.ui.search

import android.accessibilityservice.AccessibilityServiceInfo
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.ScreenTree
import app.penmoss.proof.ProofShot
import app.penmoss.search.SearchResult
import app.penmoss.ui.common.FolderChoice
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.PenmossTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * PEN-218's Android proof: Search covers every notebook on the phone, each result naming its
 * notebook; the Notebook filter, as the Mac's, lists All Notebooks and each notebook, and with
 * one chosen Folder offers All Folders of this notebook or of all notebooks. Run with
 * `task proof:android -- app.penmoss.ui.search.SearchNotebooksInstrumentedTest`.
 *
 * The menu and the sheet are windows of their own, so this reads the screen through the
 * accessibility tree, as [SearchFolderFilterInstrumentedTest] does.
 */
@RunWith(AndroidJUnit4::class)
class SearchNotebooksInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private val notebooks = listOf(
        NotebookFolders("p", "Personal", listOf(FolderChoice(null, Items.TOP_LEVEL, 0), FolderChoice("G", "Garden", 0)), listOf("garden")),
        NotebookFolders("w", "Work", listOf(FolderChoice(null, Items.TOP_LEVEL, 0), FolderChoice("P", "Projects", 0)), listOf("roadmap")),
    )

    @Test
    fun resultsFromTwoNotebooksAndTheNotebookFilter() {
        var filters by mutableStateOf(SearchFilterUi())
        val results = listOf(
            SearchResult("a", "Raised beds", "", "Raised \u0002garden\u0003 beds", tags = listOf("garden"), notebookId = "p", notebook = "Personal"),
            SearchResult("b", "Garden roadmap", "", "The \u0002garden\u0003 app", tags = listOf("roadmap"), notebookId = "w", notebook = "Work"),
        )
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    PenmossTheme {
                        SearchScreen(
                            "garden",
                            {},
                            SearchView(results.filter { filters.notebookId == null || it.notebookId == filters.notebookId }, answered = true),
                            onBack = {},
                            onOpen = {},
                            filters = filters,
                            onFilters = { filters = it },
                            folderChoices = searchFolderChoices(notebooks, filters.notebookId),
                            tags = searchTags(notebooks, filters.notebookId),
                            notebooks = notebooks.map { it.localId to it.name },
                            onPickFolder = { pickFolder(filters, notebooks, it) },
                            onPickNotebook = { chooseNotebook(filters, notebooks, it) },
                        )
                    }
                }
            }
            // Both notebooks' results, each naming its notebook (with its tags, so a name alone is the menu's).
            waitFor("Raised beds") { find("Raised beds").firstOrNull() }
            waitFor("Garden roadmap") { find("Garden roadmap").firstOrNull() }
            SystemClock.sleep(1_000)
            ProofShot.take()

            val chip = waitFor("the Notebook chip") { find("All Notebooks").firstOrNull() }
            assertTrue("the Notebook chip could not be clicked", clickable(chip)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true)
            for (name in listOf("Personal", "Work")) assertNotNull("no $name in the menu", waitFor(name) { find(name).firstOrNull() })
            // Held before the shot: proof.sh ends the video 0.5 s after ProofShot (A1279).
            SystemClock.sleep(2_000)
            ProofShot.take()
            val work = waitFor("Work in the menu") { find("Work").lastOrNull() }
            assertTrue("Work could not be picked", clickable(work)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true)
            instrumentation.waitForIdleSync()
            assertEquals("w", filters.notebookId)

            val folder = waitFor("the Folder chip") { find("All Folders").firstOrNull() }
            assertTrue("the Folder chip could not be clicked", clickable(folder)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true)
            for (name in listOf("All Folders (This Notebook)", "All Folders (All Notebooks)", "Projects")) {
                assertNotNull("no $name in the sheet", waitFor(name) { find(name).firstOrNull() })
            }
            SystemClock.sleep(2_000)
            ProofShot.take()
        }
    }

    /** The nodes on screen, in every window (the sheet has its own), whose text is [text]. */
    private fun find(text: String): List<AccessibilityNodeInfo> {
        instrumentation.waitForIdleSync()
        val automation = instrumentation.uiAutomation
        val info = automation.serviceInfo
        if (info.flags and AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS == 0) {
            info.flags = info.flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
            automation.serviceInfo = info
        }
        val roots = automation.windows.mapNotNull { it.root } + listOfNotNull(automation.rootInActiveWindow)
        return ScreenTree.accessibilityNodes(roots).filter { it.text?.toString() == text || it.contentDescription?.toString() == text }
    }

    /** [node] itself if it can be clicked, or its nearest ancestor that can. */
    private fun clickable(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        var current = node
        while (current != null && !current.isClickable) current = current.parent
        return current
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
