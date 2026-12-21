package app.penmoss.engine.sync

import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.BatchEntry
import app.penmoss.engine.api.BatchNoteReply
import app.penmoss.engine.api.BatchReply
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.api.TreeFolder
import app.penmoss.engine.api.TreeNote
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The sync engine against a fake [app.penmoss.engine.api.NotebookApi] (T32, A280, PEN-413): what
 * it asks for, in what order, and what it keeps. The updates are made-up strings: the engine must
 * move them without reading them.
 */
class SyncEngineTest {
    private val treeCalls = mutableListOf<String?>()
    private val changesCalls = mutableListOf<Long>()
    private val batchCalls = mutableListOf<List<BatchEntry>>()
    private var onTree: (String?) -> SyncTree = { SyncTree("h", unchanged = true) }
    private var onChanges: (Long) -> ChangesPage = { ChangesPage(0, false, emptyList()) }
    private var onBatch: (List<BatchEntry>) -> BatchReply = { BatchReply(emptyList()) }

    private lateinit var store: InMemorySyncStore
    private lateinit var engine: SyncEngine
    private val exchanged = mutableListOf<ExchangeResult>()

    @Before
    fun start() {
        treeCalls.clear()
        changesCalls.clear()
        batchCalls.clear()
        exchanged.clear()
        store = InMemorySyncStore()
        val api = object : FakeNotebookApi() {
            override suspend fun tree(since: String?): SyncTree {
                treeCalls += since
                return onTree(since)
            }

            override suspend fun changes(since: Long): ChangesPage {
                changesCalls += since
                return onChanges(since)
            }

            override suspend fun batch(notes: List<BatchEntry>): BatchReply {
                batchCalls += notes
                return onBatch(notes)
            }
        }
        engine = SyncEngine(api, store) { exchanged += it }
    }

    @Test
    fun firstSyncFetchesTheTreeEveryChangeAndTheNotesWhole() = runTest {
        onTree = { since ->
            if (since == "h1") SyncTree("h1", unchanged = true)
            else SyncTree(
                hash = "h1",
                rootSortMode = "manual",
                folders = listOf(TreeFolder("f", "Projects")),
                notes = listOf(TreeNote("a", folderId = "f")),
            )
        }
        onChanges = { since ->
            when (since) {
                0L -> ChangesPage(5, true, listOf(ChangedNote("a", 5, title = "A", updatedAt = 50)))
                5L -> ChangesPage(7, false, listOf(ChangedNote("b", 7, title = "B", updatedAt = 70)))
                else -> ChangesPage(7, false, emptyList())
            }
        }
        onBatch = { notes ->
            BatchReply(notes.map { BatchNoteReply(it.id, epoch = "e", update = "WHOLE-${it.id}", stateVector = "SV-${it.id}") })
        }

        val report = engine.sync()
        assertTrue(report.treeChanged)
        assertEquals(2, report.notesChanged)
        assertEquals(2, report.exchanged)
        assertTrue(report.complete)
        assertEquals("h1", store.tree?.hash)
        assertEquals(7L, store.clock)
        // Newest first, and with no cursor: the whole note.
        val sent = batchCalls.single()
        assertEquals(listOf("b", "a"), sent.map { it.id })
        assertTrue(sent.all { it.stateVector == null && it.update.isNullOrEmpty() })
        assertEquals(listOf("WHOLE-a"), store.updates("a", InMemorySyncStore.State.SYNCED))
        assertEquals("SV-a", store.notes.getValue("a").cursor)
        assertEquals(2, exchanged.size)

        // Nothing changed: the second pass sends the tree hash and the clock, and no batch.
        treeCalls.clear()
        batchCalls.clear()
        val again = engine.sync()
        assertFalse(again.treeChanged)
        assertEquals(0, again.exchanged)
        assertTrue(batchCalls.isEmpty())
        assertEquals("h1", treeCalls.single())
    }

    @Test
    fun uploadsUnconfirmedEditsWithTheCursorAndKeepsTheReply() = runTest {
        onTree = { SyncTree("h", unchanged = true) }
        onChanges = { ChangesPage(3, false, listOf(ChangedNote("n", 3, title = "N"))) }
        store.notes["n"] = InMemorySyncStore.Note("n", clock = 3, contentClock = 3, cursor = "SV1", epoch = "e")
        store.tree = SyncTree("h")
        val p1 = store.addPending("n", "EDIT1")
        store.addPending("n", "EDIT2")
        onBatch = {
            BatchReply(listOf(BatchNoteReply("n", epoch = "e", update = "DIFF", stateVector = "SV2")))
        }

        engine.sync()
        val entry = batchCalls.single().single()
        assertEquals("SV1", entry.stateVector)
        assertEquals(listOf("EDIT1", "EDIT2"), entry.update)
        assertEquals("e", entry.epoch)
        assertEquals(emptyList<String>(), store.updates("n", InMemorySyncStore.State.PENDING))
        assertEquals(listOf("DIFF"), store.updates("n", InMemorySyncStore.State.SYNCED))
        assertEquals("SV2", store.notes.getValue("n").cursor)
        assertTrue(store.rows.none { it.id == p1 })
    }

