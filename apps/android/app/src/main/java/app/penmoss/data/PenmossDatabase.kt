package app.penmoss.data

import android.content.Context
import androidx.room.AutoMigration
import androidx.room.Database
import androidx.room.DeleteColumn
import androidx.room.DeleteTable
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.AutoMigrationSpec
import androidx.sqlite.db.SupportSQLiteDatabase
import app.penmoss.feedback.FeedbackContextDao
import app.penmoss.feedback.FeedbackOutboxDao
import app.penmoss.feedback.FeedbackOutboxEntity

/** The device's cache (T32): note metadata, the folder tree, and each note's opaque updates. */
@Database(
    entities = [NoteEntity::class, FolderEntity::class, FolderOpEntity::class, UpdateEntity::class, SettingEntity::class, AttachmentEntity::class, CaptureEntity::class, PendingSettingEntity::class, HistoryCacheEntity::class, FoldsEntity::class, NoteLinkEntity::class, NoteTitleLinkEntity::class, BacklinksCacheEntity::class, NoteTagEntity::class, NotePropertyEntity::class, FeedbackOutboxEntity::class],
    version = 25,
    exportSchema = true,
    // 2: each pending edit's epoch (A291). 3: pictures (A304) and notes made on the phone to file (A303).
    // 4: quick captures waiting to be sent (A337). 5: where a note moved here was moved from (A359).
    // 6: settings changed here and not sent yet (A411). 7: Trash and restores asked here (A430).
    // 8: index seqs, requests tried with no answer, and refusals to say (A430, A431).
    // 9: the last version list read for each note, so history reads offline (A435).
    // 10: folder changes made here to send (A443, T40 P4), and reorder anchors on filed notes.
    // 11: folder changes tried with no answer, so a delete sends the delete (T40 P4 review B3).
    // 12: each note's kind and period for the Journal calendar, and periodic notes' daily
    // filing intent (T40 P5). 13: each note's toggles as this phone left them (T40 P8, ED8).
    // 14: which notes link to which, for offline backlinks and the graph, and the last backlinks
    // read for each note (T40 P7, A473, A474).
    // 15: the offline full-text index, each note's tags, when this phone last opened each note,
    // and whether its text is due (T40 P6); `changes` is read again for the tags.
    // 16: each note's words as written, to complete a partly typed word (#120, A680).
    // 17: feedback waiting to be sent, or refused (T49, A796, A802).
    // 18: notebooks (T43): each folder's notebook flag, and notebook changes made here to send;
    // the tree is read again so the flags fill in (A750).
    // 19: the notebook the phone saw a note or folder in when it was moved, sent with the move
    // (T43, A766). 20: those notebook columns and the settings queue's change time go, unread
    // and unwritten since A1470 (A1536). 21: a capture's web clip, its link and boxes, then
    // the note's title and source once the page is saved (PEN-213). 22: each note's property
    // 22: each note's property values, for bases (B5); `changes` is read again for them.
    // 23: each note's sequential key and each folder's key counter.
    // 24: drop the Kotlin Room FTS4 offline search tables (`note_texts`, `note_text_fts`,
    // `note_word_fts`, and the auxiliary `note_word_terms`); Android search now queries the
    // notebook's in-process engine page directly (A1997).
    // 25: links that hold no note, by the title written (A2007); `changes` is read again for them.
    autoMigrations = [
        AutoMigration(from = 1, to = 2),
        AutoMigration(from = 2, to = 3),
        AutoMigration(from = 3, to = 4),
        AutoMigration(from = 4, to = 5),
        AutoMigration(from = 5, to = 6),
        AutoMigration(from = 6, to = 7),
        AutoMigration(from = 7, to = 8, spec = PenmossDatabase.ReadChangesAgain::class),
        AutoMigration(from = 8, to = 9),
        AutoMigration(from = 9, to = 10),
        AutoMigration(from = 10, to = 11),
        AutoMigration(from = 11, to = 12, spec = PenmossDatabase.ReadTreeAgain::class),
        AutoMigration(from = 12, to = 13),
        AutoMigration(from = 13, to = 14, spec = PenmossDatabase.ReadLinksAgain::class),
        AutoMigration(from = 14, to = 15, spec = PenmossDatabase.ReadChangesAgain::class),
        AutoMigration(from = 15, to = 16, spec = PenmossDatabase.ListWords::class),
        AutoMigration(from = 16, to = 17),
        AutoMigration(from = 17, to = 18, spec = PenmossDatabase.ReadTreeAgain::class),
        AutoMigration(from = 18, to = 19),
        AutoMigration(from = 19, to = 20, spec = PenmossDatabase.DropUnusedColumns::class),
        AutoMigration(from = 20, to = 21),
        AutoMigration(from = 21, to = 22, spec = PenmossDatabase.ReadChangesAgain::class),
        AutoMigration(from = 22, to = 23, spec = PenmossDatabase.ReadTreeAndChangesAgain::class),
        AutoMigration(from = 23, to = 24, spec = PenmossDatabase.DropOfflineSearch::class),
        AutoMigration(from = 24, to = 25, spec = PenmossDatabase.ReadLinksAgain::class),
    ],
)
abstract class PenmossDatabase : RoomDatabase() {
    /**
     * Schema 8 adds each note's index seq, which only `changes` rows bring: a note
     * unchanged since would keep 0, and its moves to Trash would be refused over any restore the
     * phone saw before (A431). So the next pass reads every row again from the start, filling
     * them (second review of #94). Schema 15 reads them again for each note's tags (T40 P6), and
     * schema 22 for each note's property values (B5).
     */
    class ReadChangesAgain : AutoMigrationSpec {
        override fun onPostMigrate(db: SupportSQLiteDatabase) {
            // RoomSyncStore's CHANGES_CLOCK: where the next pass reads `changes` from.
            db.execSQL("DELETE FROM settings WHERE `key` = 'changesClock'")
        }
    }

