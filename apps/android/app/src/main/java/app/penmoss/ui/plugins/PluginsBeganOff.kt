package app.penmoss.ui.plugins

import app.penmoss.engine.api.PenmossJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Every plugin is off until turned on (Ryan's answer, 18 Dec 2026), shipped ones too. Pages,
 * Excalidraw and the app's own features (PEN-389) were on before, so on the first start after that
 * change the phone turns them on in the notebooks it already has, as the Mac does (`@penmoss/plugins`' `keepOnceOn`):
 * no one's pages or drawings disappear. One turned off stays off.
 */
object PluginsBeganOff {
    /**
     * Core's `ONCE_ON_BY_DEFAULT`, with what each asks (Pages' manifest; the rest ask nothing):
     * Pages, Excalidraw, and the app's own features that became plugins (PEN-389), as they were.
     */
    private val ONCE_ON: Map<String, List<String>> = mapOf(
        "app.penmoss.pages" to listOf("comments", "contentFrames"),
        "app.penmoss.excalidraw" to emptyList(),
        "app.penmoss.mermaid" to emptyList(),
        "app.penmoss.token-count" to emptyList(),
        "app.penmoss.line-symbols" to emptyList(),
        DAD_JOKES to emptyList(),
        "app.penmoss.hover-previews" to emptyList(),
        "app.penmoss.workspaces" to emptyList(),
        "app.penmoss.homepage" to emptyList(),
        "app.penmoss.footnotes-tab" to emptyList(),
        "app.penmoss.note-keys" to emptyList(),
    )

    private const val DAD_JOKES = "app.penmoss.dad-jokes"

    /**
     * A notebook's plugin states (the JSON `PluginStates`) with those kept on; the same text when
     * nothing changes. [jokesOff]: the phone had Dad Jokes turned off (`home.dadJokes`, which the
     * plugin's switch replaced), so Dad Jokes stays off.
     */
    fun keepOnceOn(states: String, jokesOff: Boolean = false): String {
        val now = runCatching { PenmossJson.parseToJsonElement(states) as? JsonObject }.getOrNull() ?: JsonObject(emptyMap())
        val missing = ONCE_ON.filterKeys { it !in now && !(jokesOff && it == DAD_JOKES) }
        if (missing.isEmpty()) return states
        return JsonObject(
            now + missing.mapValues { (_, asks) ->
                JsonObject(
                    mapOf(
                        "on" to JsonPrimitive(true),
                        "permissions" to JsonArray(asks.map(::JsonPrimitive)),
                        "network" to JsonArray(emptyList()),
                    ),
                )
            },
        ).toString()
    }
}
