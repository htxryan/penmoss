package app.penmoss.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import app.penmoss.engine.api.ChangedNote
import app.penmoss.engine.api.ChangesPage
import app.penmoss.engine.api.TreeNote
import app.penmoss.engine.api.SyncTree
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * A phone's T32 database (schema 2) opened by T33 (schema 3, A308), T34 (schema 4, A337) and T38
 * (schema 5, A359), and up to schema 8 (T40 P3a, A430, A431), and on to 20 (A1536): every row
 * survives, the new columns take their defaults, and edits a T32 build kept
 * apart, with no base rows, are kept rather than copied onto nothing (A309).
 * The schema-2 tables are made from the schema Room exported for that version.
 */
@RunWith(AndroidJUnit4::class)
class MigrationTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val name = "migration-test.db"

    @After
    fun delete() {
        context.deleteDatabase(name)
    }

    private fun createVersion2() = createVersion(2) { db ->
        db.execSQL(
            "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, folderId, position, contentClock, cursor, epoch, gone) " +
                "VALUES ('n', 'Trip', 'eggs', 5, 3, 0, NULL, 'a0', 3, 'SV', 'e2', 0)",
        )
        db.execSQL("INSERT INTO updates (noteId, state, data, epoch) VALUES ('n', 0, 'SERVER', NULL)")
        db.execSQL("INSERT INTO updates (noteId, state, data, epoch) VALUES ('n', 1, 'PENDING', 'e2')")
        // Kept apart by a T32 build after a restore: made on e1, whose base was never kept.
        db.execSQL("INSERT INTO updates (noteId, state, data, epoch) VALUES ('n', 2, 'T32-CONFLICT', 'e1')")
    }

    /** The FTS content-sync triggers Room makes for [version]'s schema. */
    private fun contentSyncTriggers(version: Int): List<String> {
        val schema = Json.parseToJsonElement(File("schemas/app.penmoss.data.PenmossDatabase/$version.json").readText()) as JsonObject
        return ((schema["database"] as JsonObject)["entities"] as JsonArray).flatMap { entity ->
            ((entity as JsonObject)["contentSyncTriggers"] as? JsonArray).orEmpty().map { (it as JsonPrimitive).content }
        }
    }

    /** A database as a build of [version] made it, from the schema Room exported, with [rows]. */
    private fun createVersion(version: Int, rows: (SQLiteDatabase) -> Unit) {
        val schema = Json.parseToJsonElement(File("schemas/app.penmoss.data.PenmossDatabase/$version.json").readText()) as JsonObject
        val database = schema["database"] as JsonObject
        val file = context.getDatabasePath(name).apply { parentFile?.mkdirs() }
        SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
            for (entity in database["entities"] as JsonArray) {
                entity as JsonObject
                val table = (entity["tableName"] as JsonPrimitive).content
                db.execSQL((entity["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                for (index in (entity["indices"] as? JsonArray).orEmpty()) {
                    db.execSQL(((index as JsonObject)["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                }
            }
            for (query in database["setupQueries"] as JsonArray) db.execSQL((query as JsonPrimitive).content)
            rows(db)
            db.version = version
        }
    }

    @Test
    fun aT32DatabaseOpensWithEveryRowAndKeepsItsKeptApartEdits() = runTest {
        createVersion2()
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            val note = store.editor.note("n")!!
            assertEquals("Trip", note.title)
            assertEquals("e2", note.epoch)
            assertFalse(note.toFile)
            assertNull(note.fileIn)
            assertEquals(listOf("SERVER"), db.updates().updates("n", UpdateEntity.SYNCED).map { it.update })
            assertEquals(listOf("PENDING"), db.updates().updates("n", UpdateEntity.PENDING).map { it.update })
            assertEquals(listOf<String?>(null), db.updates().updates("n", UpdateEntity.SYNCED).map { it.copiedTo })
            assertEquals(2, store.editor.unsentCount())
            assertEquals(0, db.attachments().waitingCount())
            // Schema 4 (T34): the captures table, empty.
            assertEquals(0, db.captures().count())
            // Schema 5 (T38, A359): no move made here, so nothing to check it against.
            assertFalse(note.checkFrom)
            assertNull(note.movedFrom)

            // No base for e1 on this phone: the edit is offered with nothing made up for it,
            // and the page (which refuses such a copy) leaves it kept.
            val set = store.conflicts.conflictSet("n")!!
            assertEquals(listOf("T32-CONFLICT"), set.edits.map { it.update })
            assertTrue(set.base.isEmpty())
            assertTrue(store.conflicts.saveNoCopy("n", set.edits.map { it.id }, NoteStore.NoCopy.INCOMPLETE))
            assertEquals(1, store.conflicts.observeKeptCount().first())
            assertEquals(2, store.editor.unsentCount())
        } finally {
            db.close()
        }
    }

    @Test
    fun aNoteWaitingToBeFiledByAT34BuildIsStillFiledWithNothingToCheck() = runTest {
        // A link's new note made by a T33/T34 build, uploaded, not filed yet.
        createVersion(4) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, folderId, position, contentClock, cursor, epoch, gone, toFile, fileIn) " +
                    "VALUES ('made', 'Linked', '', 5, 0, 0, NULL, '', 4, 'SV', 'e1', 0, 1, 'garden')",
            )
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            val note = store.editor.note("made")!!
            assertTrue(note.toFile)
            assertEquals("garden", note.fileIn)
            assertFalse(note.checkFrom)
            assertEquals(listOf("made"), store.placement.readyToFile().map { it.id })
        } finally {
            db.close()
        }
    }

    @Test
    fun aT39DatabaseOpensWithItsSettingsAndNoSettingChangesToSend() = runTest {
        // A T38/T39 build's database (schema 5) holding the theme the last pass brought (A305).
        createVersion(5) { db ->
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('appearance', '{\"mode\":\"dark\"}')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('captureDestination', 'inbox')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            // Schema 6 (T40 P1, A411): the pending_settings table, empty.
            assertEquals(0, db.pendingSettings().count())
            assertEquals(0, store.editor.unsentCount())
            assertEquals("inbox", store.settings.captureDestination())
            // Until a tree with settings comes, nothing is known to change.
            assertFalse(store.settings.settingsNow().known)
        } finally {
            db.close()
        }
    }

    @Test
    fun aT40P2DatabaseOpensWithItsTrashAndNothingToSendForIt() = runTest {
        // A T40 P2 build's database (schema 6): one note in Trash (deleted elsewhere), one listed.
        createVersion(6) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, folderId, position, contentClock, cursor, epoch, gone, toFile, fileIn, checkFrom, movedFrom) " +
                    "VALUES ('old', 'Old plan', '', 5, 3, 1, NULL, '', 3, 'SV', 'e1', 0, 0, NULL, 0, NULL), " +
                    "('soup', 'Soup', '', 6, 4, 0, NULL, '', 4, 'SV', 'e1', 0, 0, NULL, 0, NULL)",
            )
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('changesClock', '9')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            // Schema 7 (T40 P3a, A430): no move to Trash or restore asked here.
            assertEquals(0, store.editor.note("old")!!.trashChange)
            assertEquals(0, store.trash.trashChangesWaiting())
            assertEquals(0, store.editor.unsentCount())
            assertEquals(listOf("old"), store.trash.observeTrash().first().map { it.id })
            assertTrue(store.trash.moveToTrash("soup"))
            assertEquals(1, store.editor.unsentCount())
            // Schema 8 (A431): the next pass reads every index row again, so each note's seq is
            // filled, not left at 0 for a note unchanged since.
            assertEquals(0, store.changesClock())
        } finally {
            db.close()
        }
    }

    @Test
    fun aT40P3aBuildsSchema7OpensAndItsNotesSeqsAreFilledByTheNextPass() = runTest {
        // The first P3a build's database (5b85fea, schema 7): a move to Trash queued, a note
        // read up to changes clock 9, and no seqs yet.
        createVersion(7) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, folderId, position, contentClock, cursor, epoch, gone, toFile, fileIn, checkFrom, movedFrom, trashChange, trashChangeAt) " +
                    "VALUES ('old', 'Old plan', '', 5, 3, 1, NULL, '', 3, 'SV', 'e1', 0, 0, NULL, 0, NULL, 1, 7), " +
                    "('soup', 'Soup', '', 6, 4, 0, NULL, '', 4, 'SV', 'e1', 0, 0, NULL, 0, NULL, 0, 0)",
            )
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('changesClock', '9')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            // Its queued move to Trash is kept, never tried; nothing to say.
            val old = store.editor.note("old")!!
            assertEquals(NoteEntity.TRASH_QUEUED, old.trashChange)
            assertFalse(old.trashTried)
            assertEquals(0, store.trash.observeTrashNotices().first().size)
            assertEquals(1, store.trash.trashChangesWaiting())
            // Read from the start again: the rows the server sends fill every seq, the
            // unchanged note's too.
            assertEquals(0, store.changesClock())
            assertEquals(0, store.editor.note("soup")!!.seq)
            store.saveChanges(
                ChangesPage(
                    9,
                    notes = listOf(
                        ChangedNote("old", 3, "Old plan", "", 5, deleted = false, seq = 12),
                        ChangedNote("soup", 4, "Soup", "", 6, seq = 15),
                    ),
                ),
            )
            assertEquals(15, store.editor.note("soup")!!.seq)
            assertEquals(12, store.editor.note("old")!!.seq)
            // The move asked before the upgrade still holds the note in Trash here.
            assertTrue(store.editor.note("old")!!.deleted)
            assertEquals(9, store.changesClock())
        } finally {
            db.close()
        }
    }

    /** A P3a database (schema 8) opens at 9 (T40 P3b, A435): the version-list cache starts empty. */
    @Test
    fun aT40P3aBuildsSchema8OpensAndCachesAVersionList() = runTest {
        createVersion(8) { }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertNull(store.editor.cachedHistory("n"))
            store.editor.cacheHistory("n", """{"versions":[],"unversioned":null}""")
            assertEquals("""{"versions":[],"unversioned":null}""", store.editor.cachedHistory("n")!!.json)
        } finally {
            db.close()
        }
    }

    /** A P3b database (schema 9) opens at 10 (T40 P4, A443): no folder changes wait, and none are said. */
    @Test
    fun aT40P3bBuildsSchema9OpensWithEmptyFolderOps() = runTest {
        createVersion(9) { }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertEquals(0, store.folders.folderOpsWaiting())
            assertTrue(store.folders.observeFolderNotices().first().isEmpty())
        } finally {
            db.close()
        }
    }

    /** A P4 database (schema 10) opens at 11 (T40 P4 review B3): its folder changes start untried. */
    @Test
    fun aT40P4BuildsSchema10OpensWithUntriedFolderOps() = runTest {
        createVersion(10) { db ->
            db.execSQL(
                "INSERT INTO folder_ops (folderId, kind, name, parentId, label) " +
                    "VALUES ('f1', 'CREATE', 'Projects', NULL, 'Projects')",
            )
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            val ops = store.folders.folderOpsDue()
            assertEquals(1, ops.size)
            assertEquals(FolderOpEntity.CREATE, ops[0].kind)
            assertFalse(ops[0].tried)
            assertEquals(1, store.folders.folderOpsWaiting())
        } finally {
            db.close()
        }
    }

    /** A T40 P4 database (schema 11) opens at 12 (T40 P5): notes default to kind `note`, with no daily intent. */
    @Test
    fun aT40P4BuildsSchema11OpensWithNotesAndNoDailyIntents() = runTest {
        createVersion(11) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone) " +
                    "VALUES ('n1', 'Plain', '', 10, 0, 0, '', -1, 0), ('d1', '2026-10-21', '', 11, 2, 0, '', -1, 0)",
            )
            // The tree read before the upgrade (its hash covers kinds the old build ignored).
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('treeHash', 'h-with-kinds'), ('changesClock', '9')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            val note = store.editor.note("n1")!!
            assertEquals("note", note.kind)
            assertNull(note.period)
            assertNull(note.fileKind)
            assertNull(note.fileDate)
            assertTrue(store.placement.readyToFile().isEmpty())
            assertTrue(store.periodic.observeJournalMarks().first().isEmpty())
            // The whole tree is read again, so the journal notes it lists are marked (review S1).
            // Schema 12 left the changes cursor standing; schema 14 (T40 P7, A473), which this
            // database also passes through, starts it again so every row's links are read.
            assertNull(store.treeHash())
            assertEquals(0, store.changesClock())
            store.saveTree(SyncTree("h-with-kinds", notes = listOf(TreeNote("n1", null, "a0"), TreeNote("d1", null, "a1", kind = "daily", period = "2026-10-21"))))
            assertEquals(listOf("2026-10-21"), store.periodic.observeJournalMarks().first().map { it.period })
        } finally {
            db.close()
        }
    }

    /** A T40 P5 database (schema 12) opens at 13 (T40 P8): notes keep their place, no toggles are kept yet. */
    @Test
    fun aT40P5BuildsSchema12OpensWithNoTogglesKept() = runTest {
        createVersion(12) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind) " +
                    "VALUES ('n1', 'Plain', '', 10, 0, 0, '', -1, 0, 'note')",
            )
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            assertEquals("Plain", NoteStore(db).editor.note("n1")!!.title)
            val folds = FoldStore(db.folds())
            assertTrue(folds.folds("n1").isEmpty())
            folds.save("n1", mapOf("note|Details|0" to true))
            assertEquals(mapOf("note|Details|0" to true), folds.folds("n1"))
            // None left: the row goes.
            folds.save("n1", emptyMap())
            assertNull(db.folds().get("n1"))
        } finally {
            db.close()
        }
    }

    /**
     * A T40 P8 database (schema 13) opens at 14 (T40 P7, A473): no note links anywhere yet, so
     * the next pass reads every `/sync/changes` row again from the start, and their links fill
     * the table, the unchanged note's too.
     */
    @Test
    fun aT40P8BuildsSchema13OpensAndReadsEveryNotesLinksAgain() = runTest {
        createVersion(13) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind) " +
                    "VALUES ('a', 'Garden', '', 10, 4, 0, '', 4, 0, 'note'), ('b', 'Review', '', 11, 5, 0, '', 5, 0, 'note')",
            )
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('changesClock', '9')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertEquals(0, store.changesClock())
            assertTrue(store.index.observeBacklinkSources("a").first().isEmpty())
            assertNull(store.index.cachedBacklinks("a"))
            store.saveChanges(
                ChangesPage(
                    9,
                    notes = listOf(
                        ChangedNote("a", 4, "Garden", "", 10, links = emptyList()),
                        ChangedNote("b", 5, "Review", "", 11, links = listOf("a")),
                    ),
                ),
            )
            assertEquals(listOf("b"), store.index.observeBacklinkSources("a").first().map { it.id })
            assertEquals(9, store.changesClock())
        } finally {
            db.close()
        }
    }

    /**
     * A T40 P5 database (schema 12) opens at 15 (T40 P6): held notes are due for their text, never
     * opened here, and `/sync/changes` is read again from the start for each note's tags.
     */
    @Test
    fun aT40P5BuildsSchema12OpensWithTextDueAndChangesReadAgain() = runTest {
        createVersion(12) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind) " +
                    "VALUES ('n1', 'Held', 'first line', 10, 4, 0, '', 4, 0, 'note')",
            )
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('changesClock', '4')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            val note = store.editor.note("n1")!!
            assertTrue(note.textDue)
            assertNull(note.textHash)
            assertEquals(0L, note.openedAt)
            assertEquals(0L, store.changesClock())
            // Due for its text on the next pass that may prefetch, not on a metered one.
            assertEquals(listOf("n1"), store.dueContent(10, prefetch = true, skip = emptySet()).map { it.noteId })
            assertTrue(store.dueContent(10, prefetch = false, skip = emptySet()).isEmpty())
            // Until then its title and first line are found; the new index works.
            assertEquals(listOf("n1"), OfflineSearch(db).search("first").map { it.noteId })
            store.index.savePageText("n1", "a body word")
            assertEquals(listOf("n1"), OfflineSearch(db).search("body").map { it.noteId })
        } finally {
            db.close()
        }
    }

    /**
     * A T40 P7 database (schema 14) opens at 15 (T40 P6, review R1): its links and toggles stay,
     * its notes' text is due, and `/sync/changes` is read again from the start for tags.
     */
    @Test
    fun aT40P7BuildsSchema14OpensWithLinksKeptTextDueAndChangesReadAgain() = runTest {
        createVersion(14) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind) " +
                    "VALUES ('a', 'Garden', 'first line', 10, 4, 0, '', 4, 0, 'note'), ('b', 'Review', '', 11, 5, 0, '', 5, 0, 'note')",
            )
            db.execSQL("INSERT INTO note_links (sourceId, targetId) VALUES ('b', 'a')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('changesClock', '9')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertEquals(listOf("b"), store.index.observeBacklinkSources("a").first().map { it.id })
            assertTrue(store.editor.note("a")!!.textDue)
            assertEquals(0L, store.changesClock())
            val folds = FoldStore(db.folds())
            folds.save("a", mapOf("note|Details|0" to true))
            assertEquals(mapOf("note|Details|0" to true), folds.folds("a"))
            store.index.savePageText("a", "a body word")
            assertEquals(listOf("a"), OfflineSearch(db).search("body").map { it.noteId })
        } finally {
            db.close()
        }
    }

    /**
     * A T40 P6 database (schema 15) opens at 16 (#120, A680): the text it already holds lists its
     * words as written, so a word typed past its stem finds the note at once, with no new pass.
     */
    @Test
    fun aT40P6BuildsSchema15OpensWithItsNotesWordsListed() = runTest {
        createVersion(15) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind, textDue) " +
                    "VALUES ('joy', 'Happiness', 'notes on', 10, 4, 0, '', 4, 0, 'note', 0)",
            )
            // The row and its FTS4 entry as a schema-15 build wrote them (folded and stemmed).
            db.execSQL(
                "INSERT INTO note_texts (noteId, title, body, tags, headings, ftitle, fbody, ftags, fheadings, tokens) " +
                    "VALUES ('joy', 'Happiness', 'Notes on happiness', '', '', 'happi', 'note on happi', '', '', 4)",
            )
            // A body past a CursorWindow (2 MB): the migration reads it in slices (review S3).
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind, textDue) " +
                    "VALUES ('big', 'Log', '', 10, 5, 0, '', 5, 0, 'note', 0)",
            )
            db.execSQL(
                "INSERT INTO note_texts (noteId, title, body, tags, headings, ftitle, fbody, ftags, fheadings, tokens) " +
                    "VALUES ('big', 'Log', ?, '', '', 'log', '', '', '', 1)",
                arrayOf("ab ".repeat(1_100_000) + "zebrafish"),
            )
            db.execSQL("INSERT INTO note_text_fts (docid, ftitle, fbody, ftags, fheadings) SELECT rowid, ftitle, fbody, ftags, fheadings FROM note_texts")
            // Room's sync triggers, as a schema-15 build made them.
            for (sql in contentSyncTriggers(15)) db.execSQL(sql)
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val search = OfflineSearch(db)
            assertEquals(listOf("joy"), search.search("happin").map { it.noteId })
            assertEquals("happiness notes on", db.search().text("joy")!!.fwords)
            // Still found by its stems, and kept current as the text changes.
            assertEquals(listOf("joy"), search.search("happiness", prefixLast = false).map { it.noteId })
            NoteStore(db).index.savePageText("joy", "Conditioning")
            assertEquals(listOf("joy"), search.search("conditio").map { it.noteId })
            assertEquals("happiness conditioning", db.search().text("joy")!!.fwords)
            val raw = db.openHelper.readableDatabase
            raw.query("SELECT fwords FROM note_texts WHERE noteId = 'big'").use { cursor ->
                cursor.moveToNext()
                assertEquals("log ab zebrafish", cursor.getString(0))
            }
            // The update triggers set aside during the migration are back, and Room's new ones made.
            raw.query("SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'note_texts' AND name LIKE '%UPDATE'").use { cursor ->
                cursor.moveToNext()
                assertEquals(4, cursor.getInt(0))
            }
        } finally {
            db.close()
        }
    }

    /**
     * A #120 database (schema 16) opens at 17 (T49, A802): its notes kept, and the feedback
     * outbox there, empty, taking a submission and refusing a second with the same id.
     */
    @Test
    fun anA680BuildsSchema16OpensWithAnEmptyFeedbackOutbox() = runTest {
        createVersion(16) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind, textDue) " +
                    "VALUES ('kept', 'Trip', '', 10, 4, 0, '', 4, 0, 'note', 0)",
            )
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            assertEquals("Trip", NoteStore(db).editor.note("kept")!!.title)
            val outbox = db.feedbackOutbox()
            assertEquals(0, outbox.count())
            assertEquals(1L, outbox.insert(app.penmoss.feedback.FeedbackOutboxEntity("01JBXYZ0000000000000000001", "{}", "Sync broke", createdAt = 5)))
            assertEquals(-1L, outbox.insert(app.penmoss.feedback.FeedbackOutboxEntity("01JBXYZ0000000000000000001", "{}", "again")))
            val row = outbox.get("01JBXYZ0000000000000000001")!!
            assertEquals(app.penmoss.feedback.FeedbackOutboxEntity.QUEUED, row.state)
            assertEquals(0, row.attempts)
            assertNull(row.lastStatus)
            assertEquals(1, outbox.waitingCount())
        } finally {
            db.close()
        }
    }

    /**
     * A T49 database (schema 17) opens at 18 (T43, A750) and on to 20: its folders and their
     * queued changes kept, and the tree read whole again at the next pass (its hash forgotten).
     */
    @Test
    fun aT49BuildsSchema17OpensAt18WithEveryFolderReadAgainForItsNotebookFlag() = runTest {
        createVersion(17) { db ->
            db.execSQL("INSERT INTO folders (id, name, parentId, position, sortMode) VALUES ('w', 'Work', NULL, 'a0', 'manual')")
            db.execSQL("INSERT INTO folder_ops (folderId, kind, name, parentId, label) VALUES ('w', 'RENAME', 'Work', NULL, 'Work')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('treeHash', 'h17')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            val folder = db.folders().get("w")!!
            assertEquals("Work", folder.name)
            val ops = db.folderOps().all()
            assertEquals(listOf(FolderOpEntity.RENAME), ops.map { it.kind })
            assertNull(store.treeHash())
        } finally {
            db.close()
        }
    }

    /**
     * A schema 18 database opens at 19 (T43, fix c) and on to 20: a note waiting to be filed and a
     * folder move waiting to be sent are kept, and a move queued after the upgrade queues as any.
     */
    @Test
    fun aSchema18OpensAt19WithQueuedMovesKeptAndNoNotebookRecordedForThem() = runTest {
        createVersion(18) { db ->
            db.execSQL("INSERT INTO folders (id, name, parentId, position, sortMode, notebook) VALUES ('w', 'Work', NULL, 'a0', 'manual', 1)")
            db.execSQL("INSERT INTO folders (id, name, parentId, position, sortMode, notebook) VALUES ('p', 'Plans', 'w', 'a0', 'manual', 0)")
            db.execSQL("INSERT INTO folders (id, name, parentId, position, sortMode, notebook) VALUES ('q', 'Ideas', 'w', 'a1', 'manual', 0)")
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind, textDue, folderId, toFile, fileIn) " +
                    "VALUES ('kept', 'Trip', '', 10, 4, 0, '', 4, 0, 'note', 0, 'p', 1, 'p')",
            )
            db.execSQL("INSERT INTO folder_ops (folderId, kind, name, parentId, label, notebook) VALUES ('p', 'MOVE', 'Plans', NULL, 'Plans', 0)")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            val note = store.editor.note("kept")!!
            assertEquals(true, note.toFile)
            assertEquals("p", note.fileIn)
            assertEquals(listOf(FolderOpEntity.MOVE), db.folderOps().all().map { it.kind })
            assertEquals(NoteStore.FolderMove.MOVED, store.folders.moveFolder("p", "q"))
            assertEquals(listOf(FolderOpEntity.MOVE, FolderOpEntity.MOVE), db.folderOps().all().map { it.kind })
        } finally {
            db.close()
        }
    }

    /**
     * A schema 19 database opens at 20 (A1536): T43's notebook columns and the settings queue's
     * change time are gone, and every row of the tables Room rebuilt for that is kept with each
     * of its other columns: the notes (their text and search too), the folders, the queued
     * folder changes and the queued settings.
     */
    @Test
    fun aSchema19OpensAt20WithEveryNoteAndItsColumnsKeptAndTheUnusedColumnsGone() = runTest {
        createVersion(19) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, folderId, position, contentClock, cursor, epoch, gone, " +
                    "toFile, fileIn, checkFrom, movedFrom, trashChange, trashChangeAt, seq, trashSeq, trashTried, trashNotice, " +
                    "filePlaceBefore, filePlaceAfter, kind, period, fileKind, fileDate, openedAt, textDue, textHash, moveNotebook) " +
                    "VALUES ('trip', 'Trip to Lisbon', 'trams and tiles', 50, 7, 0, 'w', 'a1', 6, 'SV', 'e3', 0, " +
                    "1, 'p', 1, 'w', 1, 40, 12, 11, 1, 1, 'n0', 'n2', 'note', NULL, 'daily', '2026-11-15', 45, 0, 'h1', 'nb')",
            )
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind, period, textDue) " +
                    "VALUES ('day', '2026-11-15', '', 60, 2, 0, 'a2', 2, 0, 'daily', '2026-11-15', 1)",
            )
            db.execSQL(
                "INSERT INTO note_texts (noteId, title, body, tags, headings, ftitle, fbody, ftags, fheadings, tokens, fwords) " +
                    "VALUES ('trip', 'Trip to Lisbon', 'Trams and tiles', 'travel', '', 'trip to lisbon', 'tram and tile', 'travel', '', 5, 'trip to lisbon trams and tiles travel')",
            )
            db.execSQL("INSERT INTO note_text_fts (docid, ftitle, fbody, ftags, fheadings) SELECT rowid, ftitle, fbody, ftags, fheadings FROM note_texts")
            db.execSQL("INSERT INTO note_word_fts (docid, fwords) SELECT rowid, fwords FROM note_texts")
            for (sql in contentSyncTriggers(19)) db.execSQL(sql)
            db.execSQL("INSERT INTO updates (noteId, state, data, epoch) VALUES ('trip', 1, 'PENDING', 'e3')")
            db.execSQL("INSERT INTO folders (id, name, parentId, position, sortMode, notebook) VALUES ('w', 'Work', NULL, 'a0', 'alpha', 1)")
            db.execSQL("INSERT INTO folders (id, name, parentId, position, sortMode, notebook) VALUES ('p', 'Plans', 'w', 'a0', 'manual', 0)")
            db.execSQL(
                "INSERT INTO folder_ops (folderId, kind, name, fromName, checkName, parentId, fromParentId, checkParent, sortMode, placeBefore, placeAfter, label, tried, notebook, fromNotebook) " +
                    "VALUES ('p', 'MOVE', 'Plans', 'Plans', 1, NULL, 'w', 1, NULL, 'x', NULL, 'Plans', 1, 1, 'nb')",
            )
            db.execSQL("INSERT INTO pending_settings (`key`, value, base, changedAt, sent) VALUES ('mode', '\"dark\"', '\"light\"', 99, '[\"dark\"]')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertEquals(
                NoteEntity(
                    "trip", title = "Trip to Lisbon", excerpt = "trams and tiles", updatedAt = 50, clock = 7, deleted = false, folderId = "w",
                    position = "a1", contentClock = 6, cursor = "SV", epoch = "e3", gone = false, toFile = true, fileIn = "p", checkFrom = true,
                    movedFrom = "w", trashChange = 1, trashChangeAt = 40, seq = 12, trashSeq = 11, trashTried = true, trashNotice = true,
                    filePlaceBefore = "n0", filePlaceAfter = "n2", kind = "note", period = null, fileKind = "daily", fileDate = "2026-11-15",
                    openedAt = 45, textDue = false, textHash = "h1",
                ),
                store.editor.note("trip"),
            )
            assertEquals(
                NoteEntity("day", title = "2026-11-15", updatedAt = 60, clock = 2, position = "a2", contentClock = 2, kind = "daily", period = "2026-11-15"),
                store.editor.note("day"),
            )
            // Its text, its index and its edits waiting to be sent.
            val text = db.search().text("trip")!!
            assertEquals("Trams and tiles", text.body)
            assertEquals("travel", text.tags)
            assertEquals(listOf("trip"), OfflineSearch(db).search("lisbon").map { it.noteId })
            assertEquals(listOf("PENDING"), db.updates().updates("trip", UpdateEntity.PENDING).map { it.update })
            assertEquals(
                listOf(FolderEntity("p", "Plans", "w", "a0", "manual"), FolderEntity("w", "Work", null, "a0", "alpha")),
                db.folders().all().sortedBy { it.id },
            )
            assertEquals(
                listOf(
                    FolderOpEntity(
                        rowId = 1, folderId = "p", kind = FolderOpEntity.MOVE, name = "Plans", fromName = "Plans", checkName = true,
                        parentId = null, fromParentId = "w", checkParent = true, placeBefore = "x", label = "Plans", tried = true,
                    ),
                ),
                db.folderOps().all(),
            )
            assertEquals(listOf(PendingSettingEntity("mode", "\"dark\"", "\"light\"", sent = "[\"dark\"]")), db.pendingSettings().all())
            // The columns themselves are gone.
            val raw = db.openHelper.readableDatabase
            for ((table, column) in listOf("notes" to "moveNotebook", "folders" to "notebook", "folder_ops" to "notebook", "folder_ops" to "fromNotebook", "pending_settings" to "changedAt")) {
                raw.query("SELECT name FROM pragma_table_info('$table')").use { cursor ->
                    val columns = buildList { while (cursor.moveToNext()) add(cursor.getString(0)) }
                    assertFalse("$table.$column", column in columns)
                }
            }
        } finally {
            db.close()
        }
    }

    /**
     * A schema 21 database opens at 22 (B5): every note and its tags stay, no note has property
     * values yet, and the next pass reads `/sync/changes` again from the start to bring them.
     */
    @Test
    fun aSchema21OpensAt22WithNoValuesYetAndChangesReadAgain() = runTest {
        createVersion(21) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind) " +
                    "VALUES ('dune', 'Dune', 'spice', 10, 4, 0, 'a0', 4, 0, 'note')",
            )
            db.execSQL("INSERT INTO note_tags (noteId, tag) VALUES ('dune', 'books')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('changesClock', '9')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertEquals("Dune", store.editor.note("dune")!!.title)
            assertEquals(listOf("books"), db.search().tagsOf("dune"))
            assertEquals(emptyList<NotePropertyEntity>(), db.search().propertiesOf("dune"))
            assertEquals(0L, store.changesClock())
            store.saveChanges(
                ChangesPage(
                    10,
                    notes = listOf(
                        ChangedNote("dune", 10, "Dune", "spice", 10, tags = listOf("books"), properties = JsonObject(mapOf("status" to JsonPrimitive("Reading")))),
                    ),
                ),
            )
            assertEquals(JsonObject(mapOf("status" to JsonPrimitive("Reading"))), store.index.propertiesOf("dune"))
        } finally {
            db.close()
        }
    }

    /**
     * A schema 22 database opens at 23: notes gain `noteKey` (null), folders gain `keyPrefix`
     * (null), `keyFloor` (0), and `keyInherit` (true), and both `changesClock` and `treeHash` are
     * reset so the next sync brings keys and folder counters from the notebook.
     */
    @Test
    fun aSchema22OpensAt23WithKeysAndFolderCountersReadAgain() = runTest {
        createVersion(22) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind) " +
                    "VALUES ('n1', 'Issue one', '', 10, 4, 0, 'a0', 4, 0, 'note')",
            )
            db.execSQL("INSERT INTO folders (id, name, parentId, position, sortMode) VALUES ('f1', 'Issues', NULL, 'a0', 'manual')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('changesClock', '9')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('treeHash', 'abc')")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertNull(store.editor.note("n1")!!.noteKey)
            val folder = db.folders().all().single()
            assertNull(folder.keyPrefix)
            assertEquals(0, folder.keyFloor)
            assertTrue(folder.keyInherit)
            assertEquals(0L, store.changesClock())
            assertNull(store.treeHash())
            store.saveChanges(
                ChangesPage(
                    10,
                    notes = listOf(ChangedNote("n1", 10, "Issue one", "", 10, key = "PEN-1")),
                ),
            )
            assertEquals("PEN-1", store.editor.note("n1")!!.noteKey)
        } finally {
            db.close()
        }
    }
}