    /**
     * Schema 12 adds each note's kind and period, which the tree brings for every journal note
     * (T40 P5). A phone that stored the tree's hash before upgrading would be told `unchanged`
     * and never learn them, so the next pass reads the whole tree again (T40 P5 review S1).
     * Schema 18 reads it again for each folder's notebook flag and the default notebook's name
     * (T43, A750).
     */
    class ReadTreeAgain : AutoMigrationSpec {
        override fun onPostMigrate(db: SupportSQLiteDatabase) {
            // RoomSyncStore's TREE_HASH: the `since` the next `tree` read sends.
            db.execSQL("DELETE FROM settings WHERE `key` = 'treeHash'")
        }
    }

    /**
     * Schema 23 adds each note's sequential key (`noteKey`) and each folder's key counter
     * (`keyPrefix`, `keyFloor`, `keyInherit`), so the next sync pass reads both `tree` and
     * `changes` again from the start.
     */
    class ReadTreeAndChangesAgain : AutoMigrationSpec {
        override fun onPostMigrate(db: SupportSQLiteDatabase) {
            db.execSQL("DELETE FROM settings WHERE `key` IN ('changesClock', 'treeHash')")
        }
    }

    /**
     * Schema 14 adds which notes link to which, which only `changes` rows bring (T40 P7,
     * A473): a note unchanged since would never link anywhere. So the next pass reads every row
     * again from the start, filling them, as schema 8 did for seqs. Schema 25 reads them again for
     * the links that hold no note, by title (A2007), and for the excerpts A2006 made.
     */
    class ReadLinksAgain : AutoMigrationSpec {
        override fun onPostMigrate(db: SupportSQLiteDatabase) {
            db.execSQL("DELETE FROM settings WHERE `key` = 'changesClock'")
        }
    }

