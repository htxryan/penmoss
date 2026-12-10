package app.penmoss.ui.plugins

import android.os.Looper
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.navigation.compose.rememberNavController
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.work.Configuration
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.WorkManagerTestInitHelper
import app.penmoss.DeviceGraph
import app.penmoss.PenmossApp
import app.penmoss.TestGraphs
import app.penmoss.data.PenmossDatabase
import app.penmoss.stopMainScope
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.settings.SettingsHost
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Same Plugins in Every Notebook on the phone (PEN-338): with two notebooks Settings → Plugins
 * starts with the toggle, naming the primary; on, it shows one group, Every Notebook, and the
 * phone keeps the choice.
 */
@RunWith(AndroidJUnit4::class)
@Config(application = PenmossApp::class)
class SamePluginsSettingsTest {
    @get:Rule
    val compose = createComposeRule()

    private val app: PenmossApp = ApplicationProvider.getApplicationContext()
    private lateinit var main: DeviceGraph
    private val roomQueries = Executors.newSingleThreadExecutor()
    private val roomTransactions = Executors.newSingleThreadExecutor()

    @After
    fun close() {
        if (::main.isInitialized) {
            main.gitIfAny?.setSamePlugins(false)
            stopMainScope(main.scope)
        }
        repeat(3) {
            shadowOf(Looper.getMainLooper()).idle()
            listOf(roomQueries, roomTransactions).forEach { it.submit {}.get(5, TimeUnit.SECONDS) }
        }
        if (::main.isInitialized) main.database.close()
        roomQueries.shutdown()
        roomTransactions.shutdown()
        TestGraphs.forgetNotebooks(app)
    }

    @Test
    fun theToggleNamesThePrimaryAndOnShowsOneGroupForEveryNotebook() {
        TestGraphs.forgetNotebooks(app)
        WorkManagerTestInitHelper.initializeTestWorkManager(app, Configuration.Builder().setExecutor(SynchronousExecutor()).build())
        main = TestGraphs.app(app) {
            Room.inMemoryDatabaseBuilder(app, PenmossDatabase::class.java)
                .setQueryExecutor(roomQueries).setTransactionExecutor(roomTransactions).build()
        }
        app.useGraph(main)
        val first = TestGraphs.addNotebook(app, main, "Garden")
        TestGraphs.addNotebook(app, main, "Work")
        val hub = main.gitIfAny!!
        val primary = main.git.graph(hub.journal() ?: first)
        compose.setContent {
            PenmossTheme {
                PluginsSettingsRoute(SettingsHost(main, rememberNavController(), app, notebook = main.git.graph(first)), onBack = {})
            }
        }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("Same Plugins in Every Notebook").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Every notebook uses ${primary.name}’s plugins.").assertExists()
        compose.onNodeWithText("Garden").assertExists()
        compose.onNodeWithText("Work").assertExists()
        compose.onNodeWithTag("pluginsSame").assertIsOff()

        compose.onNodeWithTag("pluginsSame").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Every Notebook").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("pluginsSame").assertIsOn()
        assertTrue(hub.samePlugins.value)
        // One group, the primary's: the other notebook's own heading is gone.
        val other = if (primary.name == "Garden") "Work" else "Garden"
        assertEquals(0, compose.onAllNodesWithText(other).fetchSemanticsNodes().size)
    }
}
