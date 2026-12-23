package app.penmoss.data

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.api.TreeFolder
import app.penmoss.engine.api.TreeNote
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** A folder's rows, read alone ([EditorStore.observeListIn]): the ones the whole list has for it. */
@RunWith(AndroidJUnit4::class)
class ListInFolderTest {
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
    fun aFolderAndTheTopLevelReadTheirOwnNotes() = runTest {
        store.saveTree(
            SyncTree(
                hash = "h",
                folders = listOf(TreeFolder("f", "F"), TreeFolder("inside", "Inside", parentId = "f")),
                notes = listOf(
                    TreeNote("top", null, "a0"),
                    TreeNote("older", "f", "a0"),
                    TreeNote("newer", "f", "a1"),
                    TreeNote("deeper", "inside", "a0"),
                    TreeNote("trashed", "f", "a2"),
                    TreeNote("gone", null, "a1"),
                ),
            ),
        )
        store.saveChanges(
            ChangesPage(
                2,
                notes = listOf(
                    ChangedNote("top", 1, "Top", updatedAt = 1),
                    ChangedNote("older", 1, "Older", updatedAt = 1),
                    ChangedNote("newer", 1, "Newer", updatedAt = 2),
                    ChangedNote("deeper", 1, "Deeper", updatedAt = 3),
                    ChangedNote("trashed", 1, "Trashed", updatedAt = 4, deleted = true),
                    ChangedNote("gone", 1, purged = true),
                ),
            ),
        )
        val all = store.editor.observeList().first()
        suspend fun ids(folderId: String?): List<String> {
            val rows = store.editor.observeListIn(folderId).first()
            assertEquals(all.filter { it.folderId == folderId }, rows)
            return rows.map { it.id }
        }
        assertEquals(listOf("top"), ids(null))
        assertEquals(listOf("newer", "older"), ids("f"))
        assertEquals(listOf("deeper"), ids("inside"))
        assertEquals(emptyList<String>(), ids("unknown"))
    }
}
