package app.penmoss.ui.settings

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.TestGraphs
import app.penmoss.data.FolderEntity
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.HttpPenmossApi
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.TemplateEntry
import app.penmoss.engine.api.TemplateList
import app.penmoss.ui.common.PenmossTheme
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Settings → Templates' Folder Templates on the phone (PEN-363, Ryan's answer T2): the table the
 * Mac has, kept as the notebook's `template.for.<folderId>` settings; and which template a new
 * note in a folder starts from, the nearest folder's.
 */
@RunWith(AndroidJUnit4::class)
class FolderTemplatesTest {
    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val api = object : NotebookApi by HttpPenmossApi("http://127.0.0.1:9/", OkHttpClient()) {
        override suspend fun templates() = TemplateList(
            "TEMPLATES",
            listOf(TemplateEntry("T-MEET", "Meeting"), TemplateEntry("T-WORK", "Work Note")),
        )
    }
    private val device = DeviceGraph(context, database = PenmossDatabase.inMemory(context), box = TestGraphs.box)
    private val graph = NotebookGraph(context, device, PenmossDatabase.inMemory(context), "local-test", "01JBN00000000000000000TEST", "Work", api)

    @After
    fun close() {
        app.penmoss.stopMainScope(graph.device.scope)
        graph.database.close()
        graph.device.database.close()
    }

    @Test
    fun aNewNoteTakesTheNearestFoldersTemplate() {
        val values = mapOf(
            FOLDER_TEMPLATE_PREFIX + "work" to JsonPrimitive("T-WORK"),
            FOLDER_TEMPLATE_PREFIX + "meet" to JsonPrimitive("T-MEET"),
            FOLDER_TEMPLATE_PREFIX + "gone" to JsonPrimitive(""),
            TEMPLATE_FOLDER_SETTING to JsonPrimitive("TEMPLATES"),
        )
        val parents = mapOf("y26" to "meet", "meet" to "work", "work" to null, "home" to null)
        assertEquals(listOf("meet" to "T-MEET", "work" to "T-WORK"), folderTemplatesOf(values))
        assertEquals("T-MEET", folderTemplateIdFor(values, "y26") { parents[it] })
        assertEquals("T-WORK", folderTemplateIdFor(values, "work") { parents[it] })
        assertNull(folderTemplateIdFor(values, "home") { parents[it] })
        assertNull(folderTemplateIdFor(values, null) { parents[it] })
        // A loop in the folders ends.
        assertNull(folderTemplateIdFor(emptyMap(), "a") { if (it == "a") "b" else "a" })
    }

    @Test
    fun theTableListsEachFolderWithItsTemplateAndRemoveTakesItOut() {
        runBlocking {
            graph.database.folders().put(FolderEntity("work", "Work", null, "a", "manual"))
            graph.database.folders().put(FolderEntity("meet", "Meetings", "work", "a", "manual"))
            graph.store.settings.useDeviceSettings(JsonObject(mapOf(FOLDER_TEMPLATE_PREFIX + "meet" to JsonPrimitive("T-MEET"))))
        }
        compose.setContent {
            PenmossTheme {
                TemplatesSettingsRoute(SettingsHost(device, rememberNavController(), context, notebook = graph), onBack = {})
            }
        }
        // The row shows once the setting is read, its path once the folders are: wait for both.
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Work/Meetings").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Folder Templates").performScrollTo()
        compose.onNodeWithText("Work/Meetings").assertExists()
        compose.onNodeWithText("A folder this phone doesn’t have").assertDoesNotExist()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("folderTemplate-meet").fetchSemanticsNodes().isNotEmpty() && runCatching { compose.onNodeWithText("Starts from “Meeting”").assertExists() }.isSuccess }
        compose.onNodeWithTag("folderTemplateAdd-${graph.localId}").assertExists()

        compose.onNodeWithTag("folderTemplateRemove-meet").performScrollTo().performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("folderTemplate-meet").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("No folder has a template yet").assertExists()
    }
}