    /**
     * Schema 16 historically backfilled `note_texts.fwords` and rebuilt `note_word_fts` (#120,
     * A680). Schema 24 drops `note_texts`, `note_text_fts` and `note_word_fts` (A1997), so on
     * upgrades passing through 15 → 16 → … → 24 this step is a no-op.
     */
    class ListWords : AutoMigrationSpec

    /**
     * Schema 24 drops the Kotlin Room FTS4 offline search tables (`note_texts`, `note_text_fts`,
     * `note_word_fts`, and the `fts4aux` table `note_word_terms`) now that Android search queries
     * the notebook's in-process engine page directly (A1997). `note_tags` and `note_properties`
     * remain for the tag browser, tag filters, bases and `[[` alias completion.
     */
    @DeleteTable.Entries(
        DeleteTable(tableName = "note_texts"),
        DeleteTable(tableName = "note_text_fts"),
        DeleteTable(tableName = "note_word_fts"),
    )
    class DropOfflineSearch : AutoMigrationSpec {
        override fun onPostMigrate(db: SupportSQLiteDatabase) {
            db.execSQL("DROP TABLE IF EXISTS `note_word_terms`")
        }
    }

    /**
     * Schema 20 drops the columns nothing reads (A1536): T43's notebook flag on folders and on
     * queued folder changes (A750, A756) and the notebook a move was made from (A766), unused
     * since a git notebook has no notebooks inside it (A912, A1470), and the settings queue's
     * change time, written and never read. Room rebuilds each table with its rows.
     */
    @DeleteColumn.Entries(
        DeleteColumn(tableName = "notes", columnName = "moveNotebook"),
        DeleteColumn(tableName = "folders", columnName = "notebook"),
        DeleteColumn(tableName = "folder_ops", columnName = "notebook"),
        DeleteColumn(tableName = "folder_ops", columnName = "fromNotebook"),
        DeleteColumn(tableName = "pending_settings", columnName = "changedAt"),
    )
    class DropUnusedColumns : AutoMigrationSpec

    abstract fun notes(): NoteDao

    abstract fun folders(): FolderDao

    abstract fun folderOps(): FolderOpDao

    abstract fun updates(): UpdateDao

    abstract fun settings(): SettingDao

    abstract fun attachments(): AttachmentDao

    abstract fun captures(): CaptureDao

    abstract fun pendingSettings(): PendingSettingDao

    abstract fun historyCache(): HistoryCacheDao

    abstract fun folds(): FoldsDao
    abstract fun search(): SearchDao

    abstract fun noteLinks(): NoteLinkDao

    abstract fun backlinksCache(): BacklinksCacheDao

    /** Feedback's outbox (T49, A796) for a notebook graph. */
    abstract fun feedbackOutbox(): FeedbackOutboxDao

    /** Captured feedback context counts from this notebook's tables (T49, A791). */
    abstract fun feedbackContext(): FeedbackContextDao

    companion object {
        const val NAME = "penmoss.db"

        /**
         * A git notebook's own database (T50 G7, A880), or the legacy `penmoss.db` schema: the
         * same schema in a file of its own, so nothing crosses sources (A826) and no key needs a source.
         */
        fun open(context: Context, name: String = NAME): PenmossDatabase =
            Room.databaseBuilder(context, PenmossDatabase::class.java, name)
                .addCallback(KEEP_STATEMENTS)
                .build()

        /**
         * Each connection keeps its 100 most recent compiled statements, Android's most, not 25
         * (PEN-299): a sync pass runs more distinct statements than 25 per note, so each one was
         * compiled again for every note of a 10,000-note first sync.
         */
        private val KEEP_STATEMENTS = object : RoomDatabase.Callback() {
            override fun onOpen(db: SupportSQLiteDatabase) {
                db.setMaxSqlCacheSize(MAX_STATEMENTS)
            }
        }

        private const val MAX_STATEMENTS = 100

        fun inMemory(context: Context): PenmossDatabase =
            Room.inMemoryDatabaseBuilder(context, PenmossDatabase::class.java).build()
    }
}
