package app.penmoss.git

import app.penmoss.engine.attempt

/**
 * A notebook's own AI Descriptions (PEN-161), read and set through its engine for its page in
 * Settings. Each answers null when the notebook could not be opened or refused.
 */
internal class NotebookAi(private val hub: GitNotebookHub) {
    suspend fun setting(localId: String): String? = attempt { hub.graph(localId).api.aiSetting(null) }.getOrNull()

    suspend fun change(localId: String, value: String): String? =
        attempt { hub.graph(localId).api.setAiSetting(null, value) }.getOrNull()

    /** Describe Notes Now: how many notes go, or with [countOnly] how many would, with none sent. */
    suspend fun describeAll(localId: String, countOnly: Boolean): Int? =
        attempt { hub.graph(localId).api.describeAll(null, countOnly) }.getOrNull()
}
