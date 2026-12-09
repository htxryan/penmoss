package app.penmoss.engine.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * A base's screen on Android (PEN-271): what the engine page's `baseScreen` answers, worked out by
 * the same code as the Mac's page (`packages/git-notebook/src/local/bases.ts`), and the changes
 * the phone's sheets send back (`@penmoss/model/base-edit`'s BaseChange). Kotlin draws and never
 * evaluates a filter or a formula.
 */

/** A sort or a grouping: a property and its direction, ASC or DESC. */
@Serializable
data class BaseSortSpec(val property: String, val direction: String = "ASC")

/** One view of a base, as its `.base` file keeps it. */
@Serializable
data class BaseViewSpec(
    val id: String,
    val type: String,
    val name: String,
    val filters: JsonElement? = null,
    val order: List<String> = emptyList(),
    val sort: List<BaseSortSpec> = emptyList(),
    val groupBy: BaseSortSpec? = null,
    val groupOrder: JsonArray? = null,
    val summaries: Map<String, String> = emptyMap(),
    val limit: Int? = null,
    /** Every other key: widths, row height, card size, picture … */
    val settings: JsonObject = JsonObject(emptyMap()),
) {
    /** A setting's text, or null. */
    fun setting(key: String): String? = settings[key].stringOrNull

    /** A setting's number, or null. */
    fun number(key: String): Double? = (settings[key] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toDoubleOrNull()

    /** A setting that is `false` (Penmoss's own switches, on unless turned off). */
    fun isOff(key: String): Boolean = (settings[key] as? JsonPrimitive)?.content == "false"
}

/** A base's definition: its filter, formulas, property names, summaries and views. */
@Serializable
data class BaseDefinitionSpec(
    val filters: JsonElement? = null,
    val formulas: Map<String, String> = emptyMap(),
    val properties: Map<String, JsonObject> = emptyMap(),
    val summaries: Map<String, String> = emptyMap(),
    val views: List<BaseViewSpec> = emptyList(),
    /** A folder id, `/` for the top level, or null for Automatic. */
    val newNotesIn: String? = null,
)

/**
 * A property the base's views can show: its id as `order` writes it, its name, where it comes
 * from (`note`, `file`, `formula`), its type, the kind of condition it takes, what Properties
 * says beside it, and its sort's two directions.
 */
@Serializable
data class BaseScreenProperty(
    val id: String,
    val label: String,
    val source: String,
    val type: String? = null,
    val kind: String = "text",
    val sourceName: String = "Text",
    val directions: List<String> = listOf("A to Z", "Z to A"),
)

/**
 * One node of the filter builder's tree, as core's `FilterItem`: a `group` (`mode` all, any or
 * none, with `items`), a `condition` (`property`, `op`, `value`) or a `formula` (`text`).
 */
@Serializable
data class FilterNode(
    val kind: String,
    val mode: String? = null,
    val items: List<FilterNode>? = null,
    val property: String? = null,
    val op: String? = null,
    val value: JsonElement? = null,
    val text: String? = null,
) {
    val isGroup: Boolean get() = kind == "group"

    /** How many conditions and formula rows the tree holds, in every group. */
    fun count(): Int = if (isGroup) items.orEmpty().sumOf { it.count() } else 1

    companion object {
        fun group(mode: String = "all", items: List<FilterNode> = emptyList()) = FilterNode("group", mode = mode, items = items)
        fun condition(property: String, op: String, value: JsonElement) = FilterNode("condition", property = property, op = op, value = value)
    }
}

@Serializable
data class BaseFilters(
    val all: FilterNode = FilterNode.group(),
    val view: FilterNode = FilterNode.group(),
    val allText: String = "true",
    val viewText: String = "true",
)

/** A Board's lane: the value its cards share (null: none), its name, its cards on this page. */
@Serializable
data class BaseLane(val key: JsonElement = JsonNull, val label: String = "", val count: Int = 0, val rows: List<String> = emptyList())

/** A card's picture: an attachment or web address (`image`), or a colour. */
@Serializable
data class BasePicture(val kind: String, val src: String? = null, val colour: String? = null)

/** A condition's operator: its id, its name (Is, Has Any Of …) and whether it takes a value. */
@Serializable
data class BaseOperator(val op: String, val label: String, val takesValue: Boolean = true)

@Serializable
data class BaseFolder(val id: String, val path: String)

/** Where New Note puts a note now: a folder (null: the top level), its name, and whether by Automatic. */
@Serializable
data class BaseNewNotePlace(val folderId: String? = null, val name: String = "the top level", val automatic: Boolean = true)

/** `baseScreen`'s answer: everything the base's screen draws for one view. */
@Serializable
data class BaseScreenReply(
    val base: BaseQueryBase,
    val view: BaseQueryView,
    val definition: BaseDefinitionSpec = BaseDefinitionSpec(),
    val columns: List<BaseQueryColumn> = emptyList(),
    val rows: List<BaseQueryRow> = emptyList(),
    val groups: List<BaseQueryGroup>? = null,
    val summaries: Map<String, BaseQuerySummary> = emptyMap(),
    val total: Int = 0,
    val shown: Int = 0,
    val offset: Int = 0,
    val next: Int? = null,
    val problems: List<BaseQueryProblem> = emptyList(),
    val properties: List<BaseScreenProperty> = emptyList(),
    val filters: BaseFilters = BaseFilters(),
    val titles: Map<String, String> = emptyMap(),
    val lanes: List<BaseLane>? = null,
    val laneKind: String? = null,
    val pictures: Map<String, BasePicture> = emptyMap(),
    val folders: List<BaseFolder> = emptyList(),
    /** The notebook's property schema: each Select's options and colours, for the chips. */
    val schema: Map<String, PropertySchemaEntry> = emptyMap(),
    /** The built-in summaries a column can pick, then the base's own. */
    val summaryNames: List<String> = emptyList(),
    /** Each kind of condition's operators in the builder's order. */
    val operators: Map<String, List<BaseOperator>> = emptyMap(),
    /** Each column's width in pixels, as the Mac's Table draws it. */
    val widths: Map<String, Int> = emptyMap(),
    /** The view's facts for the header (PEN-278), core's words: "61 Notes", "1 Filter", "Sorted by Rank"… */
    val stats: List<String> = emptyList(),
    val newNote: BaseNewNotePlace = BaseNewNotePlace(),
) {
    /** The view shown, as the definition holds it. */
    val shownView: BaseViewSpec? get() = definition.views.firstOrNull { it.id == view.id }

    fun property(id: String): BaseScreenProperty? {
        val bare = if (id.startsWith("note.")) id.removePrefix("note.") else id
        return properties.firstOrNull { it.id == bare || it.id == id }
    }
}

@Serializable
data class BaseChanged(val view: String? = null)

@Serializable
data class BaseFormulaCheck(val ok: Boolean = false, val message: String = "")

@Serializable
data class BaseExport(val text: String = "")

@Serializable
data class BaseNoteMade(val id: String, val folderId: String? = null, val name: String = "the top level")

/** The changes the phone's sheets make, as `@penmoss/model/base-edit`'s BaseChange. */
object BaseChanges {
    fun addView(name: String, layout: String) = change("addView") { put("name", name); put("layout", layout) }
    fun duplicateView(view: String) = change("duplicateView") { put("view", view) }
    fun renameView(view: String, name: String) = change("renameView") { put("view", view); put("name", name) }
    fun deleteView(view: String) = change("deleteView") { put("view", view) }

    /** Puts [view] before the view [before], or last with null (PEN-311 item 12). */
    fun moveView(view: String, before: String?) = change("moveView") { put("view", view); put("before", before) }

    /** A view key (`order`, `sort`, `groupBy`, `groupOrder`, `summaries`, `limit`); null takes it out. */
    fun setView(view: String, key: String, value: JsonElement) = change("setView") { put("view", view); put("key", key); put("value", value) }

    /** A view setting (`rowHeight`, `cardSize`, `penmossLaneWidth` …); null takes it out. */
    fun setSetting(view: String, key: String, value: JsonElement) = change("setSetting") { put("view", view); put("key", key); put("value", value) }

    fun sortColumn(view: String, property: String) = change("sortColumn") { put("view", view); put("property", property) }

    /** The builder's tree for All Views (`all`) or this view. */
    fun setFilter(scope: String, view: String, tree: FilterNode) = change("setFilter") {
        put("scope", scope)
        put("view", view)
        put("tree", PenmossJson.encodeToJsonElement(FilterNode.serializer(), tree))
    }

    /** One expression, Edit as Formula's; blank clears the filter. */
    fun setFilterText(scope: String, view: String, expression: String) = change("setFilter") {
        put("scope", scope)
        put("view", view)
        put("expression", expression)
    }

    fun setFormula(name: String, expression: String?) = change("setFormula") { put("name", name); put("expression", expression?.let(::JsonPrimitive) ?: JsonNull) }
    fun setDisplayName(property: String, name: String?) = change("setDisplayName") { put("property", property); put("name", name?.let(::JsonPrimitive) ?: JsonNull) }

    /** A folder id, `/` for the top level, or null for Automatic. */
    fun setNewNotesIn(folderId: String?) = change("setNewNotesIn") { put("folderId", folderId?.let(::JsonPrimitive) ?: JsonNull) }
    fun renameBase(title: String) = change("renameBase") { put("title", title) }

    fun sorts(sorts: List<BaseSortSpec>): JsonElement = buildJsonArray {
        sorts.forEach { add(buildJsonObject { put("property", it.property); put("direction", it.direction) }) }
    }

    fun strings(values: List<String>): JsonElement = JsonArray(values.map(::JsonPrimitive))

    private fun change(op: String, body: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit): JsonObject =
        buildJsonObject { put("op", op); body() }
}
