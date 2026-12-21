package app.penmoss.data

import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import androidx.sqlite.db.SupportSQLiteDatabase
import app.penmoss.feedback.FeedbackOutboxEntity
import app.penmoss.log.PenmossLog
import java.io.File

/**
 * One-time read-only migration of device settings and queued feedback from legacy `penmoss.db`
 * into [DeviceDatabase] (`device.db`, PEN-414, A1996). Never modifies or deletes `penmoss.db`
 * (A1041: nothing deletes a person's personal notes unasked), and guards itself with
 * [DeviceDatabase.MIGRATED_KEY] so subsequent opens take a single indexed lookup.
 */
internal object DeviceDatabaseMigration {
    private val DEVICE_SETTING_KEYS = listOf(
        "syncedSettings",
        "localSettings",
        "settingsRefused",
        "captureDestination",
    )

    fun migrateIfNeeded(db: SupportSQLiteDatabase, legacyFile: File?) {
        if (alreadyMigrated(db)) return
        db.beginTransaction()
        try {
            if (!alreadyMigrated(db)) {
                if (legacyFile != null && legacyFile.isFile) {
                    copyFromLegacy(db, legacyFile)
                }
                db.execSQL(
                    "INSERT OR REPLACE INTO settings (`key`, value) VALUES (?, '1')",
                    arrayOf<Any>(DeviceDatabase.MIGRATED_KEY),
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun alreadyMigrated(db: SupportSQLiteDatabase): Boolean = db.query(
        "SELECT value FROM settings WHERE `key` = ?",
        arrayOf<Any>(DeviceDatabase.MIGRATED_KEY),
    ).use { cursor -> cursor.moveToFirst() && cursor.getString(0) == "1" }

    private fun copyFromLegacy(target: SupportSQLiteDatabase, legacyFile: File) {
        val legacy = try {
            SQLiteDatabase.openDatabase(legacyFile.path, null, SQLiteDatabase.OPEN_READONLY)
        } catch (error: SQLiteException) {
            PenmossLog.warn("device-db", "skipped unreadable legacy penmoss.db", error)
            return
        }
        try {
            if (hasTable(legacy, "settings")) copySettings(legacy, target)
            if (hasTable(legacy, "feedback_outbox")) copyOutbox(legacy, target)
        } catch (error: SQLiteException) {
            PenmossLog.warn("device-db", "could not read legacy penmoss.db rows", error)
        } finally {
            legacy.close()
        }
    }

    private fun hasTable(legacy: SQLiteDatabase, name: String): Boolean = legacy.rawQuery(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        arrayOf(name),
    ).use { it.moveToFirst() }

    private fun copySettings(legacy: SQLiteDatabase, target: SupportSQLiteDatabase) {
        val placeholders = DEVICE_SETTING_KEYS.joinToString(",") { "?" }
        legacy.rawQuery(
            "SELECT `key`, value FROM settings WHERE `key` IN ($placeholders)",
            DEVICE_SETTING_KEYS.toTypedArray(),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val key = cursor.getString(0) ?: continue
                val value = cursor.getString(1) ?: continue
                target.execSQL(
                    "INSERT OR IGNORE INTO settings (`key`, value) VALUES (?, ?)",
                    arrayOf<Any>(key, value),
                )
            }
        }
    }

    private fun copyOutbox(legacy: SQLiteDatabase, target: SupportSQLiteDatabase) {
        val columns = tableColumns(legacy, "feedback_outbox")
        if ("id" !in columns || "payload" !in columns || "title" !in columns) return
        legacy.rawQuery("SELECT * FROM feedback_outbox", null).use { cursor ->
            while (cursor.moveToNext()) {
                insertOutboxRow(cursor, target)
            }
        }
    }

    private fun tableColumns(legacy: SQLiteDatabase, table: String): Set<String> = buildSet {
        legacy.rawQuery("PRAGMA table_info(`$table`)", null).use { cursor ->
            val nameCol = cursor.getColumnIndex("name")
            while (nameCol >= 0 && cursor.moveToNext()) {
                cursor.getString(nameCol)?.let(::add)
            }
        }
    }

    private fun insertOutboxRow(cursor: Cursor, target: SupportSQLiteDatabase) {
        val id = cursor.stringOrNull("id") ?: return
        val payload = cursor.stringOrNull("payload") ?: return
        val title = cursor.stringOrNull("title") ?: ""
        val screenshots = cursor.stringOrNull("screenshots") ?: ""
        val state = cursor.stringOrNull("state") ?: FeedbackOutboxEntity.QUEUED
        val attempts = cursor.intOrDefault("attempts", 0)
        val nextAttemptAt = cursor.longOrDefault("nextAttemptAt", 0L)
        val lastStatus = cursor.intOrNull("lastStatus")
        val lastError = cursor.stringOrNull("lastError")
        val createdAt = cursor.longOrDefault("createdAt", 0L)
        target.execSQL(
            "INSERT OR IGNORE INTO feedback_outbox " +
                "(id, payload, title, screenshots, state, attempts, nextAttemptAt, lastStatus, lastError, createdAt) " +
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            arrayOf<Any?>(id, payload, title, screenshots, state, attempts, nextAttemptAt, lastStatus, lastError, createdAt),
        )
    }

    private fun Cursor.stringOrNull(column: String): String? {
        val idx = getColumnIndex(column)
        return if (idx >= 0 && !isNull(idx)) getString(idx) else null
    }

    private fun Cursor.intOrNull(column: String): Int? {
        val idx = getColumnIndex(column)
        return if (idx >= 0 && !isNull(idx)) getInt(idx) else null
    }

    private fun Cursor.intOrDefault(column: String, fallback: Int): Int = intOrNull(column) ?: fallback

    private fun Cursor.longOrDefault(column: String, fallback: Long): Long {
        val idx = getColumnIndex(column)
        return if (idx >= 0 && !isNull(idx)) getLong(idx) else fallback
    }
}
