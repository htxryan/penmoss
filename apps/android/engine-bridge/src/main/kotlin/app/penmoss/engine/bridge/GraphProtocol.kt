package app.penmoss.engine.bridge

import app.penmoss.engine.api.string
import app.penmoss.engine.api.stringOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/**
 * The app's side of the graph page's bridge (T40 P7, LK7, LK8; A478); the page's side is
 * `apps/android/editor/src/graph-protocol.ts`, and `apps/android/contract/graph-v1.json` holds
 * an example of every message for both test suites. The page is a second page in the APK,
 * `graph.html`, on the editor's `penmossNative` listener, origin and CSP (A293). It gets titles,
 * top-level folders and links from Room, never note content. Version 1 grows by adding messages.
 */
const val GRAPH_VERSION = 1

/** A note as the graph draws it: its title, its top-level folder (null: the top level), its links. */
data class GraphNote(
    val id: String,
    val title: String,
    val group: String?,
    val links: List<String>,
    /** Its links to notes that do not exist, by the name written (PEN-379). */
    val unresolved: List<String> = emptyList(),
    /** The notebook's pictures and files it shows (PEN-379). */
    val attachments: List<GraphAttachment> = emptyList(),
)

/** A picture or file a note shows: `attachments/<hash>.<ext>`, and its name. */
data class GraphAttachment(val path: String, val name: String)

/** A colour group (PEN-379): the notes its search found, in one of the eight colours (0–7). */
data class GraphColour(val colour: Int, val ids: List<String>)

/** What the graph's filters show (PEN-379): the app runs the searches and sends their notes. */
data class GraphViewFilters(
    /** The notes the Filter's search found; null with no search. */
    val ids: List<String>?,
    val unresolved: Boolean,
    val attachments: Boolean,
    val colourGroups: List<GraphColour>,
    /** The Display and Forces sliders by key (core's `GRAPH_SLIDERS`); none: Penmoss's own. */
    val tuning: Map<String, Double> = emptyMap(),
)

/** A top-level folder in the lists' order; a null id is the top level itself. */
data class GraphGroup(val id: String?, val name: String)

/** What the graph shows: every note, or the notes within [depth] links of one (LK8). */
sealed interface GraphScope {
    data object Global : GraphScope

    data class Local(val noteId: String, val depth: Int) : GraphScope
}

sealed interface ToGraph {
    /** The phone's notes and links, sent again whenever Room's change. */
    data class Graph(val notes: List<GraphNote>, val groups: List<GraphGroup>) : ToGraph

    data class Scope(val scope: GraphScope) : ToGraph

    /** A note picked in the search field: the page brings it to the middle with its chip. */
    data class Focus(val noteId: String) : ToGraph

    /** The Filter, Unresolved Links, Attachments and colour groups (PEN-379). */
    data class View(val view: GraphViewFilters) : ToGraph

    /** The theme to draw with (A305), as the editor page gets it. */
    data class Theme(val theme: JsonObject, val variant: String) : ToGraph
}

sealed interface FromGraph {
    data object Ready : FromGraph

    /** What the page shows now: the top bar's count. */
    data class Shown(val notes: Int, val links: Int) : FromGraph

    /** The chip was tapped: open this note. */
    data class Open(val noteId: String) : FromGraph
}

object GraphProtocol {
    private val NOTE_ID = Regex("^[A-Za-z0-9_-]{1,80}$")

    /** The depths a local graph offers on the phone: 1 to 3 links (LK8), the page's own. */
    val DEPTHS = EditorPageCore.GRAPH_DEPTHS

    /** More than any vault Penmoss is built for (D20 tests 2,000 notes). */
    const val MAX_NOTES = 20_000

    /** The links one note may bring (the editor page reports at most 1,000, A473). */
    const val MAX_NOTE_LINKS = 1000

    /** Longer than any title or folder name the server keeps (300). */
    const val MAX_TEXT = 1000

    /** The most unresolved links or attachments one note brings. */
    const val MAX_NOTE_EXTRAS = 1000

    /** The graph's colours (`--pm-graph-1` to `--pm-graph-8`) and the most colour groups, as the web's. */
    const val COLOURS = 8
    const val MAX_COLOUR_GROUPS = 16

