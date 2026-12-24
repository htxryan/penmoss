package app.penmoss.ui.bases

import app.penmoss.engine.Contracts
import android.content.Context
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.TestGraphs
import app.penmoss.data.DeviceDatabase
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.engine.api.NewBaseChoice
import app.penmoss.engine.api.NewBaseGuide
import app.penmoss.engine.api.NewBaseSource
import app.penmoss.stopMainScope
import app.penmoss.ui.common.PenmossTheme
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Guided New Base on the phone (PEN-274), drawn from what the engine page answers
 * (`apps/android/contract/new-base-v1.json`, written by the page's own test): the Notes step on
 * the folder it came from, Properties, a Board's lanes, the Name step's summary, and the choice
 * it makes, or the blank base.
 */
@RunWith(AndroidJUnit4::class)
class NewBaseSheetTest {
    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val contract = Json.parseToJsonElement(
        Contracts.read("new-base-v1.json"),
    ).jsonObject

    /** The page's answers, decoded as strictly as can be: a key Kotlin doesn't know fails here. */
    private val strict = Json { ignoreUnknownKeys = false }
    private val folder = strict.decodeFromJsonElement(NewBaseGuide.serializer(), contract.getValue("folder"))
    private val words = strict.decodeFromJsonElement(NewBaseGuide.serializer(), contract.getValue("words"))
    private val asked = CopyOnWriteArrayList<Pair<NewBaseSource, NewBaseChoice?>>()

    private val api = object : FakeNotebookApi() {
        override suspend fun guideNewBase(source: NewBaseSource, choice: NewBaseChoice?): NewBaseGuide {
            asked += source to choice
            return if (choice != null) words else folder
        }
    }

    private val device = DeviceGraph(context, database = DeviceDatabase.inMemory(context), box = TestGraphs.box)
    private val graph = NotebookGraph(context, device, PenmossDatabase.inMemory(context), "local-test", "01JBN00000000000000000TEST", "Notes", api)
    private val made = CopyOnWriteArrayList<Pair<String, NewBaseChoice>>()
    private var blank = 0

    @After
    fun close() {
        stopMainScope(graph.device.scope)
        graph.database.close()
        graph.device.database.close()
    }

    private fun show(ask: NewBaseAsk = NewBaseAsk("FOLDER", "Reading")) {
        compose.setContent {
            PenmossTheme {
                NewBaseSheet(graph, ask, onMake = { title, choice -> made += title to choice }, onBlank = { blank++ }, onDismiss = {})
            }
        }
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("new-base-scope").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun theEnginePagesAnswersDecode() {
        assertEquals(listOf("In a Folder", "With a Tag", "Every Note"), folder.scopes.map { it.label })
        assertEquals(listOf("Table", "Board", "Cards"), folder.layouts.map { it.label })
        assertEquals("In Reading (2 notes)", folder.sourceWords)
        assertEquals(listOf("Reading", "Finished"), folder.lanes.first().values)
        assertEquals("none", folder.pictureChoice)
        assertEquals("Board, lanes from status", words.layoutWords)
    }

    @Test
    fun itAsksForNotesPropertiesLayoutAndNameThenMakesThatBase() {
        show()
        // Notes: In a Folder, on the folder New Base Here… came from.
        compose.onNodeWithTag("new-base-scope-folder").assertIsSelected()
        compose.onNodeWithTag("new-base-folder-option").assertIsSelected()
        compose.onNodeWithText("2 notes match now. New notes in the folder join it as you make them.").assertExists()
        assertEquals(NewBaseSource.folder("Reading"), asked.first().first)

        // Properties: each the notes have, ticked.
        compose.onNodeWithTag("new-base-next").performClick()
        compose.onNodeWithTag("new-base-property").assertTextContains("status").assertTextContains("Select · 2 of 2 notes")

        // Layout: a Board, its lanes from status.
        compose.onNodeWithTag("new-base-next").performClick()
        compose.onNodeWithTag("new-base-layout-kanban").performClick()
        compose.onNodeWithText("status (Reading, Finished)").assertExists()

        // Name, and the summary; it goes where New Base was chosen.
        compose.onNodeWithTag("new-base-next").performClick()
        compose.waitUntil(5_000) { asked.any { it.second != null } }
        compose.onNodeWithText("In Reading (2 notes)").assertExists()
        compose.onNodeWithText("Board, lanes from status").assertExists()
        compose.onNodeWithText("Name, status").assertExists()
        compose.onNodeWithTag("new-base-make").performClick()
        compose.waitForIdle()
        val (title, choice) = made.single()
        assertEquals("Reading", title)
        assertEquals(
            """{"source":{"kind":"folder","path":"Reading"},"properties":["status"],"layout":"kanban","lanes":"status"}""",
            choice.json.toString(),
        )
    }

    /** On a phone on its side the folders keep some room, and the step scrolls to them (A2058). */
    @Test
    @Config(qualifiers = "w640dp-h320dp-land")
    fun onItsSideTheFoldersAreInReach() {
        show()
        compose.onNodeWithTag("new-base-folder-tree").performScrollTo()
        compose.onNodeWithTag("new-base-folder-option").assertIsDisplayed()
        compose.onNodeWithTag("new-base-next").assertIsDisplayed()
    }

    @Test
    fun skipMakesTheBlankBaseAtAnyStep() {
        show(NewBaseAsk(null, null))
        compose.onNodeWithTag("new-base-scope-every").assertIsSelected()
        compose.onNodeWithTag("new-base-next").performClick()
        compose.onNodeWithTag("new-base-blank").performClick()
        compose.waitForIdle()
        assertEquals(1, blank)
        assertEquals(emptyList<Pair<String, NewBaseChoice>>(), made.toList())
    }
}