    @Test
    fun aDeferredNoteWaitsForTheNextPassAndKeepsItsCursor() = runTest {
        onTree = { SyncTree("h", unchanged = true) }
        onChanges = { ChangesPage(2, false, listOf(ChangedNote("n", 2))) }
        store.notes["n"] = InMemorySyncStore.Note("n", contentClock = 1, cursor = "SV1")
        onBatch = { BatchReply(listOf(BatchNoteReply("n", epoch = "e", update = "", deferred = true))) }
        val report = engine.sync()
        assertEquals(1, report.retried)
        assertEquals(1, batchCalls.size)
        assertEquals("SV1", store.notes.getValue("n").cursor)
        assertEquals(1L, store.notes.getValue("n").contentClock)
    }

    @Test
    fun syncsTheOpenNoteAlone() = runTest {
        store.notes["n"] = InMemorySyncStore.Note("n", cursor = "SV1", epoch = "e")
        store.addPending("n", "EDIT")
        onBatch = { BatchReply(listOf(BatchNoteReply("n", epoch = "e", update = "ECHO", stateVector = "SV2"))) }
        val result = engine.syncNote("n")
        assertEquals(ExchangeResult.Kind.APPLIED, result?.kind)
        assertEquals("ECHO", exchanged.single().append)
        assertTrue(changesCalls.isEmpty())
    }

    @Test
    fun pollingTheOpenNoteExchangesItOnlyWhenItChanged() = runTest {
        store.notes["n"] = InMemorySyncStore.Note("n", clock = 3, contentClock = 3, cursor = "SV1", epoch = "e")
        store.clock = 3
        var page = ChangesPage(3, false, emptyList())
        onChanges = { page }
        onBatch = { BatchReply(listOf(BatchNoteReply("n", epoch = "e", update = "DIFF", stateVector = "SV2"))) }

        assertNull(engine.refreshNote("n"))
        assertTrue(batchCalls.isEmpty())

        // Changed on another device and indexed: now it is exchanged.
        page = ChangesPage(4, false, listOf(ChangedNote("n", 4, title = "N")))
        assertEquals(ExchangeResult.Kind.APPLIED, engine.refreshNote("n")?.kind)
        assertEquals(1, batchCalls.size)

        // An unsent edit is exchanged even when nothing changed in the notebook.
        page = ChangesPage(4, false, emptyList())
        store.addPending("n", "EDIT")
        engine.refreshNote("n")
        assertEquals(2, batchCalls.size)
    }

    /** A fake notebook that applies whatever it is sent and echoes it, saying how much it applied. */
    private fun applyingNotebook(refuse: (List<BatchEntry>) -> String? = { null }): (List<BatchEntry>) -> BatchReply = { entries ->
        refuse(entries)?.let { code -> throw ApiException(code, code) }
        BatchReply(
            entries.map { entry ->
                BatchNoteReply(
                    id = entry.id,
                    epoch = "e",
                    update = "ECHO",
                    stateVector = "SV-${entry.id}",
                    applied = entry.update.orEmpty().size,
                )
            },
        )
    }

    @Test
    fun aNoteWithMoreEditsThanOneRequestTakesSyncsThemAll() = runTest {
        // A minute or more of offline typing (B1): more edits than one batch takes at once.
        store.notes["n"] = InMemorySyncStore.Note("n", cursor = "SV1", epoch = "e")
        repeat(250) { store.addPending("n", "EDIT$it", epoch = "e") }
        onBatch = applyingNotebook { entries -> if (entries.any { it.update.orEmpty().size > 200 }) ApiException.INVALID_REQUEST else null }

        assertEquals(ExchangeResult.Kind.APPLIED, engine.syncNote("n")?.kind)
        assertEquals(listOf(200, 50), batchCalls.map { it.single().update.orEmpty().size })
        assertEquals(emptyList<String>(), store.updates("n", InMemorySyncStore.State.PENDING))
        assertEquals(emptyList<String>(), store.updates("n", InMemorySyncStore.State.CONFLICT))
    }

    @Test
    fun aPassAlsoSendsEveryEditOfALongRun() = runTest {
        onTree = { SyncTree("h", unchanged = true) }
        onChanges = { ChangesPage(0, false, emptyList()) }
        store.notes["n"] = InMemorySyncStore.Note("n", cursor = "SV1", epoch = "e", contentClock = 0)
        repeat(450) { store.addPending("n", "EDIT$it") }
        onBatch = applyingNotebook()
        assertTrue(engine.sync().complete)
        assertEquals(listOf(200, 200, 50), batchCalls.map { it.single().update.orEmpty().size })
        assertEquals(emptyList<String>(), store.updates("n", InMemorySyncStore.State.PENDING))
    }

