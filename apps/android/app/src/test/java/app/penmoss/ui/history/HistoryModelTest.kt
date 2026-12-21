package app.penmoss.ui.history

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.DiffOp
import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.engine.api.HistoryAuthor
import app.penmoss.engine.api.NoteHistory
import app.penmoss.engine.api.NoteVersion
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.RestoredVersion
import app.penmoss.engine.api.RevertConflict
import app.penmoss.engine.api.RevertedVersion
import app.penmoss.engine.api.VersionDetail
import app.penmoss.engine.sync.ExchangeResult
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Version history's state (T40 P3b, NT16–NT20) against a fake [NotebookApi]: the list with its
 * authors, the cached list offline, restore/revert/save flushing first and exchanging at once, and
 * overlaps listed.
 */
@RunWith(AndroidJUnit4::class)
class HistoryModelTest {
    private val calls = CopyOnWriteArrayList<String>()
    private lateinit var api: FakeHistoryApi
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore

    /** Flushes and exchanges, in order, as the model calls them; null when the exchange fails. */
    private val events = CopyOnWriteArrayList<String>()
    private var exchangeAnswer: ExchangeResult? = ExchangeResult("n", ExchangeResult.Kind.APPLIED)

    private val listJson = """{"versions":[{"id":3,"createdAt":1761376800000,"reason":"edit","summary":"Appended","actors":["a1"],"authors":[{"id":"a1","kind":"agent","label":"Claude"}]},{"id":2,"createdAt":1761376700000,"reason":"manual","summary":"","actors":["d1"],"authors":[{"id":"d1","kind":"device","label":"Pixel"}]}],"unversioned":null}"""
    private val defaultHistory = NoteHistory(
        versions = listOf(
            NoteVersion(3, createdAt = 1761376800000L, reason = "edit", summary = "Appended", authors = listOf(HistoryAuthor("a1", "agent", "Claude"))),
            NoteVersion(2, createdAt = 1761376700000L, reason = "manual", summary = "", authors = listOf(HistoryAuthor("d1", "device", "Pixel"))),
        ),
        unversioned = null,
    )
    private val defaultDetail = VersionDetail(
        id = 3,
        previousId = 2,
        markdown = "# T\nnew\n",
        diff = listOf(DiffOp("same", "# T"), DiffOp("add", "new")),
    )

    private inner class FakeHistoryApi : FakeNotebookApi() {
        var onHistory: (String) -> NoteHistory = { defaultHistory }
        var onDetail: (String, Long) -> VersionDetail = { _, version ->
            if (version == 3L) defaultDetail else throw ApiException(ApiException.NOT_FOUND, "No such version")
        }
        var onRestore: (String, Long) -> RestoredVersion = { _, _ -> throw ApiException(ApiException.NOT_FOUND, "No such version") }
        var onRevert: (String, Long) -> RevertedVersion = { _, _ -> throw ApiException(ApiException.NOT_FOUND, "No such version") }
        var onSave: (String) -> Unit = {}

        override suspend fun history(noteId: String): NoteHistory {
            calls += "history:$noteId"
            return onHistory(noteId)
        }

        override suspend fun versionDetail(noteId: String, version: Long): VersionDetail {
            calls += "detail:$noteId:$version"
            return onDetail(noteId, version)
        }

        override suspend fun restoreVersion(noteId: String, version: Long): RestoredVersion {
            calls += "restore:$noteId:$version"
            return onRestore(noteId, version)
        }

        override suspend fun revertVersion(noteId: String, version: Long): RevertedVersion {
            calls += "revert:$noteId:$version"
            return onRevert(noteId, version)
        }

        override suspend fun saveVersion(noteId: String) {
            calls += "save:$noteId"
            onSave(noteId)
        }
    }

