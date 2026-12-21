package app.penmoss.data

import androidx.room.withTransaction
import app.penmoss.engine.api.CaptureRequest
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.attempt
import app.penmoss.engine.settings.Settings
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The device-level settings mirror read by screens and updated by [app.penmoss.git.JournalDeviceSettings].
 * Implemented by [DeviceSettingsStore] on [DeviceDatabase] and by [SettingsStore] on [PenmossDatabase].
 */
interface DeviceSettingsMirror {
    fun observeSettings(): Flow<SettingsStore.SettingsState>

    suspend fun settingsNow(): SettingsStore.SettingsState

    fun observeLocalSettings(): Flow<JsonObject>

    suspend fun localSettingsNow(): JsonObject

    suspend fun keepLocally(changes: Map<String, JsonElement?>)

    fun observeSyncedSettings(): Flow<JsonObject?>

    suspend fun syncedSettingsNow(): JsonObject?

    suspend fun useDeviceSettings(map: JsonObject)

    suspend fun showSettingChanges(changes: Map<String, JsonElement?>)

    suspend fun dismissSettingsRefusal()

    suspend fun captureDestination(): String
}

/**
 * Device-scoped settings mirror backed by [DeviceDatabase] (`device.db`, PEN-414, A1996): stores
 * `syncedSettings`, `localSettings`, `settingsRefused`, and `captureDestination` without opening
 * the 18-table [PenmossDatabase].
 */
class DeviceSettingsStore(private val db: DeviceDatabase) : DeviceSettingsMirror {
    private val settings = db.settings()

    override fun observeSettings(): Flow<SettingsStore.SettingsState> =
        combine(settings.observe(SYNCED_SETTINGS), settings.observe(SETTINGS_REFUSED)) { synced, refused ->
            settingsStateOf(synced, refused)
        }

    override suspend fun settingsNow(): SettingsStore.SettingsState =
        db.withTransaction { settingsStateOf(settings.get(SYNCED_SETTINGS), settings.get(SETTINGS_REFUSED)) }

    override fun observeLocalSettings(): Flow<JsonObject> =
        settings.observe(LOCAL_SETTINGS).map(::parseJsonObject)

    override suspend fun localSettingsNow(): JsonObject =
        parseJsonObject(settings.get(LOCAL_SETTINGS))

    override suspend fun keepLocally(changes: Map<String, JsonElement?>) = db.withTransaction {
        val now = parseJsonObject(settings.get(LOCAL_SETTINGS)).toMutableMap()
        for ((key, value) in changes) now[key] = value ?: JsonNull
        settings.put(SettingEntity(LOCAL_SETTINGS, JsonObject(now).toString()))
    }

    override fun observeSyncedSettings(): Flow<JsonObject?> =
        settings.observe(SYNCED_SETTINGS).map { it?.let(::parseJsonObject) }

    override suspend fun syncedSettingsNow(): JsonObject? =
        settings.get(SYNCED_SETTINGS)?.let(::parseJsonObject)

    override suspend fun useDeviceSettings(map: JsonObject) =
        settings.put(SettingEntity(SYNCED_SETTINGS, map.toString()))

    override suspend fun showSettingChanges(changes: Map<String, JsonElement?>) = db.withTransaction {
        val now = parseJsonObject(settings.get(SYNCED_SETTINGS)).toMutableMap()
        for ((key, value) in changes) {
            if (value == null || value is JsonNull) now.remove(key) else now[key] = value
        }
        settings.put(SettingEntity(SYNCED_SETTINGS, JsonObject(now).toString()))
    }

    override suspend fun dismissSettingsRefusal() = db.withTransaction {
        settings.delete(SETTINGS_REFUSED)
    }

    override suspend fun captureDestination(): String =
        settings.get(CAPTURE_DESTINATION)?.takeIf { it == CaptureRequest.INBOX }
            ?: Settings(parseJsonObject(settings.get(SYNCED_SETTINGS))).captureDestination

    private fun settingsStateOf(synced: String?, refused: String?): SettingsStore.SettingsState =
        SettingsStore.SettingsState(
            settings = Settings(parseJsonObject(synced)),
            known = synced != null,
            unsent = emptySet(),
            refused = parseRefusal(refused),
        )

    private fun parseRefusal(json: String?): SettingsStore.SettingsRefusal? {
        val stored = parseJsonObject(json).takeIf { it.isNotEmpty() } ?: return null
        val keys = (stored["keys"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content }.orEmpty()
        val message = (stored["message"] as? JsonPrimitive)?.content.orEmpty()
        return SettingsStore.SettingsRefusal(keys, message)
    }

    private fun parseJsonObject(json: String?): JsonObject =
        json?.let { attempt { PenmossJson.parseToJsonElement(it) as? JsonObject }.getOrNull() }
            ?: JsonObject(emptyMap())

    private companion object {
        const val CAPTURE_DESTINATION = "captureDestination"
        const val SYNCED_SETTINGS = "syncedSettings"
        const val SETTINGS_REFUSED = "settingsRefused"
        const val LOCAL_SETTINGS = "localSettings"
    }
}
