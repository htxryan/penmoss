package app.penmoss.data

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.api.BatchNoteReply
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.SyncTree
import app.penmoss.engine.api.TreeFolder
import app.penmoss.engine.api.TreeNote
import app.penmoss.engine.bridge.Compacted
import app.penmoss.engine.bridge.DirectoryEntry
import app.penmoss.engine.bridge.PageNote
import app.penmoss.engine.sync.Exchange
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** The Room store's side of sync (T32, A280): what a reply leaves behind, in one transaction. */
@RunWith(AndroidJUnit4::class)
class NoteStoreTest {
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore

    @Before
    fun open() {
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        store = NoteStore(db, now = { 1_000 })
    }

    @After
    fun close() = db.close()

    private suspend fun stored(noteId: String, state: Int) = db.updates().updates(noteId, state).map { it.update }

    @Test
    fun keepsMetadataTreeAndClock() = runTest {
        store.saveChanges(
            ChangesPage(
                clock = 9,
                notes = listOf(
                    ChangedNote("a", 8, "Groceries", "eggs", 100),
                    ChangedNote("b", 9, "Old", "", 50, deleted = true),
                ),
            ),
        )
        store.saveTree(
            SyncTree(
                hash = "h",
                rootSortMode = "alpha",
                folders = listOf(TreeFolder("f", "Projects")),
                notes = listOf(TreeNote("a", "f", "a0"), TreeNote("c", null, "a1")),
            ),
        )
        assertEquals(9L, store.changesClock())
        assertEquals("h", store.treeHash())
        assertEquals("alpha", store.folders.observeRootSortMode().first())
        // Trash is left out; a note filed before it was indexed is listed.
        val listed = store.editor.observeList().first()
        assertEquals(listOf("a", "c"), listed.map { it.id })
        assertEquals("f", listed.first { it.id == "a" }.folderId)
        // The tree does not touch metadata, and metadata does not touch placements.
        store.saveChanges(ChangesPage(10, notes = listOf(ChangedNote("a", 10, "Groceries!", "", 200))))
        assertEquals("f", store.editor.note("a")?.folderId)
    }

    /** A new tree writes only what differs, and ends where writing it whole would. */
    @Test
    fun aNewTreeMovesRenumbersAndUnfilesWhatChanged() = runTest {
        suspend fun placed() = db.notes().placements().sortedBy { it.id }
        val folders = listOf(TreeFolder("f", "Projects"), TreeFolder("g", "Ideas"))
        store.saveTree(
            SyncTree(
                "h1",
                folders = folders,
                notes = listOf(
                    TreeNote("still", "f", "a0", key = "PEN-1"),
                    TreeNote("moved", "f", "a1"),
                    TreeNote("day", null, "a0", kind = "daily", period = "2026-12-23"),
                    TreeNote("left", "g", "a0"),
                ),
            ),
        )
        store.saveTree(
            SyncTree(
                "h2",
                folders = folders,
                notes = listOf(
                    TreeNote("still", "f", "a0", key = "PEN-1"),
                    TreeNote("moved", "g", "a5", key = "PEN-2"),
                    TreeNote("day", null, "a0", kind = "daily", period = "2026-12-23"),
                    TreeNote("made", null, "a1"),
                ),
            ),
        )
        assertEquals(
            listOf(
                NotePlacementRow("day", null, "a0", null, "daily", "2026-12-23"),
                NotePlacementRow("left", null, "", null, "note", null),
                NotePlacementRow("made", null, "a1", null, "note", null),
                NotePlacementRow("moved", "g", "a5", "PEN-2", "note", null),
                NotePlacementRow("still", "f", "a0", "PEN-1", "note", null),
            ),
            placed(),
        )
    }

    @Test
    fun dueContentPutsUnsentEditsFirstThenStaleThenNew() = runTest {
        store.saveChanges(
            ChangesPage(
                5,
                notes = listOf(ChangedNote("held", 5, updatedAt = 1), ChangedNote("new", 5, updatedAt = 9), ChangedNote("edited", 5, updatedAt = 2)),
            ),
        )
        db.notes().updateContentState("held", "SV", "e", contentClock = 3, gone = false)
        store.editor.addPending("edited", "EDIT", null)
        val due = store.dueContent(limit = 10, prefetch = true, skip = emptySet())
        assertEquals(listOf("edited", "held", "new"), due.map { it.noteId })
        assertEquals(listOf("EDIT"), due.first().pending.map { it.update })
        assertEquals(listOf("edited", "held"), store.dueContent(10, prefetch = false, skip = emptySet()).map { it.noteId })
        assertEquals(listOf("held"), store.dueContent(10, prefetch = false, skip = setOf("edited")).map { it.noteId })
    }

