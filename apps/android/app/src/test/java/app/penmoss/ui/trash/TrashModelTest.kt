package app.penmoss.ui.trash

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.FolderDeleter
import app.penmoss.engine.api.FakeNotebookApi
import app.penmoss.engine.api.TrashListed
import app.penmoss.stopScope
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Trash's state (T40 P3a, NT13–NT15) against a fake [app.penmoss.engine.api.NotebookApi]: the
 * phone's rows merged with the notebook's list, Restore at once offline, and Delete for good.
 */
@RunWith(AndroidJUnit4::class)
class TrashModelTest {
    private var syncs = 0
    private lateinit var api: FakeTrashApi
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore
    private val day = TimeUnit.DAYS.toMillis(1)
    private val now = 100 * day

    private class FakeTrashApi : FakeNotebookApi() {
        val trashCalls = CopyOnWriteArrayList<String>()
        val purged = CopyOnWriteArrayList<String>()
        var onTrash: () -> List<TrashListed> = { emptyList() }
        var onPurge: (String) -> Unit = {}

        override suspend fun trash(): List<TrashListed> {
            trashCalls += "trash"
            return onTrash()
        }

        override suspend fun purgeNote(noteId: String) {
            purged += noteId
            onPurge(noteId)
        }
    }

    @Before
    fun start() {
        syncs = 0
        api = FakeTrashApi()
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { now })
    }

    @After
    fun stop() {
        db.close()
    }

    /** A model whose work runs in this test, cancelled at its end; [until] waits for its state. */
    private fun withModel(block: suspend Scope.() -> Unit) = runBlocking {
        val job = SupervisorJob()
        val model = TrashModel(
            store,
            api,
            api,
            requestSync = { syncs++ },
            scope = CoroutineScope(coroutineContext + job),
            now = { now },
        )
        try {
            Scope(model).block()
        } finally {
            // Joined (A690): Trash's flows (observeTrash, the settings row) otherwise outlived
            // the database and failed a later class, AndroidCommandsTest (T39 pass 3).
            job.cancelAndJoin()
        }
    }

    class Scope(val model: TrashModel) {
        suspend fun until(what: (TrashUi) -> Boolean): TrashUi = withTimeout(5_000) { model.ui.first(what) }

        /** The screen showed the message: gone from the state before the next one. */
        suspend fun shown() {
            model.messageShown()
            until { it.message == null }
        }
    }

    private suspend fun inTrash(id: String, deletedAt: Long, title: String = id) =
        store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote(id, 1, title, "", deletedAt, deleted = true))))

    private suspend fun listedHere(id: String) = store.editor.observeList().first().any { it.id == id }

    @Test
    fun theListMergesThePhonesRowsWithTheServersNewestFirst() = withModel {
        inTrash("old", now - 10 * day, "Old")
        store.saveChanges(ChangesPage(2, notes = listOf(ChangedNote("soup", 2, "Soup", "", now - 20 * day))))
        store.trash.moveToTrash("soup")
        api.onTrash = {
            listOf(
                TrashListed("old", "Old", now - 10 * day),
                TrashListed("far", "From the Mac", now - 29 * day - 1),
            )
        }
        model.load()
        val ui = until { it.entries.size == 3 && !it.loading }
        assertEquals(listOf("soup", "old", "far"), ui.entries.map { it.id })
        assertEquals(listOf(true, false, false), ui.entries.map { it.waiting })
        assertEquals("Moved to Trash on this phone · not sent yet", ui.entries[0].detail)
        assertTrue(ui.entries[1].detail, ui.entries[1].detail.endsWith("kept until deleted for good"))
        assertTrue(ui.entries[2].detail, ui.entries[2].detail.endsWith("kept until deleted for good"))
        assertNull(ui.problem)
        assertEquals(1, api.trashCalls.size)
    }

    /** T42 (A574; T40 NT30, A655): who moved each note there, from `deletedBy`. */
    @Test
    fun eachNoteSaysWhoMovedItToTrashAnAgentWithItsMark() = withModel {
        inTrash("old", now - 10 * day, "Old")
        api.onTrash = {
            listOf(
                TrashListed("old", "Old", now - 10 * day, deletedBy = FolderDeleter("Pixel 9", "device")),
                TrashListed("agent", "Agent's", now - 2 * day, deletedBy = FolderDeleter("Claude Code", "agent")),
                TrashListed("fake", "Fake", now - 3 * day, deletedBy = FolderDeleter("Claude ✦", "device")),
                TrashListed("odd", "Odd", now - 4 * day, deletedBy = null),
                TrashListed("none", "Before T42", now - 5 * day, deletedBy = null),
            )
        }
        model.load()
        val ui = until { it.entries.size == 5 && !it.loading }
        val detail = ui.entries.associate { it.id to it.detail }
        assertTrue(detail["agent"], detail.getValue("agent").contains(" by Claude Code ✦ · kept until deleted for good"))
        // This phone's own copy takes the notebook's answer.
        assertTrue(detail["old"], detail.getValue("old").contains(" by Pixel 9 · "))
        // ✦ marks agents only: a device that names itself with it does not pass for one (review N8).
        assertTrue(detail["fake"], detail.getValue("fake").contains(" by Claude · "))
        // A missing one names no one.
        assertTrue(detail["odd"], !detail.getValue("odd").contains(" by "))
        assertTrue(detail["none"], !detail.getValue("none").contains(" by "))
    }

    /**
     * #137 (review N5): a name that is only ✦ is "a device" or "an agent", never a lone ✦ that reads
     * as an agent; TalkBack hears "(agent)" where the screen shows ✦, not the star's name.
     */
    @Test
    fun aNameThatIsOnlyTheMarkNamesADeviceOrAnAgentAndTalkBackHearsAgent() = withModel {
        api.onTrash = {
            listOf(
                TrashListed("star", "Star", now - 2 * day, deletedBy = FolderDeleter(" ✦ ", "device")),
                TrashListed("agentStar", "Agent star", now - 2 * day, deletedBy = FolderDeleter("✦✦", "agent")),
                TrashListed("agent", "Agent's", now - 2 * day, deletedBy = FolderDeleter("Claude Code", "agent")),
                TrashListed("device", "Device's", now - 2 * day, deletedBy = FolderDeleter("Pixel 9", "device")),
            )
        }
        model.load()
        val ui = until { it.entries.size == 4 && !it.loading }
        val shown = ui.entries.associate { it.id to it.detail }
        val spoken = ui.entries.associate { it.id to it.spoken }
        assertTrue(shown["star"], shown.getValue("star").contains(" by a device · "))
        assertTrue(shown["agentStar"], shown.getValue("agentStar").contains(" by an agent ✦ · "))
        assertTrue(shown["agent"], shown.getValue("agent").contains(" by Claude Code ✦ · "))
        assertTrue(spoken["agent"], spoken.getValue("agent").contains(" by Claude Code (agent) · "))
        // An agent with no name of its own is said once: "an agent", not "an agent (agent)".
        assertTrue(spoken["agentStar"], spoken.getValue("agentStar").contains(" by an agent · "))
        assertEquals(shown["device"], spoken["device"])
        assertEquals(shown["star"], spoken["star"])
    }

    @Test
    fun offlineItListsThePhonesRowsAndSaysSo() = withModel {
        inTrash("old", now - day, "Old")
        api.onTrash = { throw IOException("offline") }
        model.load()
        val ui = until { it.problem != null && !it.loading && it.entries.isNotEmpty() }
        assertEquals(listOf("old"), ui.entries.map { it.id })
        assertEquals("The notebook didn’t answer: these are the notes this phone holds in Trash.", ui.problem)
    }

    @Test
    fun restoringAMoveNotSentYetCancelsItWithoutAskingTheServer() = withModel {
        store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote("soup", 1, "Soup", "", 5))))
        store.trash.moveToTrash("soup")
        val entry = until { it.entries.isNotEmpty() }.entries.single()
        model.restore(entry)
        val ui = until { it.message != null }
        assertEquals("Restored “Soup”.", ui.message?.text)
        assertEquals("soup", ui.restored)
        until { it.entries.isEmpty() }
        assertTrue(listedHere("soup"))
        assertEquals(0, syncs)
        assertEquals(0, store.editor.unsentCount())
        model.messageShown()
        assertNull(until { it.message == null }.restored)
    }

    @Test
    fun restoringANoteOnlyTheServerListsQueuesItAndSyncs() = withModel {
        api.onTrash = { listOf(TrashListed("far", "From the Mac", now - day)) }
        model.load()
        val entry = until { it.entries.isNotEmpty() && !it.loading }.entries.single()
        model.restore(entry)
        val ui = until { it.message != null }
        assertEquals("Restored “From the Mac”. It goes back where it was with the next sync.", ui.message?.text)
        until { it.entries.isEmpty() }
        assertEquals(1, syncs)
        assertEquals(listOf("far"), store.trash.restoresDue().map { it.id })
        assertTrue(listedHere("far"))
    }

    /** A note the engine listed goes from an open Trash once a sync brings it back, before the list is read again (A2034). */
    @Test
    fun aNoteRestoredOnAnotherDeviceLeavesAnOpenTrash() = withModel {
        inTrash("back", now - day, "Back Soon")
        api.onTrash = { listOf(TrashListed("back", "Back Soon", now - day), TrashListed("far", "Still There", now - 2 * day)) }
        model.load()
        until { it.entries.size == 2 && !it.loading }
        store.saveChanges(ChangesPage(2, notes = listOf(ChangedNote("back", 2, "Back Soon", "", now, deleted = false))))
        assertEquals(listOf("far"), until { it.entries.size == 1 }.entries.map { it.id })
        // Read again quietly, as when Trash changes under the open page: never the pull's spinner.
        api.onTrash = { emptyList() }
        model.load(quietly = true)
        assertEquals(false, until { it.entries.isEmpty() }.loading)
    }

    @Test
    fun deleteForGoodAsksTheServerAndDropsTheCopy() = withModel {
        inTrash("old", now - day, "Old")
        val entry = until { it.entries.isNotEmpty() }.entries.single()
        model.deleteForGood(entry)
        val ui = until { it.message != null && !it.busy }
        assertEquals("Deleted “\u2068Old\u2069” for good. The repository’s git history still keeps it.", ui.message?.text)
        assertEquals(listOf("old"), api.purged.toList())
        assertNull(store.editor.note("old"))
        assertTrue(until { it.entries.isEmpty() }.entries.isEmpty())
    }

    @Test
    fun deleteForGoodSaysItsGitHistoryStillKeepsTheNote() = withModel {
        // #170 F13: the same words as the Mac's (trashed.test.ts), the title cleaned and isolated.
        inTrash("old", now - day, "Old\u202e plan [x]")
        val entry = until { it.entries.isNotEmpty() }.entries.single()
        model.deleteForGood(entry)
        assertEquals(
            "Deleted “\u2068Old plan x\u2069” for good. The repository’s git history still keeps it.",
            until { it.message != null && !it.busy }.message?.text,
        )
        assertNull(store.editor.note("old"))
        assertEquals("Deleted an untitled note for good. The repository’s git history still keeps it.", deletedForGoodMessage("\u202e\u200b "))
    }

    @Test
    fun aMoveNotSentYetCannotBeDeletedForGoodAndIsSentFirst() = withModel {
        store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote("soup", 1, "Soup", "", 5))))
        store.trash.moveToTrash("soup")
        model.deleteForGood(until { it.entries.isNotEmpty() }.entries.single())
        assertEquals("Its move to Trash hasn’t reached Penmoss yet. Try again once the phone has synced.", until { it.message != null }.message?.text)
        assertEquals(1, syncs)
        assertTrue(api.purged.isEmpty())
    }

    @Test
    fun theServersAnswersSayWhatHappened() = withModel {
        inTrash("old", now - day, "Old")
        inTrash("gone", now - 2 * day, "Gone")
        val entries = until { it.entries.size == 2 }.entries
        // Not in Trash yet (restored elsewhere meanwhile): conflict, the copy stays.
        api.onPurge = { throw ApiException("conflict", "Move the note to Trash before deleting it for good") }
        model.deleteForGood(entries.first { it.id == "old" })
        assertEquals("Penmoss doesn’t have “Old” in Trash yet. Try again in a moment.", until { it.message != null && !it.busy }.message?.text)
        assertNotNull(store.editor.note("old"))
        shown()
        // A not_found that does not say the note is gone: the copy stays.
        api.onPurge = { throw ApiException(ApiException.NOT_FOUND, "Unexpected not found") }
        model.deleteForGood(entries.first { it.id == "gone" })
        assertEquals("Not done: Unexpected not found.", until { it.message != null && !it.busy }.message?.text)
        assertNotNull(store.editor.note("gone"))
        shown()
        // Gone already: only this copy was left.
        api.onPurge = { throw ApiException(ApiException.NOT_FOUND, ApiException.NO_SUCH_NOTE) }
        model.deleteForGood(entries.first { it.id == "gone" })
        assertEquals("Deleted “\u2068Gone\u2069” for good. The repository’s git history still keeps it.", until { it.message != null && !it.busy }.message?.text)
        assertNull(store.editor.note("gone"))
        shown()
        // Any other refusal: the notebook's words, and the copy stays.
        api.onPurge = { throw ApiException("forbidden", "Not allowed") }
        model.deleteForGood(entries.first { it.id == "old" })
        assertEquals("Not done: Not allowed.", until { it.message != null && !it.busy }.message?.text)
        assertNotNull(store.editor.note("old"))
    }

    @Test
    fun leavingANoteWhileItClosesForTrashKeepsTheMove() = runBlocking {
        // Move to Trash from the note: it closes first (up to a second), then moves. Back
        // meanwhile ends the screen's own work; the move, on the app's scope, still happens.
        val app = CoroutineScope(SupervisorJob())
        val closed = kotlinx.coroutines.CompletableDeferred<Unit>()
        val said = CopyOnWriteArrayList<String>()
        val screen = launch { app.trashAfterClosing(close = { said += "closing"; closed.await(); said += "closed" }, onTrash = { said += "trash" }) }
        withTimeout(5_000) { while ("closing" !in said) kotlinx.coroutines.yield() }
        screen.cancel()
        closed.complete(Unit)
        withTimeout(5_000) { while ("trash" !in said) kotlinx.coroutines.delay(10) }
        assertEquals(listOf("closing", "closed", "trash"), said.toList())
        stopScope(app)
    }

    @Test
    fun trashEntriesCountTheDaysLeftAndPreferTheServersTime() {
        val local = listOf(app.penmoss.data.TrashRow("a", "", now - day, 2, now - 3 * day))
        val remote = listOf(TrashListed("a", "A from the notebook", now - 2 * day), TrashListed("b", "B", now - 31 * day))
        val entries = trashEntries(local, remote, now)
        assertEquals(listOf("a", "b"), entries.map { it.id })
        assertEquals("A from the notebook", entries[0].title)
        assertEquals(now - 2 * day, entries[0].deletedAt)
        assertTrue(entries[0].detail, entries[0].detail.endsWith("kept until deleted for good"))
        assertTrue(entries[1].detail, entries[1].detail.endsWith("kept until deleted for good"))
        assertEquals("Untitled", trashEntries(listOf(app.penmoss.data.TrashRow("c", "", 0, 0, 0)), emptyList(), now).single().title)
    }

    @Test
    fun aNoteDeletedByAClockAheadIsKeptUntilDeletedForGood() {
        val ahead = trashEntries(emptyList(), listOf(TrashListed("a", "A", now + 5 * day)), now).single()
        assertTrue(ahead.detail, ahead.detail.endsWith("kept until deleted for good"))
    }
}
