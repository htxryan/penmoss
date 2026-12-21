package app.penmoss.sync

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.sync.SyncEngine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Tag metadata sync and no-text batch exchange (T40 P6, A1997): `/sync/changes` keeps `note_tags`
 * current for the offline tag browser and filters, while `/sync/batch` no longer requests plain
 * text now that search queries the notebook's in-process engine page directly.
 */
@RunWith(AndroidJUnit4::class)
class SearchSyncTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val penmoss = SyncNotebookFake()

    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore
    private lateinit var engine: SyncEngine

    @Before
    fun setUp() {
        db = PenmossDatabase.inMemory(context)
        store = NoteStore(db)
        engine = SyncEngine(penmoss, store)
    }

    @After
    fun tearDown() {
        db.close()
    }

    @Test
    fun syncKeepsTagsCurrentWithoutRequestingPlainTextOverBatch() = runBlocking {
        penmoss.write("a", "Garden plan", "Tomatoes along the fence and basil by the door", tags = listOf("garden", "spring"))
        penmoss.write("b", "Groceries", "Oat milk and lemons", tags = listOf("home"))
        engine.sync(prefetch = true)
        penmoss.online = false

        assertEquals(listOf("a"), store.index.observeTagged("garden").first().map { it.id })
        assertEquals(listOf("b"), store.index.observeTagged("home").first().map { it.id })
        assertEquals(listOf("garden", "home", "spring"), store.index.observeTagCounts().first().map { it.tag })
        // Search runs on the engine page (A1997), so batch exchanges never ask for plain text.
        assertTrue(penmoss.textAsks.isEmpty())
        assertEquals(listOf("a" to false, "b" to false).toSet(), penmoss.batchEntries.toSet())
    }

    @Test
    fun syncNoteAndSteadyResyncNeverAskForPlainText() = runBlocking {
        penmoss.write("a", "Plan", "steady text")
        engine.sync(prefetch = true)
        val batchesAfterFirst = penmoss.batches.get()

        // A pass with nothing changed exchanges nothing.
        engine.sync(prefetch = true)
        assertEquals(batchesAfterFirst, penmoss.batches.get())
        assertTrue(penmoss.textAsks.isEmpty())

        // Opening or editing a note exchanges updates without asking for plain text.
        store.editor.addPending("a", "UEhPTkU=", store.editor.note("a")!!.epoch)
        val result = engine.syncNote("a")!!
        assertNull(result.text)
        assertTrue(penmoss.textAsks.isEmpty())

        engine.syncNote("a")
        assertTrue(penmoss.textAsks.isEmpty())
    }
}
