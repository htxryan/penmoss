package app.penmoss.ui.search

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.search.NotebookSearch
import app.penmoss.search.SearchAnswer
import app.penmoss.search.SearchRequest
import app.penmoss.search.SearchResult
import app.penmoss.search.searchNotebooks
import app.penmoss.ui.common.FolderChoice
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.PenmossTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Search across every notebook on the phone, with the Mac's Notebook filter (PEN-218). */
@RunWith(AndroidJUnit4::class)
class SearchNotebooksTest {
    @get:Rule
    val compose = createComposeRule()

    private val personal = NotebookFolders(
        "p",
        "Personal",
        listOf(FolderChoice(null, Items.TOP_LEVEL, 0), FolderChoice("G", "Garden", 0), FolderChoice("B", "Beds", 1, "Garden")),
        listOf("garden", "home"),
    )
    private val work = NotebookFolders(
        "w",
        "Work",
        listOf(FolderChoice(null, Items.TOP_LEVEL, 0), FolderChoice("P", "Projects", 0)),
        listOf("garden", "roadmap"),
    )
    private val both = listOf(personal, work)

    private fun search(id: String, name: String, vararg titles: String) =
        NotebookSearch(id, name) { request -> SearchAnswer(titles.map { SearchResult("$id-$it", it, "", request.input) }) }

    @Test
    fun resultsComeGroupedByNotebookEachNamingIt() = runBlocking {
        val searches = listOf(search("p", "Personal", "Beds", "Seeds"), search("w", "Work", "Plan"))
        val all = searchNotebooks(searches, SearchRequest("garden")).results
        assertEquals(listOf("Beds", "Seeds", "Plan"), all.map { it.title })
        assertEquals(listOf("Personal", "Personal", "Work"), all.map { it.notebook })
        assertEquals(listOf("p", "p", "w"), all.map { it.notebookId })
        // One notebook chosen: its results alone, unnamed, as the Mac's.
        val one = searchNotebooks(searches, SearchRequest("garden"), notebookId = "w").results
        assertEquals(listOf("Plan"), one.map { it.title })
        assertNull(one.single().notebook)
        assertEquals("w", one.single().notebookId)
        // A phone with one notebook: no names.
        assertEquals(listOf(null, null), searchNotebooks(searches.take(1), SearchRequest("garden")).results.map { it.notebook })
    }

    @Test
    fun folderListsEveryNotebooksFoldersUnderItsNameThenOnesAlone() {
        val grouped = searchFolderChoices(both, null)
        assertEquals(listOf("All Folders", "Personal", "Garden", "Beds", "Work", "Projects"), grouped.map { it.name })
        assertEquals(listOf(null, "p:", "p:G", "p:B", "w:", "w:P"), grouped.map { it.id })
        val chosen = searchFolderChoices(both, "w")
        assertEquals(listOf("All Folders (This Notebook)", "All Folders (All Notebooks)", "Projects"), chosen.map { it.name })
        assertEquals(listOf("All Folders", "Projects"), searchFolderChoices(listOf(work), null).map { it.name })
        assertEquals(listOf("garden", "home", "roadmap"), searchTags(both, null))
        assertEquals(listOf("garden", "roadmap"), searchTags(both, "w"))
    }

    @Test
    fun pickingAFolderFromANotebooksGroupChoosesTheNotebook() {
        val start = SearchFilterUi(tag = "home")
        val picked = pickFolder(start, both, "p:B")
        assertEquals("p", picked.notebookId)
        assertEquals("Personal", picked.notebookName)
        assertEquals("B", picked.folderId)
        assertEquals("Beds", picked.folderName)
        assertEquals("home", picked.tag)
        // A notebook without the tag: Tag back to Any Tag, as the Mac's.
        val other = chooseNotebook(picked, both, "w")
        assertEquals(SearchFilterUi(notebookId = "w", notebookName = "Work"), other)
        // All Folders (All Notebooks): Notebook back to All Notebooks.
        assertEquals(SearchFilterUi(), pickFolder(other, both, ALL_NOTEBOOKS_FOLDERS))
        assertEquals("P", pickFolder(other, both, "P").folderId)
        assertEquals(SearchFilterUi(notebookId = "w", notebookName = "Work"), pickFolder(pickFolder(other, both, "P"), both, null))
    }

    @Test
    fun theNotebookFilterAndResultsFromTwoNotebooks() {
        var filters by mutableStateOf(SearchFilterUi())
        val opened = mutableListOf<String>()
        val results = listOf(
            SearchResult("a", "Raised beds", "", "", notebookId = "p", notebook = "Personal"),
            SearchResult("b", "Garden roadmap", "", "", notebookId = "w", notebook = "Work"),
        )
        compose.setContent {
            PenmossTheme {
                SearchScreen(
                    "garden",
                    {},
                    SearchView(results, answered = true),
                    onBack = {},
                    onOpen = {},
                    filters = filters,
                    onFilters = { filters = it },
                    folderChoices = searchFolderChoices(both, filters.notebookId),
                    tags = searchTags(both, filters.notebookId),
                    notebooks = both.map { it.localId to it.name },
                    onPickFolder = { pickFolder(filters, both, it) },
                    onPickNotebook = { chooseNotebook(filters, both, it) },
                    onOpenResult = { opened += "${it.notebookId}/${it.id}" },
                )
            }
        }
        // Each result names its notebook.
        compose.onNodeWithText("Personal", substring = true).assertIsDisplayed()
        compose.onNodeWithTag("result-b").performClick()
        assertEquals(listOf("w/b"), opened)

        compose.onNodeWithTag("notebookFilter").performClick()
        compose.onNodeWithTag("notebook-w").performClick()
        assertEquals("w", filters.notebookId)
        compose.onNodeWithTag("notebookFilter").assert(hasText("Work"))
        compose.onNodeWithText("All Folders").performClick()
        compose.onNodeWithText("All Folders (All Notebooks)").performClick()
        assertNull(filters.notebookId)
        compose.onNodeWithTag("notebookFilter").performClick()
        compose.onNodeWithTag("notebook-all").performClick()
        assertNull(filters.notebookId)
    }

    @Test
    fun withOneNotebookThereIsNoNotebookFilter() {
        compose.setContent {
            PenmossTheme {
                SearchScreen("garden", {}, SearchView(), onBack = {}, onOpen = {}, notebooks = listOf("p" to "Personal"))
            }
        }
        compose.onAllNodesWithTag("notebookFilter").assertCountEquals(0)
    }
}
