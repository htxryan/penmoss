package app.penmoss.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Schema 23 → 24 migration (A1997): drops `note_texts`, `note_text_fts`, `note_word_fts`,
 * `note_word_terms`, and their triggers while preserving notes, `note_tags`, and `note_properties`.
 */
@RunWith(AndroidJUnit4::class)
class OfflineSearchMigrationTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val name = "offline-search-migration-test.db"

    @After
    fun delete() {
        context.deleteDatabase(name)
    }

    private fun createSchema23(rows: (SQLiteDatabase) -> Unit) {
        val schema = Json.parseToJsonElement(
            File("schemas/app.penmoss.data.PenmossDatabase/23.json").readText(),
        ) as JsonObject
        val database = schema["database"] as JsonObject
        val file = context.getDatabasePath(name).apply { parentFile?.mkdirs() }
        SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
            val entities = database["entities"] as JsonArray
            for (entity in entities) {
                entity as JsonObject
                val table = (entity["tableName"] as JsonPrimitive).content
                db.execSQL((entity["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                for (index in (entity["indices"] as? JsonArray).orEmpty()) {
                    db.execSQL(((index as JsonObject)["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                }
            }
            for (query in database["setupQueries"] as JsonArray) db.execSQL((query as JsonPrimitive).content)
            rows(db)
            for (entity in entities) {
                for (trigger in ((entity as JsonObject)["contentSyncTriggers"] as? JsonArray).orEmpty()) {
                    db.execSQL((trigger as JsonPrimitive).content)
                }
            }
            db.version = 23
        }
    }

    @Test
    fun aSchema23OpensAt24AndDropsOfflineSearchTablesWhileKeepingTagsAndProperties() = runTest {
        createSchema23 { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind, textDue) " +
                    "VALUES ('n1', 'Garden', 'basil', 10, 4, 0, 'a0', 4, 0, 'note', 0)",
            )
            db.execSQL("INSERT INTO note_tags (noteId, tag) VALUES ('n1', 'garden')")
            db.execSQL("INSERT INTO note_properties (noteId, name, position, value) VALUES ('n1', 'aliases', 0, '[\"Backyard\"]')")
            db.execSQL(
                "INSERT INTO note_texts (noteId, title, body, tags, headings, ftitle, fbody, ftags, fheadings, tokens, fwords) " +
                    "VALUES ('n1', 'Garden', 'Grow basil', 'garden', '', 'garden', 'grow basil', 'garden', '', 4, 'garden grow basil')",
            )
            db.execSQL("INSERT INTO note_text_fts (docid, ftitle, fbody, ftags, fheadings) SELECT rowid, ftitle, fbody, ftags, fheadings FROM note_texts")
            db.execSQL("INSERT INTO note_word_fts (docid, fwords) SELECT rowid, fwords FROM note_texts")
            db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS note_word_terms USING fts4aux(note_word_fts)")
        }
        val db = Room.databaseBuilder(context, PenmossDatabase::class.java, name).build()
        try {
            val store = NoteStore(db)
            assertEquals("Garden", store.editor.note("n1")!!.title)
            assertEquals(listOf("garden"), db.search().tagsOf("n1"))
            assertEquals(JsonObject(mapOf("aliases" to JsonArray(listOf(JsonPrimitive("Backyard"))))), store.index.propertiesOf("n1"))
            val raw = db.openHelper.readableDatabase
            for (table in listOf("note_texts", "note_text_fts", "note_word_fts", "note_word_terms")) {
                raw.query("SELECT count(*) FROM sqlite_master WHERE name = ?", arrayOf(table)).use { cursor ->
                    cursor.moveToNext()
                    assertEquals("$table should be dropped", 0, cursor.getInt(0))
                }
            }
            raw.query("SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'note_texts'").use { cursor ->
                cursor.moveToNext()
                assertEquals(0, cursor.getInt(0))
            }
        } finally {
            db.close()
        }
    }
}