    fun encode(message: ToGraph): String = buildJsonObject {
        put("v", GRAPH_VERSION)
        when (message) {
            is ToGraph.Graph -> {
                put("type", "graph")
                putJsonArray("notes") {
                    for (note in message.notes) {
                        addJsonObject {
                            put("id", note.id)
                            put("title", note.title.take(MAX_TEXT))
                            put("group", note.group?.let(::JsonPrimitive) ?: JsonNull)
                            putJsonArray("links") { note.links.take(MAX_NOTE_LINKS).forEach { add(it) } }
                            if (note.unresolved.isNotEmpty()) {
                                putJsonArray("unresolved") {
                                    note.unresolved.take(MAX_NOTE_EXTRAS).forEach { add(it.take(MAX_TEXT)) }
                                }
                            }
                            if (note.attachments.isNotEmpty()) {
                                putJsonArray("attachments") {
                                    for (file in note.attachments.take(MAX_NOTE_EXTRAS)) {
                                        addJsonObject {
                                            put("path", file.path)
                                            put("name", file.name.take(MAX_TEXT))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                putJsonArray("groups") {
                    for (group in message.groups) {
                        addJsonObject {
                            put("id", group.id?.let(::JsonPrimitive) ?: JsonNull)
                            put("name", group.name.take(MAX_TEXT))
                        }
                    }
                }
            }
            is ToGraph.Scope -> {
                put("type", "scope")
                putJsonObject("scope") {
                    when (val scope = message.scope) {
                        GraphScope.Global -> put("kind", "global")
                        is GraphScope.Local -> {
                            put("kind", "local")
                            put("noteId", scope.noteId)
                            put("depth", scope.depth)
                        }
                    }
                }
            }
            is ToGraph.Focus -> {
                put("type", "focus")
                put("noteId", message.noteId)
            }
            is ToGraph.View -> {
                put("type", "view")
                putJsonObject("view") {
                    val view = message.view
                    if (view.ids == null) put("ids", JsonNull) else putJsonArray("ids") { view.ids.forEach { add(it) } }
                    put("unresolved", view.unresolved)
                    put("attachments", view.attachments)
                    putJsonArray("colourGroups") {
                        for (group in view.colourGroups.take(MAX_COLOUR_GROUPS)) {
                            addJsonObject {
                                put("colour", group.colour)
                                putJsonArray("ids") { group.ids.forEach { add(it) } }
                            }
                        }
                    }
                    if (view.tuning.isNotEmpty()) putJsonObject("tuning") { view.tuning.forEach { (key, value) -> put(key, value) } }
                }
            }
            is ToGraph.Theme -> {
                put("type", "theme")
                put("theme", message.theme)
                put("variant", message.variant)
            }
        }
    }.toString()

    fun encode(message: FromGraph): String = buildJsonObject {
        put("v", GRAPH_VERSION)
        when (message) {
            FromGraph.Ready -> put("type", "ready")
            is FromGraph.Shown -> {
                put("type", "shown")
                put("notes", message.notes)
                put("links", message.links)
            }
            is FromGraph.Open -> {
                put("type", "open")
                put("noteId", message.noteId)
            }
        }
    }.toString()

    /** Reads a message from the page; null for anything malformed or of another version. */
    fun decodeFromGraph(raw: String): FromGraph? {
        val value = parse(raw) ?: return null
        return when (value.string("type")) {
            "ready" -> FromGraph.Ready
            "shown" -> FromGraph.Shown(value.count("notes") ?: return null, value.count("links") ?: return null)
            "open" -> FromGraph.Open(value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null)
            else -> null
        }
    }

    /** Reads a message to the page (the page's own parser is in TypeScript; this is for tests). */
    fun decodeToGraph(raw: String): ToGraph? {
        val value = parse(raw) ?: return null
        return when (value.string("type")) {
            "graph" -> {
                val notes = (value["notes"] as? JsonArray)?.takeIf { it.size <= MAX_NOTES }?.map { entry ->
                    val item = entry as? JsonObject ?: return null
                    val links = (item["links"] as? JsonArray)?.takeIf { it.size <= MAX_NOTE_LINKS }?.map {
                        (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content?.takeIf(NOTE_ID::matches) ?: return null
                    } ?: return null
                    GraphNote(
                        item.string("id")?.takeIf(NOTE_ID::matches) ?: return null,
                        item.string("title")?.takeIf { it.length <= MAX_TEXT } ?: return null,
                        (item.nullableId("group") ?: return null).value,
                        links,
                        item["unresolved"]?.let { raw ->
                            (raw as? JsonArray)?.takeIf { it.size <= MAX_NOTE_EXTRAS }?.map {
                                (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content?.takeIf { t -> t.length <= MAX_TEXT } ?: return null
                            } ?: return null
                        }.orEmpty(),
                        item["attachments"]?.let { raw ->
                            (raw as? JsonArray)?.takeIf { it.size <= MAX_NOTE_EXTRAS }?.map { file ->
                                val entry = file as? JsonObject ?: return null
                                GraphAttachment(
                                    entry.string("path")?.takeIf { it.startsWith("attachments/") && it.length <= MAX_TEXT } ?: return null,
                                    entry.string("name")?.takeIf { it.length <= MAX_TEXT } ?: return null,
                                )
                            } ?: return null
                        }.orEmpty(),
                    )
                } ?: return null
                val groups = (value["groups"] as? JsonArray)?.map { entry ->
                    val item = entry as? JsonObject ?: return null
                    GraphGroup(
                        (item.nullableId("id") ?: return null).value,
                        item.string("name")?.takeIf { it.length <= MAX_TEXT } ?: return null,
                    )
                } ?: return null
                ToGraph.Graph(notes, groups)
            }
            "scope" -> {
                val scope = value["scope"] as? JsonObject ?: return null
                when (scope.string("kind")) {
                    "global" -> ToGraph.Scope(GraphScope.Global)
                    "local" -> ToGraph.Scope(
                        GraphScope.Local(
                            scope.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                            scope.count("depth")?.takeIf { it in DEPTHS } ?: return null,
                        ),
                    )
                    else -> null
                }
            }
            "focus" -> ToGraph.Focus(value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null)
            "view" -> ToGraph.View(viewOf(value["view"] as? JsonObject ?: return null) ?: return null)
            "theme" -> {
                val theme = value["theme"] as? JsonObject ?: return null
                val variant = value.string("variant")?.takeIf { it == "light" || it == "dark" } ?: return null
                ToGraph.Theme(theme, variant)
            }
            else -> null
        }
    }

    private fun ids(raw: JsonElement?): List<String>? = (raw as? JsonArray)?.takeIf { it.size <= MAX_NOTES }?.map {
        (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content?.takeIf(NOTE_ID::matches) ?: return null
    }

    private fun viewOf(value: JsonObject): GraphViewFilters? {
        val ids = when (val raw = value["ids"]) {
            is JsonNull -> null
            else -> ids(raw) ?: return null
        }
        val flag = { key: String -> (value[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull }
        val groups = (value["colourGroups"] as? JsonArray)?.takeIf { it.size <= MAX_COLOUR_GROUPS }?.map { entry ->
            val group = entry as? JsonObject ?: return null
            GraphColour(
                group.count("colour")?.takeIf { it < COLOURS } ?: return null,
                ids(group["ids"]) ?: return null,
            )
        } ?: return null
        val tuning = when (val raw = value["tuning"]) {
            null -> emptyMap()
            is JsonObject -> raw.mapValues { (_, number) -> (number as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: return null }
            else -> return null
        }
        return GraphViewFilters(ids, flag("unresolved") ?: return null, flag("attachments") ?: return null, groups, tuning)
    }

    private fun parse(raw: String): JsonObject? {
        val value = runCatching { Json.parseToJsonElement(raw) }.getOrNull() as? JsonObject ?: return null
        val version = (value["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        return value.takeIf { version == GRAPH_VERSION }
    }

    private class Field<T>(val value: T)

    /** An id that may be null (the top level); a missing key or a bad id is malformed. */
    private fun JsonObject.nullableId(key: String): Field<String?>? = when (val raw = this[key]) {
        null -> null
        is JsonNull -> Field(null)
        else -> raw.stringOrNull?.takeIf(NOTE_ID::matches)?.let { Field(it) }
    }

    private fun JsonObject.count(key: String): Int? =
        (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull?.takeIf { it >= 0 }
}