    @Test
    fun oneNoteTheServerRefusesDoesNotHoldTheOthersBack() = runTest {
        onTree = { SyncTree("h", unchanged = true) }
        onChanges = { ChangesPage(0, false, emptyList()) }
        for (id in listOf("a", "b", "c")) {
            store.notes[id] = InMemorySyncStore.Note(id, cursor = "SV1", epoch = "e", contentClock = 0)
            store.addPending(id, "EDIT-$id")
        }
        // Any request carrying `b` is refused whole, as for a malformed entry.
        onBatch = applyingNotebook { entries ->
            if (entries.any { it.id == "b" }) ApiException.INVALID_REQUEST else null
        }
        val report = engine.sync()
        assertEquals(2, report.exchanged)
        assertEquals(1, report.retried)
        assertEquals(emptyList<String>(), store.updates("a", InMemorySyncStore.State.PENDING))
        assertEquals(emptyList<String>(), store.updates("c", InMemorySyncStore.State.PENDING))
        assertEquals(listOf("EDIT-b"), store.updates("b", InMemorySyncStore.State.PENDING))
        // The whole batch, then each note alone.
        assertEquals(listOf(3, 1, 1, 1), batchCalls.map { it.size })
    }

    @Test
    fun aRequestTooLargeIsHalvedDownToFewerEditsOfOneNote() = runTest {
        store.notes["n"] = InMemorySyncStore.Note("n", cursor = "SV1", epoch = "e")
        repeat(100) { store.addPending("n", "EDIT$it") }
        // As if the edits were large: more than 30 in a request is over the limit.
        onBatch = applyingNotebook { entries -> if (entries.sumOf { it.update.orEmpty().size } > 30) ApiException.TOO_LARGE else null }
        engine.syncNote("n")
        assertEquals(emptyList<String>(), store.updates("n", InMemorySyncStore.State.PENDING))
        val sizes = batchCalls.map { it.single().update.orEmpty().size }
        // Halved until accepted; the rest follow in later requests.
        assertEquals(listOf(100, 50, 25), sizes.take(3))
        assertEquals(100, sizes.filter { it <= 30 }.sum())
    }

    @Test
    fun manyNotesTooLargeTogetherAreSplitAcrossRequests() = runTest {
        onTree = { SyncTree("h", unchanged = true) }
        onChanges = { ChangesPage(0, false, emptyList()) }
        for (i in 1..8) {
            store.notes["n$i"] = InMemorySyncStore.Note("n$i", cursor = "SV1", epoch = "e", contentClock = 0)
            store.addPending("n$i", "EDIT$i")
        }
        onBatch = applyingNotebook { entries -> if (entries.size > 2) ApiException.TOO_LARGE else null }
        assertEquals(8, engine.sync().exchanged)
        assertTrue(store.rows.none { it.state == InMemorySyncStore.State.PENDING })
    }

    @Test
    fun aRestoreKeepsApartTheEditsStoredWhileItsRequestWasOut() = runTest {
        store.notes["n"] = InMemorySyncStore.Note("n", cursor = "SV1", epoch = "e1")
        store.addPending("n", "SENT", epoch = "e1")
        onBatch = {
            // The editor stores another edit of the e1 copy while the request is out (S3).
            store.addPending("n", "TYPED-MEANWHILE", epoch = "e1")
            BatchReply(listOf(BatchNoteReply("n", epoch = "e2", update = "WHOLE", stateVector = "SV9", error = "Epoch mismatch")))
        }
        assertEquals(ExchangeResult.Kind.RESET, engine.syncNote("n")?.kind)
        assertEquals(listOf("SENT", "TYPED-MEANWHILE"), store.updates("n", InMemorySyncStore.State.CONFLICT))
        assertEquals(emptyList<String>(), store.updates("n", InMemorySyncStore.State.PENDING))
        assertEquals(listOf("WHOLE"), store.updates("n", InMemorySyncStore.State.SYNCED))
        // And nothing from before the restore is sent afterwards.
        store.addPending("n", "LATE-OLD-COPY", epoch = "e1")
        store.addPending("n", "NEW-COPY", epoch = "e2")
        onBatch = applyingNotebook()
        engine.syncNote("n")
        val last = batchCalls.last().single()
        assertEquals(listOf("NEW-COPY"), last.update)
        assertTrue("LATE-OLD-COPY" in store.updates("n", InMemorySyncStore.State.CONFLICT))
    }

    @Test
    fun anUnauthorizedAnswerStopsTheSync() = runTest {
        onTree = { throw ApiException(ApiException.UNAUTHORIZED, "No") }
        val error = runCatching { engine.sync() }.exceptionOrNull()
        assertTrue(error is ApiException && error.unauthorized)
    }
}
