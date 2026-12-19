package app.penmoss.engine.settings

import app.penmoss.engine.search.SearchNavCore
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** What a saved search keeps besides its words (PEN-378): Search's filters and Match Case. */
data class SavedSearchFilters(
    val notebookId: String? = null,
    val folderId: String? = null,
    val tag: String? = null,
    val matchCase: Boolean = false,
) {
    val none: Boolean get() = notebookId == null && folderId == null && tag == null && !matchCase
}

/** A Quick Access bookmark (PEN-370), as core's `quick-access.ts` keeps one. */
sealed interface Bookmark {
    val id: String

    /** A note, a base or a plugin item: [id] is its note id. */
    data class Note(override val id: String) : Bookmark

    data class Folder(override val id: String, val folderId: String) : Bookmark

    data class Heading(override val id: String, val noteId: String, val heading: String) : Bookmark

    data class Search(override val id: String, val name: String, val query: String, val filters: SavedSearchFilters = SavedSearchFilters()) : Bookmark

    /** A group of bookmarks, one level deep. */
    data class Group(override val id: String, val name: String, val items: List<Bookmark>) : Bookmark
}

/**
 * Quick Access's bookmarks (PEN-370), by core's rules (`quick-access.ts`): notes, folders,
 * headings, saved searches and one level of groups in `quickAccess.bookmarks`, at most
 * [SearchNavCore.MAX_BOOKMARKS] all counted, beside `quickAccess.notes`, which still lists the
 * pinned notes for older builds. Checked against the contract's `quickAccess.bookmarks` values.
 */
object Bookmarks {
    private val BOOKMARK_ID = Regex("^[0-9A-Za-z_:-]{1,120}$")
    private val NOTE_ID = Regex("^[0-9A-Za-z_-]{1,80}$")
    private const val MAX_QUERY = 1000

    private fun text(element: JsonElement?, max: Int = SearchNavCore.MAX_BOOKMARK_NAME): String? =
        (element as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.length <= max }

