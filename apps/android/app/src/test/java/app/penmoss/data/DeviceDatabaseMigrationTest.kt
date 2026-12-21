package app.penmoss.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.feedback.FeedbackOutboxEntity
import java.io.File
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * [DeviceDatabase] (`device.db`, PEN-414, A1996): verifies its exported Room v1 schema and its
 * one-time read-only migration from legacy `penmoss.db` across v15, v17, and v23 while leaving
 * legacy personal notes completely untouched (A1041).
 */
@RunWith(AndroidJUnit4::class)
class DeviceDatabaseMigrationTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val deviceName = "device-migration-test.db"
    private val legacyName = "legacy-penmoss-test.db"

    @After
    fun cleanup() {
        context.deleteDatabase(deviceName)
        context.deleteDatabase(legacyName)
    }

    private fun createLegacyVersion(version: Int, seed: (SQLiteDatabase) -> Unit): File {
        val schema = Json.parseToJsonElement(
            File("schemas/app.penmoss.data.PenmossDatabase/$version.json").readText(),
        ) as JsonObject
        val database = schema["database"] as JsonObject
        val file = context.getDatabasePath(legacyName).apply { parentFile?.mkdirs() }
        SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
            for (entity in database["entities"] as JsonArray) {
                entity as JsonObject
                val table = (entity["tableName"] as JsonPrimitive).content
                db.execSQL((entity["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                for (index in (entity["indices"] as? JsonArray).orEmpty()) {
                    db.execSQL(((index as JsonObject)["createSql"] as JsonPrimitive).content.replace("\${TABLE_NAME}", table))
                }
            }
            for (query in database["setupQueries"] as JsonArray) {
                db.execSQL((query as JsonPrimitive).content)
            }
            seed(db)
            db.version = version
        }
        return file
    }

    @Test
    fun exportedDeviceDatabaseV1SchemaListsOnlySettingsAndFeedbackOutbox() {
        val schemaFile = File("schemas/app.penmoss.data.DeviceDatabase/1.json")
        assertTrue("expected exported Room schema at ${schemaFile.path}", schemaFile.isFile)
        val schema = Json.parseToJsonElement(schemaFile.readText()) as JsonObject
        val database = schema["database"] as JsonObject
        val tables = (database["entities"] as JsonArray)
            .map { ((it as JsonObject)["tableName"] as JsonPrimitive).content }
            .sorted()
        assertEquals(listOf("feedback_outbox", "settings"), tables)
    }

    @Test
    fun migratesDeviceSettingsAndOutboxFromLegacyV23WithoutTouchingLegacyNotes() = runTest {
        val legacyFile = createLegacyVersion(23) { db ->
            db.execSQL(
                "INSERT INTO notes (id, title, excerpt, updatedAt, clock, deleted, position, contentClock, gone, kind, textDue) " +
                    "VALUES ('personal-1', 'Personal Note', 'untouched', 10, 1, 0, 'a0', 1, 0, 'note', 0)",
            )
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('syncedSettings', '{\"theme.id\":\"forest\"}')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('localSettings', '{\"theme.mode\":\"dark\"}')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('settingsRefused', '{\"keys\":[\"x\"],\"message\":\"nope\"}')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('captureDestination', 'inbox')")
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('tagList', '[\"ignore-me\"]')")
            db.execSQL(
                "INSERT INTO feedback_outbox (id, payload, title, screenshots, state, attempts, nextAttemptAt, lastStatus, lastError, createdAt) " +
                    "VALUES ('fb-queued', '{\"submissionId\":\"fb-queued\"}', 'Queued bug', 'shot.png', 'queued', 1, 200, 503, 'retry', 100)",
            )
            db.execSQL(
                "INSERT INTO feedback_outbox (id, payload, title, screenshots, state, attempts, nextAttemptAt, lastStatus, lastError, createdAt) " +
                    "VALUES ('fb-failed', '{\"submissionId\":\"fb-failed\"}', 'Failed bug', '', 'failed', 3, 0, 422, 'invalid', 150)",
            )
        }

        val deviceDb = DeviceDatabase.open(context, name = deviceName, legacyFile = legacyFile)
        try {
            val store = DeviceSettingsStore(deviceDb)
            val state = store.settingsNow()
            assertTrue(state.known)
            assertEquals("forest", state.settings.themeId)
            assertEquals(SettingsStore.SettingsRefusal(listOf("x"), "nope"), state.refused)
            assertEquals("dark", (store.localSettingsNow()["theme.mode"] as JsonPrimitive).content)
            assertEquals("inbox", store.captureDestination())
            assertNull(deviceDb.settings().get("tagList"))
            assertEquals("1", deviceDb.settings().get(DeviceDatabase.MIGRATED_KEY))

            val queued = deviceDb.feedbackOutbox().get("fb-queued")
            assertNotNull(queued)
            assertEquals(FeedbackOutboxEntity.QUEUED, queued!!.state)
            assertEquals("shot.png", queued.screenshots)
            assertEquals(503, queued.lastStatus)
            val failed = deviceDb.feedbackOutbox().get("fb-failed")
            assertNotNull(failed)
            assertEquals(FeedbackOutboxEntity.FAILED, failed!!.state)
            assertEquals("invalid", failed.lastError)

            // Delete one migrated row so we can verify reopening does not re-copy from legacy.
            deviceDb.feedbackOutbox().delete("fb-failed")
        } finally {
            deviceDb.close()
        }

        // Legacy penmoss.db must still exist with its personal notes untouched (A1041).
        assertTrue(legacyFile.isFile)
        SQLiteDatabase.openDatabase(legacyFile.path, null, SQLiteDatabase.OPEN_READONLY).use { legacy ->
            legacy.rawQuery("SELECT title FROM notes WHERE id = 'personal-1'", null).use { cursor ->
                assertTrue(cursor.moveToFirst())
                assertEquals("Personal Note", cursor.getString(0))
            }
        }

        // Reopening device.db is idempotent: deleted row stays deleted.
        val reopened = DeviceDatabase.open(context, name = deviceName, legacyFile = legacyFile)
        try {
            assertNotNull(reopened.feedbackOutbox().get("fb-queued"))
            assertNull(reopened.feedbackOutbox().get("fb-failed"))
        } finally {
            reopened.close()
        }
    }

    @Test
    fun migratesLegacyV17OutboxAndSettings() = runTest {
        val legacyFile = createLegacyVersion(17) { db ->
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('syncedSettings', '{\"theme.mode\":\"light\"}')")
            db.execSQL(
                "INSERT INTO feedback_outbox (id, payload, title, screenshots, state, attempts, nextAttemptAt, lastStatus, lastError, createdAt) " +
                    "VALUES ('fb-v17', '{}', 'V17 report', '', 'queued', 0, 0, NULL, NULL, 42)",
            )
        }
        val deviceDb = DeviceDatabase.open(context, name = deviceName, legacyFile = legacyFile)
        try {
            assertEquals("light", DeviceSettingsStore(deviceDb).settingsNow().settings.mode)
            assertEquals("V17 report", deviceDb.feedbackOutbox().get("fb-v17")?.title)
        } finally {
            deviceDb.close()
        }
    }

    @Test
    fun migratesPreOutboxLegacyV15WithoutCrashing() = runTest {
        val legacyFile = createLegacyVersion(15) { db ->
            db.execSQL("INSERT INTO settings (`key`, value) VALUES ('syncedSettings', '{\"theme.id\":\"penmoss\"}')")
        }
        val deviceDb = DeviceDatabase.open(context, name = deviceName, legacyFile = legacyFile)
        try {
            assertTrue(DeviceSettingsStore(deviceDb).settingsNow().known)
            assertEquals(0, deviceDb.feedbackOutbox().count())
            assertEquals("1", deviceDb.settings().get(DeviceDatabase.MIGRATED_KEY))
        } finally {
            deviceDb.close()
        }
    }

    @Test
    fun freshInstallWithoutLegacyFileOpensCleanlyAndSetsMigratedFlag() = runTest {
        val missing = context.getDatabasePath("does-not-exist-penmoss.db")
        assertFalse(missing.exists())
        val deviceDb = DeviceDatabase.open(context, name = deviceName, legacyFile = missing)
        try {
            assertFalse(DeviceSettingsStore(deviceDb).settingsNow().known)
            assertEquals(0, deviceDb.feedbackOutbox().count())
            assertEquals("1", deviceDb.settings().get(DeviceDatabase.MIGRATED_KEY))
        } finally {
            deviceDb.close()
        }
    }
}