    @Test
    fun dueIdsAreDueContentsOrderAndContentsReadsThemTogether() = runTest {
        store.saveChanges(
            ChangesPage(
                5,
                notes = (1..30).map { ChangedNote("n$it", 5, updatedAt = it.toLong()) } +
                    listOf(ChangedNote("held", 5, updatedAt = 0), ChangedNote("edited", 5, updatedAt = 0)),
            ),
        )
        db.notes().updateContentState("held", "SV", "e", contentClock = 3, gone = false)
        store.editor.addPending("edited", "EDIT", null)
        for (skip in listOf(emptySet(), setOf("edited", "n30", "n29"))) {
            for (prefetch in listOf(true, false)) {
                val ids = store.dueIds(5, prefetch, skip)
                assertEquals(store.dueContent(5, prefetch, skip).map { it.noteId }, ids)
                assertEquals(ids.map { store.content(it) }, store.contents(ids))
            }
        }
        // PEN-299: the newest first after the edited and the stale, the skipped left out.
        assertEquals(listOf("edited", "held", "n30", "n29", "n28"), store.dueIds(5, true, emptySet()))
        assertEquals(listOf("held", "n28", "n27", "n26", "n25"), store.dueIds(5, true, setOf("edited", "n30", "n29")))
    }

    @Test
    fun aBatchOfRepliesIsStoredAsEachOneAlone() = runTest {
        store.saveChanges(ChangesPage(4, notes = listOf(ChangedNote("a", 4), ChangedNote("b", 4))))
        store.editor.addPending("a", "EDIT", null)
        val sent = store.contents(listOf("a", "b"))
        val results = sent.map { content ->
            Exchange.decide(
                content,
                Exchange.entry(content),
                BatchNoteReply(content.noteId, "e", "WHOLE-${content.noteId}", "SV-${content.noteId}", null),
            )
        }
        store.saveExchanges(results)
        for (id in listOf("a", "b")) {
            assertEquals(listOf("WHOLE-$id"), stored(id, UpdateEntity.SYNCED))
            assertEquals("SV-$id", store.editor.note(id)!!.cursor)
        }
        assertEquals(emptyList<String>(), stored("a", UpdateEntity.PENDING))
        assertEquals(emptyList<String>(), store.dueIds(10, prefetch = true, skip = emptySet()))
    }

    @Test
    fun aReplyStoresItsUpdateAndCursorTogetherAndConfirmsTheEdits() = runTest {
        store.saveChanges(ChangesPage(4, notes = listOf(ChangedNote("n", 4))))
        store.editor.addPending("n", "EDIT", null)
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e", "WHOLE", "SV1", null)))
        assertEquals(listOf("WHOLE"), stored("n", UpdateEntity.SYNCED))
        assertEquals(emptyList<String>(), stored("n", UpdateEntity.PENDING))
        val note = store.editor.note("n")!!
        assertEquals("SV1", note.cursor)
        assertEquals("e", note.epoch)
        assertEquals(4L, note.contentClock)
        assertTrue(store.editor.holds("n"))
        // Caught up: not due again for its content.
        assertEquals(emptyList<String>(), store.dueContent(10, prefetch = false, skip = emptySet()).map { it.noteId })
        // Search queries the engine page directly (A1997), so no separate text-prefetch pass is queued.
        assertEquals(emptyList<String>(), store.dueContent(10, prefetch = true, skip = emptySet()).map { it.noteId })
    }

    @Test
    fun aRestoreReplacesTheCopyAndKeepsTheEditsApart() = runTest {
        store.saveExchange(Exchange.decide(store.content("n"), Exchange.entry(store.content("n")), BatchNoteReply("n", "e1", "OLD", "SV1", null)))
        store.editor.addPending("n", "EDIT", null)
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
        assertEquals(listOf("RESTORED"), stored("n", UpdateEntity.SYNCED))
        assertEquals(listOf("EDIT"), stored("n", UpdateEntity.CONFLICT))
        assertEquals(emptyList<String>(), stored("n", UpdateEntity.PENDING))
        assertEquals("e2", store.editor.note("n")?.epoch)
        assertEquals(1, store.editor.unsentCount())
    }

