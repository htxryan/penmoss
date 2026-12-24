package app.penmoss.ui.bases

import app.penmoss.engine.Contracts
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.TestGraphs
import app.penmoss.data.DeviceDatabase
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.BaseChanged
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.stopMainScope
import app.penmoss.ui.common.PenmossTheme
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A base's screen on the phone (PEN-271), drawn from what the engine page answers
 * (`apps/android/contract/base-screen-v1.json`, written by the page's own test): the Table with
 * its header's sort, the Board's lanes, Cards, and the Filter sheet's conditions. Every change
 * goes back to the page as a BaseChange.
 */
@RunWith(AndroidJUnit4::class)
class BaseScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val contract = Json.parseToJsonElement(
        Contracts.read("base-screen-v1.json"),
    ).jsonObject

    /** The page's answers, decoded as strictly as can be: a key Kotlin doesn't know fails here. */
    private val strict = Json { ignoreUnknownKeys = false }
    private val screens = listOf("table", "board", "cards", "list").associateWith { strict.decodeFromJsonElement(BaseScreenReply.serializer(), contract.getValue(it)) }
    /** Each view's answer with the base's definition as it ended (Reading List was added last). */
    private val byView = screens.values.map { it.copy(definition = screens.getValue("list").definition) }.associateBy { it.view.id }
    private val changes = CopyOnWriteArrayList<JsonObject>()
    private val asked = CopyOnWriteArrayList<String?>()
    private val threadReads = AtomicInteger()

    private val api = object : FakeNotebookApi() {
        override suspend fun baseScreen(baseId: String, view: String?, offset: Int, limit: Int?): BaseScreenReply {
            asked += view
            return byView[view] ?: byView.getValue("view-table")
        }

        override suspend fun changeBase(baseId: String, change: JsonObject): BaseChanged {
            changes += change
            return BaseChanged(null)
        }

        override suspend fun baseThreads(baseId: String): JsonObject {
            threadReads.incrementAndGet()
            return JsonObject(emptyMap())
        }
    }

    private val device = DeviceGraph(context, database = DeviceDatabase.inMemory(context), box = TestGraphs.box)
    private val graph = NotebookGraph(context, device, PenmossDatabase.inMemory(context), "local-test", "01JBN00000000000000000TEST", "Notes", api)

    @After
    fun close() {
        stopMainScope(graph.device.scope)
        graph.database.close()
        graph.device.database.close()
    }

    private fun show() {
        compose.setContent {
            PenmossTheme {
                BaseRoute(graph, "BASE", onBack = {}, onOpenNote = {}, onTrash = {}, onCopyAgentReference = {}, say = {})
            }
        }
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("baseTable").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun theEnginePagesAnswersDecode() {
        val table = screens.getValue("table")
        assertEquals(listOf("Table", "By Status", "Covers", "Reading List"), screens.getValue("list").definition.views.map { it.name })
        assertEquals(listOf("file.name", "status", "rating"), table.columns.map { it.id })
        assertEquals("rating", table.filters.view.items!!.single().property)
        assertEquals(listOf("To Read", "Reading", "Finished", ""), screens.getValue("board").lanes!!.map { it.label })
        assertEquals("colour", screens.getValue("cards").pictures.values.single().kind)
        assertTrue(table.operators.getValue("number").any { it.op == "atMost" })
    }

    @Test
    fun theHeaderShowsTheViewsStatsWithOptionsAndNewNoteInTheBar() {
        show()
        compose.onNodeWithTag("baseStats").assertTextEquals("2 Notes · 1 Filter · Sorted by rating · Updated just now")
        compose.onNodeWithTag("baseNewNote").assertExists()
        compose.onNodeWithTag("baseOptions").performClick()
        for (item in listOf("Filter…", "Sort…", "Group…", "Properties…", "Results…", "View Settings…", "Rename View", "Duplicate View")) {
            compose.onNodeWithText(item).assertExists()
        }
    }

    @Test
    fun theTableSortsByAHeaderAndItsTabsShowEachLayout() {
        show()
        compose.onNodeWithText("Piranesi").assertExists()
        compose.onNodeWithText("Overstory").assertExists()
        compose.onNodeWithTag("baseSort-status").performClick()
        compose.waitUntil(5_000) { changes.isNotEmpty() }
        assertEquals("""{"op":"sortColumn","view":"view-table","property":"status"}""", changes.single().toString())

        compose.onNodeWithText("By Status").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("baseBoard").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("baseLane-To Read").assertExists()
        compose.onNodeWithTag("baseLanes").performScrollToIndex(2)
        compose.onNodeWithTag("baseLane-Finished").assertExists()

        compose.onNodeWithText("Covers").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("baseCards").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithContentDescription("Colour of Dune").assertExists()
    }

    @Test
    fun aListNumbersItsNotesAndItsSettingsSaveMarkersAndIndenting() {
        show()
        compose.onNodeWithText("Reading List").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("baseList").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("baseListItem-01JBOOK0AAAAAAAAAAAAAAAAAA").assertExists()
        compose.onNodeWithText("Dune").assertExists()
        compose.onNodeWithText("1.").assertExists()
        compose.onNodeWithText("3.").assertExists()

        compose.onNodeWithTag("baseOptions").performClick()
        compose.onNodeWithText("View Settings…").performClick()
        compose.onNodeWithText("Markers").assertExists()
        compose.onNodeWithTag("baseIndentProperties").performClick()
        compose.waitUntil(5_000) { changes.isNotEmpty() }
        assertEquals("""{"op":"setSetting","view":"view-reading-list","key":"indentProperties","value":true}""", changes.last().toString())
    }

    /** Typed and the sheet closed before the pause that saves it: kept, once. */
    @Test
    fun whatIsTypedIsSavedWhenItsSheetClosesFirst() {
        val saved = mutableListOf<String>()
        var text by mutableStateOf(", ")
        var open by mutableStateOf(true)
        compose.mainClock.autoAdvance = false
        compose.setContent { if (open) SaveTyped(text, ", ") { saved += it } }
        compose.mainClock.advanceTimeByFrame()
        compose.runOnIdle { text = " / " }
        compose.waitForIdle()
        compose.mainClock.advanceTimeByFrame()
        assertEquals(emptyList<String>(), saved)
        compose.runOnIdle { open = false }
        compose.waitForIdle()
        compose.mainClock.advanceTimeByFrame()
        assertEquals(listOf(" / "), saved)
    }

    /** Set Property stays on the property chosen when a sync gives the view another before it (A2034). */
    @Test
    fun setPropertyKeepsTheOneChosenAsTheViewsPropertiesChange() {
        val table = screens.getValue("table")
        var reply by mutableStateOf(table)
        compose.setContent {
            PenmossTheme {
                val scope = rememberCoroutineScope()
                val state = remember { BaseScreenState(graph, "BASE", scope, say = {}) }
                BaseBulkPropertySheet(state, reply, table.rows.map { it.id }, onDismiss = {})
            }
        }
        compose.onNodeWithTag("baseBulkPropertyName").performClick()
        compose.onNodeWithTag("baseBulkPropertyName-rating").performClick()
        compose.onNodeWithTag("baseBulkPropertyName").assertTextEquals("rating")
        val author = table.properties.first { it.id == "cover" }.copy(id = "author", label = "author")
        compose.runOnIdle { reply = table.copy(properties = listOf(author) + table.properties) }
        compose.onNodeWithTag("baseBulkPropertyName").assertTextEquals("rating")
    }

    /** Set with nothing typed emptied the property on every note chosen; Clear is for that (A2042). */
    @Test
    fun setPropertyNeedsAValue() {
        val table = screens.getValue("table")
        compose.setContent {
            PenmossTheme {
                val scope = rememberCoroutineScope()
                val state = remember { BaseScreenState(graph, "BASE", scope, say = {}) }
                BaseBulkPropertySheet(state, table, table.rows.map { it.id }, onDismiss = {})
            }
        }
        compose.onNodeWithTag("baseBulkPropertyName").performClick()
        compose.onNodeWithTag("baseBulkPropertyName-rating").performClick()
        compose.onNodeWithTag("baseBulkPropertyApply").assertIsNotEnabled()
        compose.onNodeWithTag("baseBulkPropertyValue").performTextReplacement("5e")
        compose.onNodeWithTag("baseBulkPropertyApply").assertIsNotEnabled()
        compose.onNodeWithText("Write a number, such as 4.5.").assertExists()
        compose.onNodeWithTag("baseBulkPropertyValue").performTextReplacement("5")
        compose.onNodeWithTag("baseBulkPropertyApply").assertIsEnabled()
    }

    /** An agent's reply syncs in while the base's Comments are open: read again, not at the next opening (A2034). */
    @Test
    fun openCommentsAreReadAgainAsTheBaseChanges() {
        compose.setContent { PenmossTheme { BaseCommentsSheet(graph, "BASE", onDismiss = {}) } }
        compose.waitUntil(5_000) { threadReads.get() == 1 }
        runBlocking {
            graph.store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote("BASE", 1, "Books", "", 1_000, deleted = false))))
        }
        compose.waitUntil(5_000) { threadReads.get() > 1 }
    }

    @Test
    fun theFilterSheetShowsTheViewsConditionAndSavesAnEdit() {
        show()
        compose.onNodeWithTag("baseOptions").performClick()
        compose.onNodeWithTag("baseOptionsFilter").performClick()
        // The view's own filter alone: the base's is in Base Settings (PEN-311 item 16).
        compose.onNodeWithText("Filter Applies To").assertDoesNotExist()
        compose.onNodeWithText("Is At Most").assertExists()
        compose.onNodeWithContentDescription("Remove Condition").performClick()
        compose.waitUntil(5_000) { changes.isNotEmpty() }
        assertEquals("""{"op":"setFilter","scope":"view","view":"view-table","tree":{"kind":"group","mode":"all","items":[]}}""", changes.single().toString())
    }

    @Test
    fun aColumnsFilterClearsItsOwnConditions() {
        show()
        compose.onNodeWithTag("baseColumnFilter-rating").performClick()
        compose.onNodeWithText("Filter rating").assertExists()
        compose.onNodeWithText("Only Table filters this way. Filter, under Options, holds rules for every view and groups of rules.").assertExists()
        compose.onNodeWithTag("baseColumnClear").performClick()
        compose.waitUntil(5_000) { changes.isNotEmpty() }
        assertEquals("""{"op":"setFilter","scope":"view","view":"view-table","tree":{"kind":"group","mode":"all","items":[]}}""", changes.single().toString())
    }

    @Test
    fun propertiesHidesAColumnAndViewSettingsSetsTheRowHeight() {
        show()
        compose.onNodeWithTag("baseOptions").performClick()
        compose.onNodeWithText("Properties…").performClick()
        compose.onNodeWithTag("baseProperty-status").performClick()
        compose.waitUntil(5_000) { changes.isNotEmpty() }
        assertEquals("""{"op":"setView","view":"view-table","key":"order","value":["file.name","rating"]}""", changes.last().toString())
        compose.onNodeWithTag("baseSheetDone").performClick()

        compose.onNodeWithTag("baseOptions").performClick()
        compose.onNodeWithText("View Settings…").performClick()
        compose.onNodeWithText("Table Settings").assertExists()
        compose.onNodeWithTag("baseRowHeight-tall").performClick()
        compose.waitUntil(5_000) { changes.size == 2 }
        assertEquals("""{"op":"setSetting","view":"view-table","key":"rowHeight","value":"tall"}""", changes.last().toString())
    }

    @Test
    fun longPressingAColumnHeaderHidesItAndDisablesHideOnName() {
        show()
        compose.onNodeWithTag("baseSort-status").performTouchInput { longClick() }
        compose.onNodeWithTag("baseColumnHide-status").assertIsEnabled().performClick()
        compose.waitUntil(5_000) { changes.isNotEmpty() }
        assertEquals("""{"op":"setView","view":"view-table","key":"order","value":["file.name","rating"]}""", changes.single().toString())

        compose.onNodeWithTag("baseSort-file.name").performTouchInput { longClick() }
        compose.onNodeWithTag("baseColumnHide-file.name").assertIsNotEnabled()
    }
}
