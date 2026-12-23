package app.penmoss.data

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** A list of more rows than one cursor window holds (2 MB), read while a sync writes the same table. */
@RunWith(AndroidJUnit4::class)
class LongListReadTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore

    @Before
    fun open() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 1_000 })
    }

    @After
    fun close() = db.close()

    @Test
    fun aLongListIsReadWholeWhileNotesGoToTrash() = runBlocking {
        val words = "word ".repeat(200)
        fun note(n: Int, clock: Long, deleted: Boolean = false) = ChangedNote("note$n", clock, "Note $n", words, updatedAt = n.toLong(), deleted = deleted)
        store.saveChanges(ChangesPage(1, notes = (1..NOTES).map { note(it, 1) }))
        // Notes leave the list, and come back, from its front to its end.
        val sync = launch(Dispatchers.IO) {
            var clock = 1L
            while (true) {
                for (part in (NOTES downTo 1).chunked(200)) {
                    clock++
                    store.saveChanges(ChangesPage(clock, notes = part.map { note(it, clock, deleted = clock % 2 == 0L) }))
                }
            }
        }
        repeat(12) {
            val ids = db.notes().list().map { it.id }
            assertEquals(ids.size, ids.toSet().size)
            // Whole parts of 200 come and go together, never some of one.
            assertEquals(0, ids.size % 200)
        }
        sync.cancelAndJoin()
    }

    private companion object {
        /** 31 parts, an odd number, so each part goes one round and comes back the next. */
        const val NOTES = 6_200
    }
}
