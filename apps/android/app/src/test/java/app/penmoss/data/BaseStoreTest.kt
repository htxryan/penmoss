package app.penmoss.data

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.api.TreeFolder
import app.penmoss.engine.api.TreeNote
import app.penmoss.ui.common.Items
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Bases on the phone (PEN-27): the tree and `/sync/changes` name them, the folder's rows show
 * them with their icon, and the note lists (wikilinks, search, the Notes count) leave them out.
 */
@RunWith(AndroidJUnit4::class)
class BaseStoreTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore

    @Before
    fun open() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 5_000 })
    }

    @After
    fun close() = db.close()

    private suspend fun reading() {
        store.saveTree(
            SyncTree(
                hash = "h1",
                folders = listOf(TreeFolder("books", "Books", position = "a0")),
                notes = listOf(TreeNote("dune", "books", "a0"), TreeNote("reading", "books", "a1", kind = "base")),
            ),
        )
        store.saveChanges(
            ChangesPage(
                2,
                notes = listOf(
                    ChangedNote("dune", 1, "Dune", "A desert planet", 1_000),
                    ChangedNote("reading", 2, "Reading", "", 2_000, kind = "base"),
                ),
            ),
        )
    }

    @Test
    fun theTreeAndChangesNameABaseAndItsRowShowsItsIcon() = runTest {
        reading()
        assertEquals("base", db.notes().note("reading")?.kind)
        assertEquals("note", db.notes().note("dune")?.kind)
        val rows = db.notes().list()
        val (_, items) = Items.folder("books", "manual", db.folders().observeAll().first(), rows, now = 5_000)
        assertEquals(listOf("dune" to false, "reading" to true), items.map { it.id to it.base })
    }

    @Test
    fun aRowWithNoKindKeepsTheBaseItIs() = runTest {
        reading()
        store.saveChanges(ChangesPage(3, notes = listOf(ChangedNote("reading", 3, "Reading List", "", 3_000))))
        assertEquals("base", db.notes().note("reading")?.kind)
    }

    @Test
    fun noteListsLeaveBasesOut() = runTest {
        reading()
        assertEquals(1, db.notes().liveCount())
        assertEquals(listOf("dune"), db.notes().observeDirectory().first().map { it.id })
        assertTrue(OfflineSearch(db).search("Reading").none { it.noteId == "reading" })
        assertFalse(OfflineSearch(db).search("Dune").none { it.noteId == "dune" })
    }

    @Test
    fun trashShowsABaseAsOne() = runTest {
        reading()
        store.saveChanges(ChangesPage(3, notes = listOf(ChangedNote("reading", 3, "Reading", "", 3_000, deleted = true, kind = "base"))))
        assertEquals(listOf("reading" to "base"), db.notes().observeTrash().first().map { it.id to it.kind })
    }

    @Test
    fun theTreeNamesPluginItemsAndRepairsLegacyNoteRows() = runTest {
        db.settings().put(SettingEntity("treeHash", "h-legacy"))
        db.notes().insertIgnore(NoteEntity("plan", title = "Plan", clock = 5))
        // A build upgrading from one whose saveTree dropped plugin kinds re-reads the tree once.
        assertNull(store.treeHash())
        store.saveTree(
            SyncTree(
                hash = "h-legacy",
                folders = listOf(TreeFolder("plans", "Plans", position = "a0")),
                notes = listOf(
                    TreeNote("plan", "plans", "a0", kind = "app.penmoss.pages/page"),
                    TreeNote("fresh", "plans", "a1", kind = "app.penmoss.pages/page"),
                ),
            ),
        )
        assertEquals("app.penmoss.pages/page", db.notes().note("plan")?.kind)
        assertEquals("app.penmoss.pages/page", db.notes().note("fresh")?.kind)
        assertEquals("h-legacy", store.treeHash())
    }

    @Test
    fun onlyKnownKindsLand() {
        assertEquals("base", noteKind("base"))
        assertEquals("daily", noteKind("daily"))
        assertEquals("app.penmoss.pages/page", noteKind("app.penmoss.pages/page"))
        assertEquals("note", noteKind("canvas"))
        assertEquals("note", noteKind(null))
    }
}
