package app.penmoss.ui.home

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.settings.Bookmark
import app.penmoss.ui.common.NoteItem
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.settings.HomeLayout
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** Quick Access in the notebook screen's drawer. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeDrawerTest {
    @get:Rule
    val compose = createComposeRule()

    private fun note(id: String, title: String) = NoteItem(id, title, "", "Oct 21")

    /** Settings → Home → Notes in the Sidebar (A1622): each Quick Access note one tap away, no page. */
    @Test
    fun withNotesInTheSidebarTheDrawerListsQuickAccessNotesThatOpenInOneTap() {
        var opened: String? = null
        var inDrawer by mutableStateOf(true)
        var pinned by mutableStateOf(listOf(note("p1", "Garden plan"), note("p2", "Seeds")))
        compose.setContent {
            PenmossTheme {
                HomeScreen(
                    HomeUi(
                        notebookId = "nb",
                        notebooks = listOf(DrawerNotebook("nb", "Garden")),
                        notebook = "Garden",
                        title = "Garden",
                        quickAccess = pinned,
                        layout = HomeLayout(quickAccessInDrawer = inDrawer),
                        status = "Synced",
                    ),
                    HomeActions(onOpen = { opened = it }),
                )
            }
        }
        compose.onNodeWithTag("homeMenu").performClick()
        compose.onNodeWithTag("drawerQuickAccess").assertDoesNotExist()
        compose.onNodeWithTag("drawerQuickAccessNote-p2").performScrollTo().assertTextContains("Seeds").performClick()
        assertEquals("p2", opened)
        // None pinned: it says how to pin one.
        pinned = emptyList()
        compose.onNodeWithTag("homeMenu").performClick()
        compose.onNodeWithTag("drawerQuickAccessNone").assertExists()
        // Off: the Quick Access page, as before.
        inDrawer = false
        compose.onNodeWithTag("drawerQuickAccess").assertExists()
        compose.onNodeWithTag("drawerQuickAccessNote-p1").assertDoesNotExist()
    }

    /** Folders, headings, searches and groups too (PEN-370): the page that lists them isn't offered then. */
    @Test
    fun theDrawerListsEveryKindOfBookmark() {
        val folder = Bookmark.Folder("bf", "f1")
        val group = Bookmark.Group("bg", "Trips", listOf(folder))
        var opened: Bookmark? = null
        compose.setContent {
            PenmossTheme {
                HomeScreen(
                    HomeUi(
                        notebookId = "nb",
                        notebooks = listOf(DrawerNotebook("nb", "Garden")),
                        notebook = "Garden",
                        title = "Garden",
                        bookmarks = listOf(HomeBookmark(group, "Trips"), HomeBookmark(folder, "Lisbon", group = "bg")),
                        layout = HomeLayout(quickAccessInDrawer = true),
                        status = "Synced",
                    ),
                    HomeActions(onBookmark = { opened = it }),
                )
            }
        }
        compose.onNodeWithTag("homeMenu").performClick()
        compose.onNodeWithTag("drawerQuickAccessNone").assertDoesNotExist()
        // A group closes and opens where it is.
        compose.onNodeWithTag("drawerQuickAccessNote-bg").performClick()
        compose.onNodeWithTag("drawerQuickAccessNote-bf").assertDoesNotExist()
        compose.onNodeWithTag("drawerQuickAccessNote-bg").performClick()
        compose.onNodeWithTag("drawerQuickAccessNote-bf").performClick()
        assertEquals(folder, opened)
    }
}
