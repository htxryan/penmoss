package app.penmoss.engine.git

import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.BatchEntry
import app.penmoss.engine.api.FolderPatch
import app.penmoss.engine.api.InFolder
import app.penmoss.engine.api.SettingsChange
import app.penmoss.engine.api.stringOrNull
import app.penmoss.engine.sync.ExchangeResult
import app.penmoss.engine.sync.InMemorySyncStore
import app.penmoss.engine.sync.SyncEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * End-to-end sync scenarios over the real [GitNotebookApi], [GitEngine], and in-process Node
 * engine page (PEN-413): exercises first/incremental sync, folder lifecycle and refusals, note
 * filing and Journal daily notes, Trash/restore/purge, synced settings conflicts, and search text
 * hash deduplication without HTTP or `MockWebServer`.
 */
class GitSyncScenariosTest {
    @get:Rule
    val temp = TemporaryFolder()

    init {
        GitTestRepos.ready()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val ports = mutableListOf<NodePort>()
    private var clock = 1_761_800_000_000L

    private val seal = object : SecretSeal {
        override fun seal(plain: String) = "sealed:" + plain.reversed()

        override fun unseal(sealed: String) = sealed.removePrefix("sealed:").reversed()
    }

    @After
    fun stop() {
        ports.forEach { runCatching { it.close() } }
        scope.cancel()
    }

    private data class Harness(
        val api: GitNotebookApi,
        val engine: GitEngine,
        val store: InMemorySyncStore,
        val sync: SyncEngine,
    )

    private suspend fun openNotebook(): Harness {
        val dir = temp.newFolder()
        val remote = GitTestRepos.bare(temp.newFolder())
        val guardPort = NodeGitRunner.guard().also { ports += it }
        lateinit var notebooks: GitNotebooks
        val guard = PageGuard(guardPort, scope) { notebooks }
        val asks = OwnerAsks()
        notebooks = GitNotebooks(
            dir = File(dir, "files"),
            seal = seal,
            owner = OwnerConfirm { OwnerAnswer.Confirmed },
            guard = guard,
            identity = { GitIdentity("Ryan on the Pixel", "ryan@example.invalid") },
            now = { clock },
        )
        val added = notebooks.add(GitTestRepos.url(remote), "main", "", "Work") as AddResult.Added
        val localId = added.notebook.localId
        val entry = notebooks.entry(localId)!!
        val port = NodeGitRunner.page(File(dir, "page")).also { ports += it }
        val engine = GitEngine(localId, port, notebooks, scope, asks)
        engine.open(entry, "Penmoss for Android (Test)", front = false)
        val api = GitNotebookApi(asks) { engine }
        val store = InMemorySyncStore()
        val sync = SyncEngine(api, store) { _: ExchangeResult -> }
        return Harness(api, engine, store, sync)
    }

    @Test
    fun firstAndIncrementalSyncExchangesNotesAndConverges() = runBlocking {
        val h = openNotebook()
        val idA = "01JCN0000000000000000000A1"
        val idB = "01JCN0000000000000000000B2"
        h.store.addPending(idA, NodeGitRunner.note(idA, "Garden", "Plant tomatoes"))
        h.store.addPending(idB, NodeGitRunner.note(idB, "Groceries", "Oat milk"))

        val first = h.sync.sync()
        assertEquals(2, first.exchanged)
        assertTrue(first.complete)
        assertTrue(h.store.rows.none { it.state == InMemorySyncStore.State.PENDING })
        assertNotNull(h.store.notes.getValue(idA).cursor)
        assertNotNull(h.store.notes.getValue(idB).cursor)

        // Settle the index clock advanced by the upload, then verify a quiet pass exchanges nothing.
        h.sync.sync()
        val quiet = h.sync.sync()
        assertEquals(0, quiet.exchanged)

        // Incremental edit converges and updates title.
        h.store.addPending(
            idA,
            NodeGitRunner.retitle(idA, "Spring Garden", h.store.updates(idA, InMemorySyncStore.State.SYNCED)),
        )
        val updated = h.sync.sync()
        assertEquals(1, updated.exchanged)
        assertEquals("Spring Garden", h.api.changes(0).notes.first { it.id == idA }.title)
    }

    @Test
    fun folderLifecycleAndRefusalsWorkOverRealEnginePage() = runBlocking {
        val h = openNotebook()
        val folderId = "01JCF0000000000000000000F1"
        val childId = "01JCF0000000000000000000F2"
        val made = h.api.createFolder(folderId, "Projects", null)
        assertEquals("Projects", made.name)
        assertNull(made.parentId)

        h.api.createFolder(childId, "Sub", folderId)
        val renamed = h.api.patchFolder(folderId, FolderPatch(name = "Work", fromName = "Projects", checkName = true))
        assertEquals("Work", renamed.name)

        // Stale precondition is refused with folder_changed.
        val stale = runCatching {
            h.api.patchFolder(folderId, FolderPatch(name = "Other", fromName = "Projects", checkName = true))
        }.exceptionOrNull() as ApiException
        assertEquals("folder_changed", stale.code)

        h.api.setRootSortMode("alpha")
        val tree = h.api.tree(null)
        assertEquals("alpha", tree.rootSortMode)
        assertTrue(tree.folders.any { it.id == folderId && it.name == "Work" })
        assertTrue(tree.folders.any { it.id == childId && it.parentId == folderId })

        assertTrue(h.api.deleteFolder(folderId))
        val afterDelete = h.api.tree(null)
        assertFalse(afterDelete.folders.any { it.id == folderId })
    }

    @Test
    fun noteFilingAndDailyNoteLandInExpectedFolders() = runBlocking {
        val h = openNotebook()
        val folderA = "01JCF0000000000000000000A1"
        val folderB = "01JCF0000000000000000000B2"
        val noteId = "01JCN0000000000000000000N1"
        h.api.createFolder(folderA, "Inbox", null)
        h.api.createFolder(folderB, "Archive", null)
        h.store.addPending(noteId, NodeGitRunner.note(noteId, "Soup", "Leeks and potatoes"))
        h.sync.sync()

        assertEquals(folderA, h.api.moveNote(noteId, folderA).folderId)
        // Stale from-folder precondition is refused with note_moved.
        val movedRefusal = runCatching {
            h.api.moveNote(noteId, folderB, from = InFolder(null))
        }.exceptionOrNull() as ApiException
        assertEquals("note_moved", movedRefusal.code)

        // Matching precondition succeeds.
        assertEquals(folderB, h.api.moveNote(noteId, folderB, from = InFolder(folderA)).folderId)

        // Daily note creates and files under Journal/2026/10.
        val daily = h.api.dailyNote(date = "2026-10-21", period = "daily")
        val tree = h.api.tree(null)
        val dailyEntry = tree.notes.first { it.id == daily.id }
        assertEquals("daily", dailyEntry.kind)
        assertEquals("2026-10-21", dailyEntry.period)
        assertNotNull(dailyEntry.folderId)
        assertTrue(tree.folders.any { it.name == "Journal" })
    }

    @Test
    fun trashRestoreAndPurgeWorkWithOwnerConfirmation() = runBlocking {
        val h = openNotebook()
        val folderId = "01JCF0000000000000000000T1"
        val noteId = "01JCN0000000000000000000T1"
        h.api.createFolder(folderId, "Garden", null)
        h.store.addPending(noteId, NodeGitRunner.note(noteId, "Seed list", "Basil and dill"))
        h.sync.sync()
        h.api.moveNote(noteId, folderId)

        val initialSeq = h.api.changes(0).notes.first { it.id == noteId }.seq
        val trashed = h.api.trashNote(noteId, initialSeq)
        assertEquals(folderId, trashed.folderId)
        assertTrue(h.api.trash().any { it.id == noteId })
        assertTrue(h.api.changes(0).notes.first { it.id == noteId }.deleted)

        val restored = h.api.restoreNote(noteId)
        assertTrue(restored.restored)
        assertEquals(folderId, restored.folderId)
        assertFalse(h.api.trash().any { it.id == noteId })
        assertFalse(h.api.changes(0).notes.first { it.id == noteId }.deleted)

        // Trashing again and purging permanently removes the note with owner confirmation.
        val currentSeq = h.api.changes(0).notes.first { it.id == noteId }.seq
        h.api.trashNote(noteId, currentSeq)
        h.api.purgeNote(noteId)
        assertFalse(h.api.trash().any { it.id == noteId })
        assertTrue(h.api.changes(0).notes.first { it.id == noteId }.purged)
    }

    @Test
    fun settingsSyncEnforcesBasePreconditionAndReportsCurrentSettings() = runBlocking {
        val h = openNotebook()
        val saved = h.api.putSettings(
            SettingsChange(
                set = JsonObject(mapOf("timeZone" to JsonPrimitive("Asia/Tokyo"))),
                base = JsonObject(mapOf("timeZone" to JsonNull)),
            ),
        )
        assertTrue(saved.changed)
        assertEquals("Asia/Tokyo", saved.settings["timeZone"].stringOrNull)
        assertEquals("Asia/Tokyo", h.api.tree(null).settings["timeZone"].stringOrNull)

        // Sending a second update against the stale null base is refused with setting_changed.
        val conflict = runCatching {
            h.api.putSettings(
                SettingsChange(
                    set = JsonObject(mapOf("timeZone" to JsonPrimitive("Europe/London"))),
                    base = JsonObject(mapOf("timeZone" to JsonNull)),
                ),
            )
        }.exceptionOrNull() as ApiException
        assertEquals("setting_changed", conflict.code)
        assertEquals(listOf("timeZone"), conflict.keys)
        assertEquals("Asia/Tokyo", h.api.tree(null).settings["timeZone"].stringOrNull)
    }

    @Test
    fun batchTextAndTextHashDeduplicateUnchangedPlainText() = runBlocking {
        val h = openNotebook()
        val noteId = "01JCN0000000000000000000S1"
        h.store.addPending(noteId, NodeGitRunner.note(noteId, "Recipes", "Lemon tart with basil"))
        h.sync.sync()

        val first = h.api.batch(listOf(BatchEntry(id = noteId, text = true))).notes.single()
        assertNotNull(first.text)
        assertTrue(first.text!!.contains("Lemon tart"))
        assertNotNull(first.textHash)

        // Asking again with the matching textHash omits the body text.
        val second = h.api.batch(listOf(BatchEntry(id = noteId, text = true, textHash = first.textHash))).notes.single()
        assertNull(second.text)
        assertEquals(first.textHash, second.textHash)
    }
}
