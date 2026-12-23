package app.penmoss.data

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.api.TreeFolder
import app.penmoss.engine.api.TreeNote
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** A page of `changes`, whose notes are asked about together ([RoomSyncStore.saveChanges]). */
@RunWith(AndroidJUnit4::class)
class ChangesPageTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore

    @Before
    fun open() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 1_000 })
    }

    @After
    fun close() = db.close()

    /** Notes listed by the tree and never read, held, edited here, new, trashed: in one page, or a page each. */
    @Test
    fun aPageOfChangesIsStoredAsEachRowAlone() = runTest {
        val rows = listOf(
            ChangedNote("listed", 5, "Listed", updatedAt = 10, tags = listOf("t"), links = listOf("held"), unresolved = listOf("Trip")),
            ChangedNote("held", 5, "Held 2", updatedAt = 20, tags = listOf("new"), links = listOf("listed")),
            ChangedNote("edited", 5, "Older Title", updatedAt = 30, tags = listOf("theirs")),
            ChangedNote("fresh", 5, "Fresh", updatedAt = 40, tags = listOf("a", "b"), kind = "daily", period = "2026-12-23"),
            ChangedNote("gone", 5, purged = true),
            ChangedNote("late", 2, "Late", updatedAt = 1, tags = listOf("late")),
            ChangedNote("moved", 5, "Moved", updatedAt = 50, deleted = true),
        )
        suspend fun after(save: suspend (NoteStore) -> Unit): List<Any?> {
            val database = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
            try {
                val here = NoteStore(database, now = { 1_000 })
                here.saveTree(SyncTree(hash = "h", folders = listOf(TreeFolder("f", "F")), notes = listOf(TreeNote("listed", null, "a0"))))
                here.saveChanges(
                    ChangesPage(
                        4,
                        notes = listOf(
                            ChangedNote("held", 1, "Held", updatedAt = 1, tags = listOf("old"), links = listOf("gone"), unresolved = listOf("Old")),
                            ChangedNote("edited", 1, "Mine", updatedAt = 1, tags = listOf("mine")),
                            ChangedNote("gone", 1, "Gone", updatedAt = 1),
                            ChangedNote("late", 3, "Newer", updatedAt = 3, tags = listOf("newer")),
                            ChangedNote("moved", 1, "Moved", updatedAt = 1),
                        ),
                    ),
                )
                here.editor.addPending("edited", "EDIT", null)
                here.placement.moveNote("moved", "f")
                save(here)
                val ids = rows.map { it.id }
                return ids.map { database.notes().note(it) } + ids.map { database.search().tagsOf(it) } +
                    ids.map { database.noteLinks().targetsOf(it) } + ids.map { database.noteLinks().titlesOf(it) }
            } finally {
                database.close()
            }
        }
        val together = after { it.saveChanges(ChangesPage(5, notes = rows)) }
        assertEquals(after { here -> rows.forEach { here.saveChanges(ChangesPage(5, notes = listOf(it))) } }, together)
        val notes = together.filterIsInstance<NoteEntity>().associateBy { it.id }
        assertEquals("Mine", notes.getValue("edited").title)
        assertEquals("Newer", notes.getValue("late").title)
        assertEquals("daily", notes.getValue("fresh").kind)
        assertFalse(notes.getValue("moved").toFile)
        // Tags, in the rows' order: the held note's replaced, the edited and the late ones kept.
        assertEquals(
            listOf(listOf("t"), listOf("new"), listOf("mine"), listOf("a", "b")),
            together.subList(rows.size, rows.size + 4),
        )
        assertEquals(listOf("newer"), together[rows.size + 5])
        // Links: the held note's old one and its old title have gone.
        assertEquals(listOf("listed"), together[2 * rows.size + 1])
        assertEquals(emptyList<String>(), together[3 * rows.size + 1])
    }

    @Test
    fun aPageOfMoreRowsThanOneQuestionTakesIsStoredWhole() = runTest {
        val rows = (1..1_100).map { ChangedNote("n$it", 1, "Note $it", updatedAt = it.toLong()) }
        store.saveChanges(ChangesPage(1, notes = rows))
        assertEquals(1_100, store.editor.noteCount())
        // The same rows again, now held.
        store.saveChanges(ChangesPage(2, notes = rows.map { it.copy(clock = 2, title = "${it.title}!") }))
        assertEquals("Note 1100!", store.editor.noteTitle("n1100"))
    }
}
