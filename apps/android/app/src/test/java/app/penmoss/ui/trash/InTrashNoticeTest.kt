package app.penmoss.ui.trash

import android.content.Context
import android.os.Looper
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.TestGraphs
import app.penmoss.data.DeviceDatabase
import app.penmoss.data.NoteEntity
import app.penmoss.security.SecretBox
import app.penmoss.stopMainScope
import app.penmoss.ui.common.PenmossTheme
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.CopyOnWriteArrayList

/** An open note that is in Trash says so, with Restore (A2038, A2041). */
@RunWith(AndroidJUnit4::class)
class InTrashNoticeTest {
    @get:Rule
    val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var graph: NotebookGraph

    @Before
    fun open() {
        val box = object : SecretBox {
            override fun seal(plain: ByteArray) = plain

            override fun open(sealed: ByteArray) = sealed
        }
        graph = TestGraphs.notebook(context, DeviceGraph(context, database = DeviceDatabase.inMemory(context), box = box))
        runBlocking { graph.database.notes().insert(NoteEntity("n1", title = "Soup")) }
    }

    @After
    fun close() {
        stopMainScope(graph.device.scope)
        graph.database.close()
        graph.device.database.close()
    }

    /** Waits with the main thread's work done, where the restore runs. */
    private fun await(condition: () -> Boolean) = compose.waitUntil(5_000) {
        shadowOf(Looper.getMainLooper()).idle()
        condition()
    }

    @Test
    fun aNoteTrashedWhileItIsOpenSaysSoAndRestoresFromThere() {
        val said = CopyOnWriteArrayList<Said>()
        compose.setContent { PenmossTheme { InTrashNotice(graph, "n1", "base") { said += it } } }
        compose.waitForIdle()
        compose.onNodeWithTag("inTrash").assertDoesNotExist()
        runBlocking { graph.store.trash.moveToTrash("n1") }
        await { compose.onAllNodes(hasTestTag("inTrash")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("This base is in Trash.").assertExists()
        compose.onNodeWithTag("inTrashRestore").performClick()
        await { said.isNotEmpty() && compose.onAllNodes(hasTestTag("inTrash")).fetchSemanticsNodes().isEmpty() }
        assertEquals(listOf(Said("Restored from Trash", SnackbarTone.Done)), said.toList())
        assertEquals(false, runBlocking { graph.store.editor.note("n1")!!.deleted })
        // Restored elsewhere just before: said, not an error.
        assertEquals(Said("This note isn’t in Trash any more.", SnackbarTone.Info), runBlocking { restoreHere(graph.store, "n1", "note") {} })
    }
}