    @Test
    fun compactionSwapsOnlyUpdatesStillStoredAsTheyWere() = runTest {
        val a = db.updates().insert(UpdateEntity(noteId = "n", state = UpdateEntity.SYNCED, update = "A"))
        val b = db.updates().insert(UpdateEntity(noteId = "n", state = UpdateEntity.SYNCED, update = "B"))
        assertTrue(store.editor.compact("n", Compacted(listOf(a, b), "AB"), UpdateEntity.SYNCED))
        assertEquals(listOf("AB"), stored("n", UpdateEntity.SYNCED))
        // An id already replaced (an exchange got there first): nothing changes.
        val p = store.editor.addPending("n", "P", null)
        assertFalse(store.editor.compact("n", Compacted(listOf(a, p), "AP"), UpdateEntity.PENDING))
        assertEquals(listOf("P"), stored("n", UpdateEntity.PENDING))
    }

    @Test
    fun aPurgedNoteGoesButNeverAnUnsentEdit() = runTest {
        store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote("gone", 1), ChangedNote("kept", 1), ChangedNote("apart", 1))))
        store.editor.addPending("kept", "EDIT", null)
        // Edits kept apart by a restore (S4): the only copy until T33 makes them a conflict note.
        db.updates().insert(UpdateEntity(noteId = "apart", state = UpdateEntity.SYNCED, update = "SERVER"))
        db.updates().insert(UpdateEntity(noteId = "apart", state = UpdateEntity.CONFLICT, update = "MINE"))
        store.saveChanges(
            ChangesPage(
                2,
                notes = listOf(ChangedNote("gone", 2, purged = true), ChangedNote("kept", 2, purged = true), ChangedNote("apart", 2, purged = true)),
            ),
        )
        assertNull(store.editor.note("gone"))
        // Kept, as an edit kept apart now: it can never upload, and becomes a conflict copy (A310).
        assertEquals(listOf("EDIT"), stored("kept", UpdateEntity.CONFLICT))
        assertEquals(listOf("MINE"), stored("apart", UpdateEntity.CONFLICT))
        assertEquals(emptyList<String>(), stored("apart", UpdateEntity.SYNCED))
        assertTrue(store.editor.note("apart") != null)
        assertEquals(2, store.editor.unsentCount())
    }

    @Test
    fun anOlderCatchUpFinishingLastNeverMovesTheClockOrANoteBack() = runTest {
        store.saveChanges(ChangesPage(9, notes = listOf(ChangedNote("n", 9, "New title", "", 900))))
        // The open note's poll asked earlier and is stored after the pass (nit 4).
        store.saveChanges(ChangesPage(7, notes = listOf(ChangedNote("n", 7, "Old title", "", 700))))
        assertEquals(9L, store.changesClock())
        assertEquals("New title", store.editor.note("n")?.title)
        assertEquals(9L, store.editor.note("n")?.clock)
    }

    @Test
    fun aTitleTypedStraightAfterNewNoteIsNotUndoneByAnOlderPage() = runTest {
        // Made here and sent once with no title; the person types one at once (PEN-177).
        store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote("n", 1, "", "", 10), ChangedNote("m", 1, "", "", 10))))
        store.editor.setLocalTitle("n", "Bean Rows in May")
        store.editor.addPending("n", "TITLE", null)
        // The open note's poll asks for changes before it sends the edits: the server still has none.
        store.saveChanges(ChangesPage(2, notes = listOf(ChangedNote("n", 2, "", "", 20))))
        assertEquals("Bean Rows in May", store.editor.note("n")?.title)
        assertEquals(2L, store.editor.note("n")?.clock)
        assertEquals("Bean Rows in May", store.editor.observeList().first().first { it.id == "n" }.title)
        // A note with nothing waiting takes the server's title, a rename elsewhere included.
        store.editor.setLocalTitle("m", "Typed here")
        store.saveChanges(ChangesPage(3, notes = listOf(ChangedNote("m", 3, "Renamed elsewhere", "", 30))))
        assertEquals("Renamed elsewhere", store.editor.note("m")?.title)
    }

    @Test
    fun editsMadeOnACopyARestoreReplacedAreKeptApartWhenEverTheyArrive() = runTest {
        // Synced at e1; the editor has the e1 copy open.
        store.saveExchange(Exchange.decide(store.content("n"), Exchange.entry(store.content("n")), BatchNoteReply("n", "e1", "OLD", "SV1", null)))
        store.editor.addPending("n", "SENT", "e1")
        val sent = store.content("n")
        // While that request is out, the editor stores another edit of the e1 copy (S3).
        store.editor.addPending("n", "TYPED-MEANWHILE", "e1")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
        assertEquals(listOf("SENT", "TYPED-MEANWHILE"), stored("n", UpdateEntity.CONFLICT))
        assertEquals(emptyList<String>(), stored("n", UpdateEntity.PENDING))
        // The page's last edits of the old copy, flushed as it reopens, arrive after the reset.
        store.editor.addPending("n", "FLUSHED-ON-REOPEN", "e1")
        // Edits of the restored copy are ordinary pending edits.
        store.editor.addPending("n", "ON-THE-NEW-COPY", "e2")
        assertEquals(listOf("SENT", "TYPED-MEANWHILE", "FLUSHED-ON-REOPEN"), stored("n", UpdateEntity.CONFLICT))
        assertEquals(listOf("ON-THE-NEW-COPY"), stored("n", UpdateEntity.PENDING))
        // The editor reopens on the restored copy and this device's edits of it, never the old ones.
        val opened = store.editor.editorContent("n")
        assertEquals(listOf("RESTORED"), opened.synced.map { it.update })
        assertEquals(listOf("ON-THE-NEW-COPY"), opened.pending.map { it.update })
        assertEquals("e2", opened.epoch)
        assertEquals(listOf("ON-THE-NEW-COPY"), Exchange.entry(store.content("n")).update)
    }

    @Test
    fun compactsPendingEditsOfOneCopyOnly() = runTest {
        store.saveExchange(Exchange.decide(store.content("n"), Exchange.entry(store.content("n")), BatchNoteReply("n", "e1", "OLD", "SV1", null)))
        val a = store.editor.addPending("n", "A", "e1")
        val b = store.editor.addPending("n", "B", "e1")
        assertTrue(store.editor.compact("n", Compacted(listOf(a, b), "AB"), UpdateEntity.PENDING))
        assertEquals(listOf("e1"), db.updates().updates("n", UpdateEntity.PENDING).map { it.epoch })
        val c = store.editor.addPending("n", "C", null)
        val ab = db.updates().ids("n", UpdateEntity.PENDING).first()
        assertFalse(store.editor.compact("n", Compacted(listOf(ab, c), "ABC"), UpdateEntity.PENDING))
    }

    // --- T33 ---

    private suspend fun syncedAt(noteId: String, epoch: String, update: String) =
        store.saveExchange(Exchange.decide(store.content(noteId), Exchange.entry(store.content(noteId)), BatchNoteReply(noteId, epoch, update, "SV", null)))

    @Test
    fun aRestoreKeepsTheReplacedCopyAsTheBaseOfTheEditsMadeOnIt() = runTest {
        syncedAt("n", "e1", "OLD")
        // An edit stored before the editor knew the copy's epoch is still known to be made on e1.
        store.editor.addPending("n", "EDIT", null)
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
        assertEquals(listOf("OLD"), stored("n", UpdateEntity.BASE))
        assertEquals(listOf("e1"), db.updates().updates("n", UpdateEntity.BASE).map { it.epoch })
        assertEquals(listOf("e1"), db.updates().updates("n", UpdateEntity.CONFLICT).map { it.epoch })
        // Base rows are what the server had: never counted as unsent.
        assertEquals(1, store.editor.unsentCount())
        val set = store.conflicts.conflictSet("n")!!
        assertEquals(listOf("OLD"), set.base.map { it.update })
        assertEquals(listOf("EDIT"), set.edits.map { it.update })
        assertEquals(listOf("n"), store.conflicts.notesWithConflicts())
        assertEquals(1, store.conflicts.observeConflictCount().first())
    }

    @Test
    fun editsTheServerRefusedForGoodAreCopiedOnTheCopyItHas() = runTest {
        syncedAt("n", "e1", "SERVER")
        db.updates().insert(UpdateEntity(noteId = "n", state = UpdateEntity.CONFLICT, update = "REFUSED", epoch = "e1"))
        val set = store.conflicts.conflictSet("n")!!
        assertEquals(listOf("SERVER"), set.base.map { it.update })
        assertEquals(listOf("REFUSED"), set.edits.map { it.update })
        assertNull(store.conflicts.conflictSet("other"))
    }

    @Test
    fun conflictsAreCopiedOneReplacedCopyAtATime() = runTest {
        syncedAt("n", "e1", "ONE")
        store.editor.addPending("n", "ON-ONE", "e1")
        var sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "TWO", "SV2", "Epoch mismatch")))
        store.editor.addPending("n", "ON-TWO", "e2")
        sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e3", "THREE", "SV3", "Epoch mismatch")))
        val first = store.conflicts.conflictSet("n")!!
        assertEquals(listOf("ONE"), first.base.map { it.update })
        assertEquals(listOf("ON-ONE"), first.edits.map { it.update })
        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("copy1", "Note (conflict)", "COPY1"), first.edits.map { it.id }))
        val second = store.conflicts.conflictSet("n")!!
        assertEquals(listOf("TWO"), second.base.map { it.update })
        assertEquals(listOf("ON-TWO"), second.edits.map { it.update })
    }

    @Test
    fun aConflictCopyIsStoredWithTheEditsItHoldsInOneGo() = runTest {
        syncedAt("n", "e1", "OLD")
        store.editor.addPending("n", "EDIT", "e1")
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
        val set = store.conflicts.conflictSet("n")!!
        val ids = set.edits.map { it.id }
        // Rows of another note, or ones that are not edits kept apart, refuse the copy.
        val other = store.editor.addPending("x", "X", null)
        assertFalse(store.conflicts.saveConflictCopy("n", PageNote("c", "T", "U"), ids + other))
        assertFalse(store.conflicts.saveConflictCopy("n", PageNote("c", "T", "U"), set.base.map { it.id }))
        assertFalse(store.conflicts.saveConflictCopy("n", PageNote("c", "T", "U"), emptyList()))
        assertNull(store.editor.note("c"))

        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("c", "Note (conflict)", "COPY"), ids))
        assertEquals(emptyList<String>(), stored("n", UpdateEntity.CONFLICT))
        // Marked, never deleted (A309): a later edit of e1 may build on them.
        assertEquals(listOf("EDIT"), stored("n", UpdateEntity.COPIED))
        assertEquals(listOf("c"), db.updates().updates("n", UpdateEntity.COPIED).map { it.copiedTo })
        assertEquals(listOf("OLD"), stored("n", UpdateEntity.BASE))
        assertEquals(listOf("RESTORED"), stored("n", UpdateEntity.SYNCED))
        assertEquals(listOf("COPY"), stored("c", UpdateEntity.PENDING))
        val copy = store.editor.note("c")!!
        assertEquals("Note (conflict)", copy.title)
        assertTrue(copy.toFile)
        assertNull(copy.fileIn)
        assertEquals(1_000L, copy.updatedAt)
        // The same copy twice: refused.
        assertFalse(store.conflicts.saveConflictCopy("n", PageNote("c", "Again", "COPY"), ids))
    }

    /**
     * A conflict copy is filed beside its original (A757): in the original's folder, never the top
     * level by default.
     */
    @Test
    fun aConflictCopyIsFiledBesideItsOriginalNeverAtTheTopLevel() = runTest {
        store.saveTree(
            SyncTree("h1", folders = listOf(TreeFolder("w", "Work", position = "a0"), TreeFolder("plans", "Plans", "w")), notes = listOf(TreeNote("n", "plans", "a0"))),
        )
        syncedAt("n", "e1", "OLD")
        store.editor.addPending("n", "EDIT", "e1")
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
        val set = store.conflicts.conflictSet("n")!!
        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("c", "Note (conflict)", "COPY"), set.edits.map { it.id }))
        val copy = store.editor.note("c")!!
        assertTrue(copy.toFile)
        assertEquals("plans", copy.fileIn)
        // Listed there at once, offline too.
        assertEquals("plans", store.placement.folderOf("c"))

        // A note moved here and not filed yet: the copy goes where the move takes it.
        store.placement.moveNote("n", "w")
        store.editor.addPending("n", "LATER", "e2")
        val again = store.content("n")
        store.saveExchange(Exchange.decide(again, Exchange.entry(again), BatchNoteReply("n", "e3", "NEWER", "SV10", "Epoch mismatch")))
        val second = store.conflicts.conflictSet("n")!!
        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("c2", "Note (conflict 2)", "COPY2"), second.edits.map { it.id }))
        assertEquals("w", store.editor.note("c2")!!.fileIn)
    }

    @Test
    fun aDeletedNotesLastEditsBecomeACopyAndTheNoteStaysGone() = runTest {
        syncedAt("n", "e1", "OLD")
        store.editor.addPending("n", "EDIT", "e1")
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", error = "Gone")))
        assertTrue(store.editor.note("n")!!.gone)
        assertEquals(listOf("OLD"), stored("n", UpdateEntity.BASE))
        val set = store.conflicts.conflictSet("n")!!
        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("c", "Copy", "COPY"), set.edits.map { it.id }))
        // A tombstone (A310): listed nowhere, and a late edit of it joins its copy instead of reviving it.
        assertTrue(store.editor.note("n")!!.gone)
        assertFalse(store.editor.observeList().first().any { it.id == "n" })
        store.editor.addPending("n", "LATE", "e1")
        assertEquals(listOf("LATE"), stored("n", UpdateEntity.CONFLICT))
        assertEquals(2, store.editor.unsentCount())
    }

    /** A day's note deleted for good leaves its id known (A828), so the day's next note takes another. */
    @Test
    fun aPurgedDailyNoteLeavesATombstoneInNoList() = runTest {
        store.saveChanges(
            ChangesPage(1, notes = listOf(ChangedNote("d", 1, kind = "daily", period = "2026-10-21"), ChangedNote("n", 1))),
        )
        assertEquals("d", store.periodic.heldElsewhere("salted", "daily", "2026-10-21"))
        assertNull(store.periodic.heldElsewhere("d", "daily", "2026-10-21"))
        // The Mac's copy of the day in Trash: the one still in the lists opens, and nothing comes back.
        store.saveChanges(ChangesPage(1, notes = listOf(ChangedNote("mac", 1, kind = "daily", period = "2026-10-21", deleted = true))))
        assertEquals("d", store.periodic.heldElsewhere("mac", "daily", "2026-10-21"))
        assertEquals(emptyList<String>(), store.periodic.purged())
        store.saveChanges(ChangesPage(2, notes = listOf(ChangedNote("d", 2, purged = true), ChangedNote("n", 2, purged = true))))
        assertEquals(listOf("d"), store.periodic.purged())
        assertNull(store.editor.note("n"))
        assertEquals(emptyList<String>(), store.editor.observeList().first().map { it.id })
        assertNull(store.periodic.heldElsewhere("salted", "daily", "2026-10-21"))
    }

    @Test
    fun aPurgeKeepsWhatTheServerHadForTheEditsLeft() = runTest {
        syncedAt("apart", "e1", "SERVER")
        db.updates().insert(UpdateEntity(noteId = "apart", state = UpdateEntity.CONFLICT, update = "MINE", epoch = "e1"))
        store.saveChanges(ChangesPage(2, notes = listOf(ChangedNote("apart", 2, purged = true))))
        assertEquals(listOf("SERVER"), stored("apart", UpdateEntity.BASE))
        assertEquals(listOf("SERVER"), store.conflicts.conflictSet("apart")!!.base.map { it.update })
        // Deleted for good elsewhere: it leaves every list (S5).
        assertTrue(store.editor.note("apart")!!.gone)
        assertFalse(store.editor.observeList().first().any { it.id == "apart" })
    }

    @Test
    fun basesNoEditNeedsAreDropped() = runTest {
        syncedAt("n", "e1", "OLD")
        val sent = store.content("n")
        // A restore with no edits of the old copy: its base is kept for an editor's last flush only.
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
        assertEquals(listOf("OLD"), stored("n", UpdateEntity.BASE))
        syncedAt("m", "f1", "M-OLD")
        store.editor.addPending("m", "M-EDIT", "f1")
        val m = store.content("m")
        store.saveExchange(Exchange.decide(m, Exchange.entry(m), BatchNoteReply("m", "f2", "M-NEW", "SV9", "Epoch mismatch")))
        assertEquals(1, store.conflicts.dropUnneededBases())
        assertEquals(emptyList<String>(), stored("n", UpdateEntity.BASE))
        assertEquals(listOf("M-OLD"), stored("m", UpdateEntity.BASE))
    }

    @Test
    fun aNoteTheEditorMadeIsStoredToUploadThenFile() = runTest {
        assertTrue(store.periodic.addLocalNote(PageNote("new", "Plans", "WHOLE"), fileIn = "f"))
        assertFalse(store.periodic.addLocalNote(PageNote("new", "Again", "X"), fileIn = null))
        assertEquals(listOf("WHOLE"), stored("new", UpdateEntity.PENDING))
        assertEquals("Plans", store.editor.note("new")?.title)
        // Not filed until the server has its content.
        assertEquals(emptyList<String>(), store.placement.readyToFile().map { it.id })
        val sent = store.content("new")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("new", "e", "", "SV", null)))
        assertEquals(listOf("f"), store.placement.readyToFile().map { it.fileIn })
        store.placement.markFiled("new", "f")
        assertEquals(emptyList<String>(), store.placement.readyToFile().map { it.id })
    }

    @Test
    fun theDirectoryListsLiveNotesWithTheirFolderNames() = runTest {
        store.saveChanges(
            ChangesPage(
                1,
                notes = listOf(
                    ChangedNote("a", 1, "Alpha", "", 1),
                    ChangedNote("b", 1, "Beta", "", 2),
                    ChangedNote("t", 1, "Trashed", "", 3, deleted = true),
                ),
            ),
        )
        store.saveTree(SyncTree(hash = "h", rootSortMode = "manual", folders = listOf(TreeFolder("f", "Projects")), notes = listOf(TreeNote("a", "f", "a0"))))
        assertEquals(
            listOf(DirectoryEntry("b", "Beta", null), DirectoryEntry("a", "Alpha", "Projects")),
            store.periodic.observeDirectory().first(),
        )
    }

    // --- review B1 and S5: conflict copies keep every edit (A309, A310) ---

    /** Synced at e1, edited, then the server restored it (e2): the edits kept apart, and their base. */
    private suspend fun restoredAfter(vararg edits: String) {
        syncedAt("n", "e1", "OLD")
        edits.forEach { store.editor.addPending("n", it, "e1") }
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
    }

    @Test
    fun aLateEditOfACopiedCopyBuildsOnEverythingAndMergesIntoTheCopy() = runTest {
        // Trigger (a): the page's last seconds of typing arrive after the copy was made.
        restoredAfter("EDIT")
        val first = store.conflicts.conflictSet("n")!!
        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("c", "Note (conflict copy)", "COPY"), first.edits.map { it.id }))
        store.editor.addPending("n", "FLUSHED-LATE", "e1")
        val late = store.conflicts.conflictSet("n")!!
        assertEquals("e1", late.epoch)
        // Never an empty base: what the server had of e1 and the edit already copied.
        assertEquals(listOf("OLD", "EDIT"), late.base.map { it.update })
        assertEquals(listOf("FLUSHED-LATE"), late.edits.map { it.update })
        assertEquals("c", late.into?.noteId)
        assertEquals(listOf("COPY"), late.into?.updates?.map { it.update })
        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("c", "Note (conflict copy)", "MERGED"), late.edits.map { it.id }, merged = true))
        assertEquals(listOf("COPY", "MERGED"), stored("c", UpdateEntity.PENDING))
        assertEquals(listOf("EDIT", "FLUSHED-LATE"), stored("n", UpdateEntity.COPIED))
        // A merge into a copy the phone does not have is refused.
        store.editor.addPending("n", "LATER", "e1")
        val later = store.conflicts.conflictSet("n")!!
        assertFalse(store.conflicts.saveConflictCopy("n", PageNote("missing", "T", "U"), later.edits.map { it.id }, merged = true))
    }

    @Test
    fun editsTheServerRefusesOneAfterAnotherAreCopiedWithTheEarlierOnes() = runTest {
        // Trigger (b): refused for good on the current copy, one per exchange.
        syncedAt("n", "e1", "SERVER")
        db.updates().insert(UpdateEntity(noteId = "n", state = UpdateEntity.CONFLICT, update = "REFUSED-1", epoch = "e1"))
        val first = store.conflicts.conflictSet("n")!!
        assertTrue(store.conflicts.saveConflictCopy("n", PageNote("c1", "T", "C1"), first.edits.map { it.id }))
        db.updates().insert(UpdateEntity(noteId = "n", state = UpdateEntity.CONFLICT, update = "REFUSED-2", epoch = "e1"))
        val second = store.conflicts.conflictSet("n")!!
        assertEquals(listOf("SERVER", "REFUSED-1"), second.base.map { it.update })
        assertEquals(listOf("REFUSED-2"), second.edits.map { it.update })
    }

    @Test
    fun aPurgeWithPendingEditsKeepsTheirBaseThroughThePassThatFollows() = runTest {
        // Trigger (c): purged while edits were still pending.
        syncedAt("n", "e1", "SERVER")
        store.editor.addPending("n", "PENDING", "e1")
        store.saveChanges(ChangesPage(2, notes = listOf(ChangedNote("n", 2, purged = true))))
        assertEquals(0, store.conflicts.dropUnneededBases())
        assertEquals(listOf("SERVER"), stored("n", UpdateEntity.BASE))
        // Kept apart at once: they can never upload. And the note leaves the lists (S5).
        assertEquals(listOf("PENDING"), stored("n", UpdateEntity.CONFLICT))
        assertTrue(store.editor.note("n")!!.gone)
        // Still due if anything else sent them: the server's Gone keeps the base too.
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", error = "Gone")))
        assertEquals(listOf("SERVER"), store.conflicts.conflictSet("n")!!.base.map { it.update })
    }

    @Test
    fun aBaseStaysWhileAnEditOfItsCopyIsPendingOrAnEditorHoldsIt() = runTest {
        syncedAt("n", "e1", "OLD")
        val sent = store.content("n")
        store.saveExchange(Exchange.decide(sent, Exchange.entry(sent), BatchNoteReply("n", "e2", "RESTORED", "SV9", "Epoch mismatch")))
        // An open editor may still flush its last edits of e1.
        assertEquals(0, store.conflicts.dropUnneededBases { noteId, epoch -> noteId == "n" && epoch == "e1" })
        assertEquals(listOf("OLD"), stored("n", UpdateEntity.BASE))
        // A pending edit of e1 (stored as the reply landed) keeps it too.
        val pending = db.updates().insert(UpdateEntity(noteId = "n", state = UpdateEntity.PENDING, update = "P", epoch = "e1"))
        assertEquals(0, store.conflicts.dropUnneededBases())
        db.updates().delete(listOf(pending))
        assertEquals(1, store.conflicts.dropUnneededBases())
    }

    @Test
    fun copiedEditsGoOnlyOnceNothingOfTheirCopyCanCome() = runTest {
        restoredAfter("EDIT")
        val set = store.conflicts.conflictSet("n")!!
        store.conflicts.saveConflictCopy("n", PageNote("c", "T", "COPY"), set.edits.map { it.id })
        assertEquals(0, store.conflicts.dropUnneededBases { _, epoch -> epoch == "e1" })
        assertEquals(listOf("EDIT"), stored("n", UpdateEntity.COPIED))
        assertEquals(2, store.conflicts.dropUnneededBases())
        assertEquals(emptyList<String>(), stored("n", UpdateEntity.COPIED))
        assertEquals(emptyList<String>(), stored("n", UpdateEntity.BASE))
        // The copy is not touched.
        assertEquals(listOf("COPY"), stored("c", UpdateEntity.PENDING))
    }

    @Test
    fun editsKeptByAT32BuildWithNoBaseAreNeverCopiedOntoNothing() = runTest {
        // Trigger (d): conflict rows from schema 2, made on e1, with no base rows; the note is at e2.
        syncedAt("n", "e2", "RESTORED")
        db.updates().insert(UpdateEntity(noteId = "n", state = UpdateEntity.CONFLICT, update = "T32-EDIT", epoch = "e1"))
        val set = store.conflicts.conflictSet("n")!!
        assertEquals(emptyList<String>(), set.base.map { it.update })
        assertNull(set.into)
        // The page refuses such a copy; the edits are kept, counted, and not asked about again.
        assertTrue(store.conflicts.saveNoCopy("n", set.edits.map { it.id }, NoteStore.NoCopy.INCOMPLETE))
        assertEquals(listOf("T32-EDIT"), stored("n", UpdateEntity.KEPT))
        assertEquals(1, store.conflicts.observeKeptCount().first())
        assertEquals(1, store.editor.unsentCount())
        assertEquals(emptyList<String>(), store.conflicts.notesWithConflicts())
        assertNull(store.conflicts.conflictSet("n"))
        // Never dropped.
        store.conflicts.dropUnneededBases()
        assertEquals(listOf("T32-EDIT"), stored("n", UpdateEntity.KEPT))
    }

    @Test
    fun editsThatLeaveNothingToKeepAreMarkedCopiedWithNoCopy() = runTest {
        restoredAfter("TYPED-AND-DELETED")
        val set = store.conflicts.conflictSet("n")!!
        assertTrue(store.conflicts.saveNoCopy("n", set.edits.map { it.id }, NoteStore.NoCopy.EMPTY))
        assertEquals(listOf<String?>(null), db.updates().updates("n", UpdateEntity.COPIED).map { it.copiedTo })
        assertEquals(0, store.editor.unsentCount())
        assertEquals(0, store.conflicts.observeKeptCount().first())
        // Rows no longer kept apart refuse a second answer.
        assertFalse(store.conflicts.saveNoCopy("n", set.edits.map { it.id }, NoteStore.NoCopy.INCOMPLETE))
    }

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

    @Test
    fun theNoteListGoesOnOnlyWhenAColumnItShowsChanges() = kotlinx.coroutines.runBlocking {
        // PEN-292: a sync writes cursors and clocks to every note it reads; the list stays put.
        store.saveChanges(ChangesPage(clock = 1, notes = listOf(ChangedNote("a", 1, "Groceries", "eggs", 100))))
        val lists = kotlinx.coroutines.channels.Channel<List<NoteListRow>>(kotlinx.coroutines.channels.Channel.UNLIMITED)
        val watching = launch(kotlinx.coroutines.Dispatchers.IO) { store.editor.observeList().collect { lists.send(it) } }
        try {
            assertEquals(listOf("Groceries"), kotlinx.coroutines.withTimeout(5_000) { lists.receive() }.map { it.title })
            db.notes().updateContentState("a", cursor = "c2", epoch = "e2", contentClock = 1, gone = false)
            assertNull(kotlinx.coroutines.withTimeoutOrNull(1_000) { lists.receive() })
            // A title it shows: the list goes on (so the quiet above was the filter, not a deaf flow).
            store.saveChanges(ChangesPage(clock = 2, notes = listOf(ChangedNote("a", 2, "Groceries!", "eggs", 200))))
            assertEquals(listOf("Groceries!"), kotlinx.coroutines.withTimeout(5_000) { lists.receive() }.map { it.title })
        } finally {
            watching.cancel()
        }
    }
}