    @Before
    fun start() {
        calls.clear()
        events.clear()
        exchangeAnswer = ExchangeResult("n", ExchangeResult.Kind.APPLIED)
        api = FakeHistoryApi()
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 1761376900000L })
    }

    @After
    fun stop() {
        db.close()
    }

    private fun withModel(block: suspend Scope.() -> Unit) = runBlocking {
        val job = SupervisorJob()
        val model = HistoryModel(
            "n",
            store,
            api,
            flushEditor = { events += "flush" },
            exchangeNow = { events += "exchange"; exchangeAnswer },
            scope = CoroutineScope(coroutineContext + job),
            now = { 1761376900000L },
        )
        try {
            Scope(model).block()
        } finally {
            // Joined (A690): a read still running would fail on the closed database later.
            job.cancelAndJoin()
        }
    }

    class Scope(val model: HistoryModel) {
        suspend fun until(what: (HistoryUi) -> Boolean): HistoryUi = withTimeout(5_000) { model.ui.first(what) }
    }

    @Test
    fun loadsTheHistoryListWithItsAuthorsAndCachesIt() = withModel {
        model.load()
        val ui = until { it.history != null && !it.loading }
        assertNull(ui.problem)
        assertEquals(listOf(3L, 2L), ui.history!!.versions.map { it.id })
        assertEquals("Claude", ui.history!!.versions[0].authors.single().label)
        assertEquals("Pixel", ui.history!!.versions[1].authors.single().label)
        // The newest version is selected, and its diff read.
        val detail = until { it.detail?.id == 3L }
        assertEquals(listOf("same", "add"), detail.detail!!.diff.map { it.op })
        // Cached for reading offline.
        val cached = runBlocking { store.editor.cachedHistory("n") }
        assertTrue(cached != null && cached.json.contains("\"summary\":\"Appended\""))
    }

    /**
     * A git notebook's History (PEN-292): the list from the log at once, then the summaries by
     * commit, the first rows' first; kept with the list, so History opened again reads none of them.
     */
    @Test
    fun summariesFollowTheListTheFirstRowsFirstAndAreKept() = runBlocking {
        val commit = { n: Long -> n.toString(16).padStart(40, '0') }
        val listed = NoteHistory((25L downTo 1L).map { NoteVersion(it, commit = commit(it), createdAt = 1761376000000L + it) })
        val asked = CopyOnWriteArrayList<List<String>>()
        val split = object : NotebookApi by api {
            override suspend fun versionList(noteId: String) = listed

            override suspend fun versionSummaries(noteId: String, commits: List<String>): Map<String, String> {
                asked += commits
                return commits.associateWith { "Changed $it" }
            }
        }
        suspend fun open(): HistoryUi {
            val job = SupervisorJob()
            val model = HistoryModel("n", store, split, flushEditor = {}, exchangeNow = { null }, scope = CoroutineScope(coroutineContext + job), now = { 1761376900000L })
            try {
                model.load()
                return withTimeout(5_000) { model.ui.first { ui -> ui.history?.versions?.all { it.summary.isNotEmpty() } == true } }
            } finally {
                job.cancelAndJoin()
            }
        }
        val ui = open()
        assertEquals("Changed ${commit(25)}", ui.history!!.versions.first().summary)
        assertEquals(listOf(20, 5), asked.map { it.size })
        assertEquals(commit(25), asked.first().first())
        // Opened again: every summary from what was kept, none read.
        asked.clear()
        open()
        assertEquals(emptyList<List<String>>(), asked.toList())
    }

    /**
     * A list's ids are its own (only the rows shown are listed, PEN-298): a version is read and
     * restored by its commit, and the one chosen stays chosen when a new version moves the ids.
     */
    @Test
    fun aVersionIsNamedByItsCommitAndStaysChosenWhenIdsMove() = runBlocking {
        val (a, b, c) = listOf("a", "b", "c").map { it.repeat(40) }
        var listed = NoteHistory(listOf(NoteVersion(2, commit = b, summary = "B"), NoteVersion(1, commit = a, summary = "A")))
        val commitCalls = CopyOnWriteArrayList<String>()
        val byCommit = object : NotebookApi by api {
            override suspend fun versionList(noteId: String) = listed

            override suspend fun versionDetailAt(noteId: String, version: Long, commit: String): VersionDetail {
                commitCalls += "detail $version ${commit.take(1)}"
                return VersionDetail(version)
            }

            override suspend fun restoreVersionAt(noteId: String, version: Long, commit: String): RestoredVersion {
                commitCalls += "restore $version ${commit.take(1)}"
                // The restore is a new version: the list's ids move down one.
                listed = NoteHistory(listOf(NoteVersion(2, commit = c, summary = "C"), NoteVersion(1, commit = b, summary = "B")))
                return RestoredVersion(changed = true)
            }
        }
        val job = SupervisorJob()
        val model = HistoryModel("n", store, byCommit, flushEditor = {}, exchangeNow = { null }, scope = CoroutineScope(coroutineContext + job), now = { 1761376900000L })
        try {
            model.load()
            withTimeout(5_000) { model.ui.first { it.detail?.id == 2L } }
            model.restore(2)
            withTimeout(5_000) { model.ui.first { !it.busy && it.history?.versions?.first()?.commit == c && it.detail?.id == 1L } }
            assertEquals(listOf("detail 2 b", "restore 2 b", "detail 1 b"), commitCalls.toList())
        } finally {
            job.cancelAndJoin()
        }
    }

    @Test
    fun theRowSaysWhatEachVersionChanged() {
        val saved = NoteVersion(2, reason = "manual", summary = "")
        assertEquals("Saved by hand", rowWords(saved))
        val edit = NoteVersion(3, reason = "edit", summary = "Appended")
        assertEquals("Appended", rowWords(edit))
        // Line counts are the row's end, not its words; both minus signs read.
        val auto = NoteVersion(4, reason = "auto", summary = "+101 −0 lines")
        assertEquals("", rowWords(auto))
        assertEquals(101 to 0, lineCounts(auto.summary))
        assertEquals(1 to 2, lineCounts("+1 -2 lines"))
        assertNull(lineCounts("Title changed"))
    }

    /** The list's days, as the Mac's (finding 13): Today, Yesterday, then the date. */
    @Test
    fun versionsAreGroupedByDay() {
        val zone = java.time.ZoneId.of("UTC")
        val now = java.time.ZonedDateTime.of(2026, 11, 15, 12, 0, 0, 0, zone).toInstant().toEpochMilli()
        val hour = 3_600_000L
        fun at(id: Long, ms: Long) = NoteVersion(id, createdAt = ms)
        val days = versionDays(listOf(at(5, now - hour), at(4, now - 2 * hour), at(3, now - 24 * hour), at(2, now - 72 * hour), at(1, now - 400 * 24 * hour)), now, zone)
        assertEquals(listOf("Today", "Yesterday, Nov 14", "Nov 12", "Oct 11, 2025"), days.map { it.label })
        assertEquals(listOf(5L, 4L), days[0].versions.map { it.id })
        assertEquals("---\ntitle: x\n---\n\nbody".let(::bodyOf), "body")
    }

    @Test
    fun longUnchangedRunsFoldAroundEachChange() {
        val diff = listOf(
            DiffOp("same", "a"),
            DiffOp("same", "b"),
            DiffOp("same", "c"),
            DiffOp("same", "d"),
            DiffOp("same", "e"),
            DiffOp("add", "new"),
            DiffOp("same", "f"),
            DiffOp("same", "g"),
            DiffOp("same", "h"),
            DiffOp("same", "i"),
            DiffOp("same", "j"),
        )
        // CONTEXT keeps two lines each side of the change; the rest folds.
        assertEquals(
            listOf(
                DiffRow.Fold(3, from = 1, to = 3),
                DiffRow.Line("same", "d", n = 4),
                DiffRow.Line("same", "e", n = 5),
                DiffRow.Line("add", "new", n = 6),
                DiffRow.Line("same", "f", n = 7),
                DiffRow.Line("same", "g", n = 8),
                DiffRow.Fold(3, from = 9, to = 11),
            ),
            diffRows(diff),
        )
    }

    @Test
    fun restoresFlushFirstThenExchangesAtOnce() = withModel {
        api.onRestore = { _, _ -> RestoredVersion(changed = true) }
        model.load()
        until { it.history != null }
        events.clear()
        calls.clear()
        model.restore(3)
        val ui = until { it.message != null && !it.busy }
        // The editor flushed, then the restore went, then the note was exchanged at once.
        assertEquals(listOf("flush", "exchange"), events)
        assertTrue(ui.message!!.text.startsWith("Restored the version of"))
        // The list is read again after the restore.
        withTimeout(5_000) { while (!calls.contains("history:n")) kotlinx.coroutines.delay(10) }
        assertTrue(calls.indexOf("restore:n:3") < calls.indexOf("history:n"))
    }

    @Test
    fun aRestoreThatChangedNothingSaysSo() = withModel {
        api.onRestore = { _, _ -> RestoredVersion(changed = false) }
        model.load()
        until { it.history != null }
        model.restore(3)
        val ui = until { it.message != null && !it.busy }
        assertEquals("The note already matches this version.", ui.message?.text)
        assertEquals(listOf("flush", "exchange"), events)
    }

    @Test
    fun revertUndoesTheAgentsChangeAndListsWhatOverlapped() = withModel {
        api.onRevert = { _, _ ->
            RevertedVersion(
                changed = true,
                conflicts = listOf(
                    RevertConflict("body", ours = listOf("kept"), theirs = listOf("gone")),
                    RevertConflict("title", ours = emptyList(), theirs = listOf("Old")),
                ),
            )
        }
        model.load()
        until { it.history != null }
        events.clear()
        model.revert(3)
        val ui = until { it.message != null && !it.busy }
        assertEquals(listOf("flush", "exchange"), events)
        assertEquals(2, ui.conflicts.size)
        assertEquals(listOf("body", "title"), ui.conflicts.map { it.part })
        assertEquals(listOf("kept"), ui.conflicts[0].ours)
        assertTrue(ui.message!!.text.contains("2 parts were changed again since"))
    }

    @Test
    fun saveFlushesExchangesThenSaves() = withModel {
        model.load()
        until { it.history != null }
        events.clear()
        calls.clear()
        model.saveNow()
        val ui = until { it.message != null && !it.busy }
        // The version includes the phone's last edits: flush, exchange, then save.
        assertEquals(listOf("flush", "exchange"), events)
        assertEquals(1, calls.count { it == "save:n" })
        assertEquals("Saved a version of the note as it is now.", ui.message?.text)
    }

    // --- T40 P3b fixup: unsent edits, failed exchanges, retained detail ---

    private suspend fun pendingUpdates() = store.editor.pending("n").map { it.update }

    @Test
    fun restoreKeepsUnsentEdits() = withModel {
        api.onRestore = { _, _ -> RestoredVersion(changed = true) }
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        model.restore(3)
        val ui = until { it.message != null && !it.busy }
        assertEquals(listOf("flush", "exchange"), events)
        assertTrue(ui.message!!.text.startsWith("Restored the version of"))
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun revertKeepsUnsentEdits() = withModel {
        api.onRevert = { _, _ -> RevertedVersion(changed = true, conflicts = emptyList()) }
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        model.revert(3)
        val ui = until { it.message != null && !it.busy }
        assertEquals(listOf("flush", "exchange"), events)
        assertEquals("Reverted this edit; later edits are kept.", ui.message?.text)
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun saveKeepsUnsentEdits() = withModel {
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        model.saveNow()
        val ui = until { it.message != null && !it.busy }
        assertEquals(listOf("flush", "exchange"), events)
        assertEquals("Saved a version of the note as it is now.", ui.message?.text)
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun restoreFailureKeepsUnsentEditsAndSkipsTheExchange() = withModel {
        api.onRestore = { _, _ -> throw ApiException("boom", "Broken") }
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        model.restore(3)
        val ui = until { it.message != null && !it.busy }
        // The restore threw, so the exchange never ran; nothing queued was dropped.
        assertEquals(listOf("flush"), events)
        assertEquals("That did not work. Try again.", ui.message?.text)
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun revertFailureKeepsUnsentEditsAndSkipsTheExchange() = withModel {
        api.onRevert = { _, _ -> throw ApiException("boom", "Broken") }
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        model.revert(3)
        val ui = until { it.message != null && !it.busy }
        assertEquals(listOf("flush"), events)
        assertEquals("That did not work. Try again.", ui.message?.text)
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun saveFailureKeepsUnsentEdits() = withModel {
        api.onSave = { throw ApiException("boom", "Broken") }
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        model.saveNow()
        val ui = until { it.message != null && !it.busy }
        assertEquals(listOf("flush", "exchange"), events)
        assertEquals("That did not work. Try again.", ui.message?.text)
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun saveAbortsWhenTheExchangeDidNotGoThrough() = withModel {
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        calls.clear()
        exchangeAnswer = null
        model.saveNow()
        val ui = until { it.message != null && !it.busy }
        // The exchange failed, so the version is not saved without the phone's last edits.
        assertEquals(listOf("flush", "exchange"), events)
        assertTrue(calls.none { it == "save:n" })
        assertEquals("The version was not saved: the notebook didn’t answer. Try again.", ui.message?.text)
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun restoreSaysTheContentIsStillComingWhenTheExchangeFails() = withModel {
        api.onRestore = { _, _ -> RestoredVersion(changed = true) }
        store.editor.addPending("n", "EDIT", "e1")
        model.load()
        until { it.history != null }
        events.clear()
        exchangeAnswer = null
        model.restore(3)
        val ui = until { it.message != null && !it.busy }
        // The restore went; only the at-once exchange missed, so the content follows.
        assertEquals(listOf("flush", "exchange"), events)
        assertTrue(ui.message!!.text.startsWith("Restored the version of"))
        assertTrue(ui.message!!.text.contains("after the next sync"))
        assertEquals(listOf("EDIT"), pendingUpdates())
    }

    @Test
    fun revertSaysTheContentIsStillComingWhenTheExchangeFails() = withModel {
        api.onRevert = { _, _ -> RevertedVersion(changed = true, conflicts = emptyList()) }
        model.load()
        until { it.history != null }
        events.clear()
        exchangeAnswer = null
        model.revert(3)
        val ui = until { it.message != null && !it.busy }
        assertEquals(listOf("flush", "exchange"), events)
        assertTrue(ui.message!!.text.startsWith("Reverted this edit"))
        assertTrue(ui.message!!.text.contains("after the next sync"))
    }

    @Test
    fun aFailedSelectKeepsTheDetailAlreadyRead() = withModel {
        model.load()
        until { it.detail?.id == 3L }
        // v2 will not load: the v3 diff stays, with the error said.
        model.select(2)
        val failed = until { it.detailError != null && !it.detailLoading }
        assertEquals(2L, failed.selected)
        assertEquals(3L, failed.detail?.id)
        // Back on v3 while it will not load either: its diff still shows.
        api.onDetail = { _, _ -> throw ApiException(ApiException.NOT_FOUND, "No such version") }
        model.select(3)
        val back = until { it.detailError != null && !it.detailLoading && it.selected == 3L }
        assertEquals(3L, back.detail?.id)
    }

    @Test
    fun offlineShowsTheCachedListAndSaysSo() = runBlocking {
        store.editor.cacheHistory("n", listJson)
        val closed = FakeNotebookApi()
        val job = SupervisorJob()
        val model = HistoryModel(
            "n",
            store,
            closed,
            flushEditor = { events += "flush" },
            exchangeNow = { events += "exchange"; exchangeAnswer },
            scope = CoroutineScope(coroutineContext + job),
            now = { 1761376900000L },
        )
        try {
            model.load()
            val ui = withTimeout(5_000) { model.ui.first { it.history != null && !it.loading } }
            assertEquals(listOf(3L, 2L), ui.history!!.versions.map { it.id })
            assertTrue(ui.problem!!.startsWith("The notebook didn’t answer: showing versions from"))
        } finally {
            // Joined (A690): a read still running would fail on the closed database later.
            job.cancelAndJoin()
        }
    }

    @Test
    fun offlineWithNothingCachedSaysHistoryNeedsAConnection() = runBlocking {
        val closed = FakeNotebookApi()
        val job = SupervisorJob()
        val model = HistoryModel(
            "n",
            store,
            closed,
            flushEditor = {},
            exchangeNow = { null },
            scope = CoroutineScope(coroutineContext + job),
            now = { 1761376900000L },
        )
        try {
            model.load()
            val ui = withTimeout(5_000) { model.ui.first { !it.loading && it.problem != null } }
            assertNull(ui.history)
            assertEquals("Version history could not read this notebook’s git history.", ui.problem)
        } finally {
            // Joined (A690): a read still running would fail on the closed database later.
            job.cancelAndJoin()
        }
    }

    @Test
    fun aRefusalSaysTheServerCouldNotLoadIt() = withModel {
        // An unauthorized refusal behaves like any other refusal since T59 (A1040).
        api.onHistory = { throw ApiException(ApiException.UNAUTHORIZED, "Unauthorized") }
        model.load()
        val ui = withTimeout(5_000) { model.ui.first { it.problem != null } }
        assertEquals("Version history could not read this notebook’s git history. Try again in a moment.", ui.problem)
    }
}
