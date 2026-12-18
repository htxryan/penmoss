package app.penmoss.ui.graph

import androidx.compose.runtime.Immutable
import app.penmoss.engine.api.GraphExtrasReply
import app.penmoss.engine.bridge.GraphAttachment
import app.penmoss.engine.bridge.GraphColour
import app.penmoss.engine.bridge.GraphProtocol
import app.penmoss.engine.bridge.GraphViewFilters
import app.penmoss.engine.bridge.ToGraph
import app.penmoss.engine.search.SearchNavCore
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import kotlin.math.roundToLong

/** A colour group as kept (PEN-379): a search, and one of the eight colours (0–7). */
@Immutable
data class GraphColourGroup(val query: String, val colour: Int)

/**
 * The graph's filters and colour groups of a notebook (PEN-379), the web's `GraphSettings` fields
 * Android's graph has: the Filter field (a search, with operators), Unresolved Links,
 * Attachments, and the colour groups in order (the first that finds a note colours it). The
 * notebook keeps them (`graph.view`, Ryan's "sync per notebook"), so every Mac and phone shows
 * its graph alike.
 */
@Immutable
data class GraphFilters(
    val query: String = "",
    val unresolved: Boolean = false,
    val attachments: Boolean = false,
    val colourGroups: List<GraphColourGroup> = emptyList(),
    /** The Display and Forces sliders by key (core's `GRAPH_SLIDERS`), each a multiple of Penmoss's own. */
    val tuning: Map<String, Double> = DEFAULT_TUNING,
) {
    /** The searches the engine page runs: the Filter's, then each colour group's. */
    val queries: List<String> get() = listOf(query) + colourGroups.map { it.query }

    fun toJson(): String = buildJsonObject {
        put("query", query)
        put("unresolved", unresolved)
        put("attachments", attachments)
        putJsonArray("colourGroups") {
            for (group in colourGroups) {
                addJsonObject {
                    put("query", group.query)
                    put("colour", group.colour)
                }
            }
        }
        putJsonObject("tuning") { for ((key, value) in tuning) put(key, value) }
    }.toString()

    /** [key]'s slider moved to [value], held within its range and to its step, as the web's range input. */
    fun tuned(key: String, value: Double): GraphFilters {
        val slider = SearchNavCore.GRAPH_SLIDERS.firstOrNull { it.key == key } ?: return this
        val stepped = slider.min + ((value - slider.min) / slider.step).roundToLong() * slider.step
        val kept = ((stepped * 1e6).roundToLong() / 1e6).coerceIn(slider.min, slider.max)
        return copy(tuning = tuning + (key to kept))
    }

    /**
     * The notebook's `graph.view` with these filters written into [kept] (the view as stored, null
     * for none): the web's fields this phone has no control for (a folder, a tag, orphans, tags as
     * nodes) stay as they were. Null when what is left is the default, which keeps nothing; one
     * too long to keep leaves [kept] as it is.
     */
    fun toSetting(kept: String?): JsonElement? {
        val base = kept?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() }
        val mine = Json.parseToJsonElement(toJson()) as JsonObject
        val merged = JsonObject((base ?: JsonObject(emptyMap())) + mine)
        // The rest at the web's defaults (a folder never is): nothing to keep.
        val restDefault = (merged - mine.keys).all { (key, value) -> WEB_DEFAULTS[key] == value }
        if (this == GraphFilters() && restDefault) return null
        val text = merged.toString()
        return when {
            text.length <= SearchNavCore.GRAPH_VIEW_MAX_CHARS -> JsonPrimitive(text)
            kept != null -> JsonPrimitive(kept)
            else -> null
        }
    }

    /** A new colour group at the end, in the first colour no group has (the web's `nextColour`). */
    fun withNewGroup(): GraphFilters {
        if (colourGroups.size >= GraphProtocol.MAX_COLOUR_GROUPS) return this
        val colour = (0 until GraphProtocol.COLOURS).firstOrNull { c -> colourGroups.none { it.colour == c } }
            ?: (colourGroups.size % GraphProtocol.COLOURS)
        return copy(colourGroups = colourGroups + GraphColourGroup("", colour))
    }

    fun changed(index: Int, change: (GraphColourGroup) -> GraphColourGroup): GraphFilters =
        copy(colourGroups = colourGroups.mapIndexed { i, group -> if (i == index) change(group) else group })

    fun moved(index: Int, by: Int): GraphFilters {
        val to = index + by
        if (index !in colourGroups.indices || to !in colourGroups.indices) return this
        val list = colourGroups.toMutableList()
        list.add(to, list.removeAt(index))
        return copy(colourGroups = list)
    }

    fun removed(index: Int): GraphFilters = copy(colourGroups = colourGroups.filterIndexed { i, _ -> i != index })

    companion object {
        /** The longest Filter or colour group search kept, as the web's. */
        const val MAX_QUERY = 500

        /** The web's defaults for the fields this phone keeps as they are (`DEFAULT_GRAPH_SETTINGS`). */
        private val WEB_DEFAULTS: Map<String, JsonElement> = mapOf(
            "tag" to JsonNull,
            "orphans" to JsonPrimitive(true),
            "tagNodes" to JsonPrimitive(false),
        )

        /** The notebook's graph filters from its settings (`graph.view`), or none. */
        fun of(settings: JsonObject): GraphFilters = of(kept(settings))

        /** The notebook's `graph.view` text, or null. */
        fun kept(settings: JsonObject): String? =
            (settings[SearchNavCore.GRAPH_VIEW_SETTING] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

        /** Kept filters, tolerating anything malformed as the web's `graphSettingsOf` does. */
        fun of(json: String?): GraphFilters {
            val value = json?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() } ?: return GraphFilters()
            fun text(raw: Any?) = ((raw as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull)?.take(MAX_QUERY)
            fun flag(key: String) = (value[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: false
            val groups = runCatching { value["colourGroups"]?.jsonArray }.getOrNull().orEmpty().mapNotNull { entry ->
                val group = entry as? JsonObject ?: return@mapNotNull null
                val colour = (group["colour"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull ?: return@mapNotNull null
                if (colour < 0) return@mapNotNull null
                GraphColourGroup(text(group["query"]) ?: "", colour % GraphProtocol.COLOURS)
            }.take(GraphProtocol.MAX_COLOUR_GROUPS)
            return GraphFilters(text(value["query"]) ?: "", flag("unresolved"), flag("attachments"), groups, tuningOf(value["tuning"]))
        }

        /** Every slider at 1, Penmoss's own layout and drawing. */
        val DEFAULT_TUNING: Map<String, Double> = SearchNavCore.GRAPH_SLIDERS.associate { it.key to 1.0 }

        /** Kept sliders read back: each within its range, anything unreadable at 1 (the web's `graphTuningOf`). */
        fun tuningOf(raw: JsonElement?): Map<String, Double> {
            val value = raw as? JsonObject
            return SearchNavCore.GRAPH_SLIDERS.associate { slider ->
                val kept = (value?.get(slider.key) as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.takeIf { it.isFinite() }
                slider.key to (kept?.coerceIn(slider.min, slider.max) ?: 1.0)
            }
        }

        /**
         * What the page is sent (PEN-379): the Filter's notes (null with no search), and each
         * colour group's. [matches] is the engine page's answer to [queries], one list each; a
         * search not answered yet finds nothing.
         */
        fun view(filters: GraphFilters, matches: List<List<String>>?): GraphViewFilters = GraphViewFilters(
            ids = if (filters.query.isBlank()) null else matches?.getOrNull(0).orEmpty(),
            unresolved = filters.unresolved,
            attachments = filters.attachments,
            colourGroups = filters.colourGroups.mapIndexed { index, group ->
                GraphColour(group.colour, if (group.query.isBlank()) emptyList() else matches?.getOrNull(index + 1).orEmpty())
            },
            tuning = filters.tuning,
        )

        /** The notes with their unresolved links and attachments when either is shown. */
        fun withExtras(graph: ToGraph.Graph, filters: GraphFilters, extras: GraphExtrasReply?): ToGraph.Graph {
            if (extras == null || (!filters.unresolved && !filters.attachments)) return graph
            val byId = extras.notes.associateBy { it.id }
            return graph.copy(
                notes = graph.notes.map { note ->
                    val extra = byId[note.id] ?: return@map note
                    note.copy(
                        unresolved = if (filters.unresolved) extra.unresolved else emptyList(),
                        attachments = if (filters.attachments) {
                            extra.attachments.filter { it.path.startsWith("attachments/") }.map { GraphAttachment(it.path, it.name) }
                        } else {
                            emptyList()
                        },
                    )
                },
            )
        }
    }
}

/**
 * The eight colour group colours of the theme on screen (`graph1` to `graph8`), for the sheet's
 * swatches and the legend; a theme without them falls back to Penmoss's own (`builtins.ts`).
 */
internal fun graphSwatches(tokens: Map<String, String>, dark: Boolean): List<androidx.compose.ui.graphics.Color> {
    val fallback = if (dark) DARK_SWATCHES else LIGHT_SWATCHES
    return (1..GraphProtocol.COLOURS).map { n ->
        val hex = tokens["graph$n"]?.takeIf { HEX.matches(it) } ?: fallback[n - 1]
        androidx.compose.ui.graphics.Color(0xFF000000 or hex.removePrefix("#").toLong(16))
    }
}

/** The colour of notes no colour group finds (`graphUngrouped`), as the web's legend shows it. */
internal fun graphUngrouped(tokens: Map<String, String>, dark: Boolean): androidx.compose.ui.graphics.Color {
    val hex = tokens["graphUngrouped"]?.takeIf { HEX.matches(it) } ?: if (dark) "#9aa69e" else "#7d857f"
    return androidx.compose.ui.graphics.Color(0xFF000000 or hex.removePrefix("#").toLong(16))
}

private val HEX = Regex("^#[0-9a-fA-F]{6}$")
private val LIGHT_SWATCHES = listOf("#3f7d4e", "#2f6fb0", "#b0582f", "#7a4fb0", "#9a7410", "#1f8a8a", "#b03f6f", "#5f6b2a")
private val DARK_SWATCHES = listOf("#7fbf8e", "#79aef0", "#f09a6e", "#b99af0", "#e2c25a", "#5fd0cf", "#f08ab4", "#b8c46a")
