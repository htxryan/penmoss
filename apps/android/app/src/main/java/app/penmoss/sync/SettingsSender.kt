package app.penmoss.sync

import app.penmoss.data.NoteStore
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.SettingsChange
import java.io.IOException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * Sends the settings changed on this phone (T40 P1, A410, A411) at the start of each pass, so
 * the tree the pass then reads already has them. The phone never writes the WorkspaceDoc: the
 * server runs the change with the web's own rules. A setting changed elsewhere since this
 * phone's base is refused (409) and dropped, unless the server holds a value this phone sent
 * without hearing back (its own change, landed), which is rebased and sent again. A change the
 * server will never take (400, 413, 403) is dropped and Settings says so. When the notebook
 * doesn't answer, they wait.
 */
class SettingsSender(private val store: NoteStore, private val api: NotebookApi) {
    /** Sends what is due; returns how many settings the server took. */
    suspend fun sendDue(): Int {
        var taken = 0
        // Each round sends, drops or rebases at most the 20 settings the server takes at once; the
        // rest, and a rebased one (a choice made while its request was out), go in the next. The
        // bound is only a guard.
        repeat(MAX_ROUNDS) {
            val rows = store.settings.settingsToSend()
            if (rows.isEmpty()) return taken
            val change = SettingsChange(JsonObject(rows.associate { it.key to json(it.value) }), JsonObject(rows.associate { it.key to store.settings.baseToSend(it) }))
            try {
                val reply = api.putSettings(change)
                store.settings.settingsSent(rows, reply.settings)
                taken += rows.size
            } catch (error: ApiException) {
                val named = error.keys.filter { key -> rows.any { it.key == key } }
                val all = rows.map { it.key }
                when {
                    error.unauthorized -> throw error
                    // Changed elsewhere since: those go (or are rebased, when it was this phone's own
                    // change); the rest are sent again in the next round. None named: malformed.
                    error.code == "setting_changed" && named.isNotEmpty() ->
                        store.settings.settingsOvertaken(named, error.settings)
                    // Not a value the notebook takes, too large, or refused for this phone: dropped,
                    // and Settings says which and why.
                    error.code in REFUSED_CODES -> {
                        store.settings.settingsRefused(named.ifEmpty { all }, error.message ?: "Penmoss would not take it")
                        if (named.isEmpty()) return taken
                    }
                    error.code in FORBIDDEN_CODES -> {
                        store.settings.settingsRefused(all, error.message ?: "This phone may not change settings")
                        return taken
                    }
                    // Transient failure, or the page not answering: the next pass tries again.
                    else -> return taken
                }
            } catch (offline: IOException) {
                return taken
            }
        }
        return taken
    }

    private fun json(text: String?): JsonElement = text?.let { PenmossJson.parseToJsonElement(it) } ?: JsonNull

    private companion object {
        /** More than every setting the phone changes, 20 a round, refused or rebased one by one. */
        const val MAX_ROUNDS = 40
        val REFUSED_CODES = setOf(
            ApiException.INVALID_REQUEST,
            "invalid_setting",
            "setting_changed",
            ApiException.TOO_LARGE,
        )
        val FORBIDDEN_CODES = setOf("setting_not_allowed", "forbidden")
    }
}
