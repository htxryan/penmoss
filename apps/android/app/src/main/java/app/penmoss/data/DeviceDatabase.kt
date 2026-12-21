package app.penmoss.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.sqlite.db.SupportSQLiteDatabase
import app.penmoss.feedback.FeedbackOutboxDao
import app.penmoss.feedback.FeedbackOutboxEntity
import java.io.File

/**
 * The phone's own database (PEN-414, A1996): holds only the two tables [app.penmoss.DeviceGraph]
 * actually uses — the device settings mirror (`settings`) and device-level queued feedback
 * (`feedback_outbox`). Legacy personal notes in `penmoss.db` are never modified or deleted
 * (A1041); any existing device settings and feedback rows are copied once read-only on first open.
 */
@Database(
    entities = [SettingEntity::class, FeedbackOutboxEntity::class],
    version = 1,
    exportSchema = true,
)
abstract class DeviceDatabase : RoomDatabase() {
    abstract fun settings(): SettingDao

    abstract fun feedbackOutbox(): FeedbackOutboxDao

    companion object {
        const val NAME = "device.db"
        const val MIGRATED_KEY = "migratedFromPenmossDb"

        fun open(
            context: Context,
            name: String = NAME,
            legacyFile: File? = context.getDatabasePath(PenmossDatabase.NAME),
        ): DeviceDatabase = Room.databaseBuilder(context, DeviceDatabase::class.java, name)
            .addCallback(
                object : Callback() {
                    override fun onOpen(db: SupportSQLiteDatabase) {
                        DeviceDatabaseMigration.migrateIfNeeded(db, legacyFile)
                    }
                },
            )
            .build()

        fun inMemory(context: Context): DeviceDatabase =
            Room.inMemoryDatabaseBuilder(context, DeviceDatabase::class.java).build()
    }
}