    private fun itemProblem(element: JsonElement, inGroup: Boolean): String? {
        val item = element as? JsonObject ?: return "Must hold bookmarks"
        val id = text(item["id"], 200)
        if (id == null || !BOOKMARK_ID.matches(id)) return "Holds a bookmark without an id"
        return when (text(item["kind"])) {
            "note" -> if (NOTE_ID.matches(id)) null else "Holds a note without its id"
            "folder" -> if (text(item["folderId"])?.let(NOTE_ID::matches) == true) null else "Holds a folder without its id"
            "heading" -> {
                val heading = text(item["heading"])
                if (text(item["noteId"])?.let(NOTE_ID::matches) == true && !heading.isNullOrEmpty()) null else "Holds a heading without its note or text"
            }
            "search" -> {
                val query = text(item["query"], MAX_QUERY)
                if (text(item["name"]) == null || query.isNullOrEmpty()) return "Holds a search without its name or query"
                val filters = item["filters"] ?: return null
                val each = filters as? JsonObject ?: return "Holds a search with unreadable filters"
                for ((name, value) in each) {
                    val ok = if (name == "matchCase") (value as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull != null
                    else name in setOf("notebookId", "folderId", "tag") && text(value) != null
                    if (!ok) return "Holds a search with unreadable filters"
                }
                null
            }
            "group" -> {
                if (inGroup) return "Holds a group inside a group"
                if (text(item["name"]).isNullOrEmpty()) return "Holds a group without a name"
                val items = item["items"] as? JsonArray ?: return "Holds a group without items"
                items.firstNotNullOfOrNull { itemProblem(it, true) }
            }
            else -> "Holds a bookmark of no known kind"
        }
    }

    /** Why [value] cannot be stored as `quickAccess.bookmarks`, or null when it can. */
    fun problem(value: JsonElement?): String? {
        if (value == null || value is JsonNull) return null
        val list = value as? JsonArray ?: return "Must be a list of bookmarks"
        list.firstNotNullOfOrNull { itemProblem(it, false) }?.let { return it }
        val all = flat(decode(list))
        if (all.size > SearchNavCore.MAX_BOOKMARKS) return "At most ${SearchNavCore.MAX_BOOKMARKS} bookmarks"
        val seen = mutableSetOf<String>()
        for (item in all) if (!seen.add(item.id)) return "Repeats ${item.id}"
        return null
    }

    private fun decodeOne(item: JsonObject): Bookmark {
        val id = text(item["id"], 200)!!
        return when (text(item["kind"])) {
            "folder" -> Bookmark.Folder(id, text(item["folderId"])!!)
            "heading" -> Bookmark.Heading(id, text(item["noteId"])!!, text(item["heading"])!!)
            "search" -> {
                val filters = item["filters"] as? JsonObject
                Bookmark.Search(
                    id,
                    text(item["name"])!!,
                    text(item["query"], MAX_QUERY)!!,
                    SavedSearchFilters(
                        notebookId = text(filters?.get("notebookId")),
                        folderId = text(filters?.get("folderId")),
                        tag = text(filters?.get("tag")),
                        matchCase = (filters?.get("matchCase") as? JsonPrimitive)?.booleanOrNull == true,
                    ),
                )
            }
            "group" -> Bookmark.Group(id, text(item["name"])!!, (item["items"] as JsonArray).map { decodeOne(it as JsonObject) })
            else -> Bookmark.Note(id)
        }
    }

    private fun decode(list: JsonArray): List<Bookmark> = list.map { decodeOne(it as JsonObject) }

    /** The bookmarks as stored, or null while unset or unreadable. */
    fun stored(value: JsonElement?): List<Bookmark>? = (value as? JsonArray)?.takeIf { problem(it) == null }?.let(::decode)

    /** Every bookmark, groups' too, in order (a group before its items). */
    fun flat(list: List<Bookmark>): List<Bookmark> = list.flatMap { if (it is Bookmark.Group) listOf(it) + it.items else listOf(it) }

    /**
     * The bookmarks as Quick Access shows them (core `bookmarksOf`): the stored ones without a
     * note [pinned] no longer holds, then the pinned notes they lack at the end; unset or
     * unreadable, the pinned notes alone.
     */
    fun of(value: JsonElement?, pinned: List<String>): List<Bookmark> {
        if (value == null || value is JsonNull || problem(value) != null) return pinned.map { Bookmark.Note(it) }
        val pins = pinned.toSet()
        fun keep(item: Bookmark) = item !is Bookmark.Note || item.id in pins
        val kept = decode(value as JsonArray).mapNotNull { item ->
            when {
                item is Bookmark.Group -> item.copy(items = item.items.filter(::keep))
                keep(item) -> item
                else -> null
            }
        }.toMutableList()
        val placed = flat(kept).map { it.id }.toSet()
        for (id in pinned) if (id !in placed) kept += Bookmark.Note(id)
        return kept
    }

    /** The pinned notes in the bookmarks' order: what `quickAccess.notes` holds beside them. */
    fun notes(list: List<Bookmark>): List<String> = flat(list).filterIsInstance<Bookmark.Note>().map { it.id }

    private fun encodeOne(item: Bookmark): JsonObject = JsonObject(
        when (item) {
            is Bookmark.Note -> mapOf("kind" to JsonPrimitive("note"), "id" to JsonPrimitive(item.id))
            is Bookmark.Folder -> mapOf("kind" to JsonPrimitive("folder"), "id" to JsonPrimitive(item.id), "folderId" to JsonPrimitive(item.folderId))
            is Bookmark.Heading -> mapOf(
                "kind" to JsonPrimitive("heading"),
                "id" to JsonPrimitive(item.id),
                "noteId" to JsonPrimitive(item.noteId),
                "heading" to JsonPrimitive(item.heading),
            )
            is Bookmark.Search -> buildMap {
                put("kind", JsonPrimitive("search"))
                put("id", JsonPrimitive(item.id))
                put("name", JsonPrimitive(item.name))
                put("query", JsonPrimitive(item.query))
                if (!item.filters.none) {
                    put(
                        "filters",
                        JsonObject(
                            buildMap {
                                item.filters.notebookId?.let { put("notebookId", JsonPrimitive(it)) }
                                item.filters.folderId?.let { put("folderId", JsonPrimitive(it)) }
                                item.filters.tag?.let { put("tag", JsonPrimitive(it)) }
                                if (item.filters.matchCase) put("matchCase", JsonPrimitive(true))
                            },
                        ),
                    )
                }
            }
            is Bookmark.Group -> mapOf(
                "kind" to JsonPrimitive("group"),
                "id" to JsonPrimitive(item.id),
                "name" to JsonPrimitive(item.name),
                "items" to JsonArray(item.items.map(::encodeOne)),
            )
        },
    )

    fun toJson(list: List<Bookmark>): JsonArray = JsonArray(list.map(::encodeOne))

    /** The settings to write for [list]: the bookmarks and the pinned notes beside them. */
    fun settings(list: List<Bookmark>): List<Pair<String, JsonElement>> =
        listOf(SettingKeys.BOOKMARKS to toJson(list), SettingKeys.QUICK_ACCESS to QuickAccess.toJson(notes(list)))

    /** What makes two bookmarks the same place (core `bookmarkTarget`). */
    private fun target(item: Bookmark): String = when (item) {
        is Bookmark.Note -> "note:${item.id}"
        is Bookmark.Folder -> "folder:${item.folderId}"
        is Bookmark.Heading -> "heading:${item.noteId}#${item.heading.trim().lowercase()}"
        is Bookmark.Search -> "search:${item.query.trim()}\u0000${item.filters}"
        is Bookmark.Group -> "group:${item.id}"
    }

    /** The bookmark already pinning the same place as [item], if any. */
    fun find(list: List<Bookmark>, item: Bookmark): Bookmark? = target(item).let { wanted -> flat(list).firstOrNull { target(it) == wanted } }

    /** A fresh id for a bookmark that is not a note. */
    fun newId(kind: String): String {
        val random = (0 until 6).map { "0123456789abcdefghijklmnopqrstuvwxyz".random() }.joinToString("")
        return "$kind-${System.currentTimeMillis().toString(36)}$random"
    }

    /** The list with [item] at the end (or of the group [into]); as it was when the place is there; null when full. */
    fun added(list: List<Bookmark>, item: Bookmark, into: String? = null): List<Bookmark>? {
        if (find(list, item) != null) return list
        if (flat(list).size + 1 > SearchNavCore.MAX_BOOKMARKS) return null
        if (into != null && item !is Bookmark.Group) {
            return list.map { if (it is Bookmark.Group && it.id == into) it.copy(items = it.items + item) else it }
        }
        return list + item
    }

    /** The list without the bookmark [id]; a group's bookmarks stay in its place unless [withItems]. */
    fun removed(list: List<Bookmark>, id: String, withItems: Boolean = false): List<Bookmark> = list.flatMap { item ->
        when {
            item.id == id -> if (item is Bookmark.Group && !withItems) item.items else emptyList()
            item is Bookmark.Group -> listOf(item.copy(items = item.items.filter { it.id != id }))
            else -> listOf(item)
        }
    }

    /** The group holding [id] (null: the top level), and its index there; null when it is not there. */
    fun locate(list: List<Bookmark>, id: String): Pair<String?, Int>? {
        list.forEachIndexed { index, item ->
            if (item.id == id) return null to index
            if (item is Bookmark.Group) {
                val inner = item.items.indexOfFirst { it.id == id }
                if (inner >= 0) return item.id to inner
            }
        }
        return null
    }

    /** The list with [id] moved to [index] of [group] (null: the top level); as it was when it cannot go there. */
    fun moved(list: List<Bookmark>, id: String, group: String?, index: Int): List<Bookmark> {
        val item = flat(list).firstOrNull { it.id == id } ?: return list
        if (group != null && item is Bookmark.Group) return list
        if (group != null && list.none { it is Bookmark.Group && it.id == group }) return list
        val without = removed(list, id, withItems = true)
        fun <T> place(items: List<T>, value: T): List<T> {
            val at = index.coerceIn(0, items.size)
            return items.subList(0, at) + value + items.subList(at, items.size)
        }
        if (group == null) return place(without, item)
        return without.map { if (it is Bookmark.Group && it.id == group) it.copy(items = place(it.items, item)) else it }
    }

    /** The list with the group or saved search [id] renamed; as it was for an empty name. */
    fun renamed(list: List<Bookmark>, id: String, name: String): List<Bookmark> {
        val clean = name.trim().take(SearchNavCore.MAX_BOOKMARK_NAME)
        if (clean.isEmpty()) return list
        fun rename(item: Bookmark): Bookmark = when {
            item.id == id && item is Bookmark.Search -> item.copy(name = clean)
            item.id == id && item is Bookmark.Group -> item.copy(name = clean)
            item is Bookmark.Group -> item.copy(items = item.items.map(::rename))
            else -> item
        }
        return list.map(::rename)
    }

    /**
     * A note pinned or unpinned (the note's ⋮ menu, A946): unpinning removes its bookmark;
     * pinning adds it at the end; null when full.
     */
    fun toggledNote(list: List<Bookmark>, noteId: String): List<Bookmark>? =
        if (flat(list).any { it is Bookmark.Note && it.id == noteId }) removed(list, noteId) else added(list, Bookmark.Note(noteId))
}
