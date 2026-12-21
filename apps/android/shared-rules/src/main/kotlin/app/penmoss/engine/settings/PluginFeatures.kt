package app.penmoss.engine.settings

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * The app's features a built-in plugin turns on (PEN-389), as core's `plugin-features.ts`: the
 * phone draws each only while the plugin that names it is on. A note's feature follows the plugin
 * in the note's notebook; a feature of the whole app follows it in the Primary Notebook. Each
 * plugin's `features` is in its manifest (`plugins/<folder>/penmoss-plugin.json`), which
 * `PluginFeaturesTest` holds this list to.
 */
object PluginFeatures {
    const val LINE_SYMBOLS = "lineSymbols"
    const val FOOTNOTES_TAB = "footnotesTab"
    const val NOTE_KEYS = "noteKeys"
    const val DAD_JOKES = "dadJokes"
    const val HOMEPAGE = "homepage"

    /** The feature each built-in plugin turns on: the ones the phone has (not Hover Previews or Saved Workspaces). */
    val PLUGINS: Map<String, String> = mapOf(
        LINE_SYMBOLS to "app.penmoss.line-symbols",
        FOOTNOTES_TAB to "app.penmoss.footnotes-tab",
        NOTE_KEYS to "app.penmoss.note-keys",
        DAD_JOKES to "app.penmoss.dad-jokes",
        HOMEPAGE to "app.penmoss.homepage",
    )

    /** The features of the whole app, which follow the Primary Notebook. */
    val APP_WIDE: Set<String> = setOf(DAD_JOKES, HOMEPAGE)

    /**
     * Whether [feature] is on, from a notebook's plugin states on this phone (the JSON
     * `PluginStates`: each plugin's `on`). Unknown or unreadable: off, as every plugin starts.
     */
    fun on(states: String?, feature: String): Boolean {
        val plugin = PLUGINS[feature] ?: return false
        val read = states?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() } ?: return false
        val state = read[plugin] as? JsonObject ?: return false
        return (state["on"] as? JsonPrimitive)?.booleanOrNull == true
    }
}
