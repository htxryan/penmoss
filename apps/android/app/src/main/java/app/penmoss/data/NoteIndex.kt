package app.penmoss.data

import androidx.room.withTransaction
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.TagCount
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * What the phone knows of notes' metadata offline (T40 P6, P7, T38, A1997): each note's tags and
 * properties for the tag browser, tag filters and bases, the tag list's suggestions, and the links
 * behind backlinks and the graph.
 */
class NoteIndex(
    private val db: PenmossDatabase,
    private val now: () -> Long,
    private val folders: FolderOps,
) {
    private val notes = db.notes()
    private val updates = db.updates()
    private val settings = db.settings()
    private val search = db.search()

    /** When the page last changed each note's own links in this process (T40 P7 review S3). */
    private val ownLinksAt = MutableStateFlow<Map<String, Long>>(emptyMap())

    // --- tags and properties (T40 P6, B5, A1997) ---

    /**
     * The open note's tags from the editor page (review S5): the tag browser and filter see a tag
     * typed here at once, until a landed `changes` row once the edits are sent replaces them.
     */
    suspend fun savePageTags(noteId: String, tags: List<String>) = db.withTransaction {
        if (notes.note(noteId) == null) return@withTransaction
        val now = tags.distinct().sorted()
        if (search.tagsOf(noteId) == now) return@withTransaction
        search.clearTags(noteId)
        search.addTags(now.map { NoteTagEntity(noteId, it) })
    }

    /** The note's tags as `changes` last reported them. */
    internal suspend fun saveTags(noteId: String, tags: List<String>, held: Boolean = true) {
        val now = tags.distinct().sorted()
        if (!held || search.tagsOf(noteId) != now) {
            if (held) search.clearTags(noteId)
            search.addTags(now.map { NoteTagEntity(noteId, it) })
        }
    }

    /**
     * The note's properties (B5), in order, each value kept as its JSON: a base's rows read them.
     * Nothing is written when they are as Room holds them.
     */
    internal suspend fun saveProperties(noteId: String, properties: JsonObject, held: Boolean = true) {
        val now = properties.entries.mapIndexed { index, (name, value) ->
            NotePropertyEntity(noteId, name, index, PenmossJson.encodeToString(JsonElement.serializer(), value))
        }
        if (held) {
            if (search.propertiesOf(noteId) == now) return
            search.clearProperties(noteId)
        }
        if (now.isNotEmpty()) search.addProperties(now)
    }

    /** A note's properties as Room holds them (B5): each name to its value, in the note's order. */
    suspend fun propertiesOf(noteId: String): JsonObject = JsonObject(
        search.propertiesOf(noteId).associate { it.name to PenmossJson.parseToJsonElement(it.value) },
    )

    /**
     * A tag renamed on the engine (TG3, review S5): [from] becomes [to] here at once, the tags
     * under it too (`a/x` becomes `b/x`), on [noteIds] (the notes the engine named). The rows a
     * later `changes` lands correct it.
     */
    suspend fun renameTagLocally(from: String, to: String, noteIds: List<String>) = changeTagLocally(from, to, noteIds)

    /** Each tag on [noteIds] and how many of them have it (Remove Tag…, PEN-311 item 1). */
    suspend fun tagCounts(noteIds: List<String>): Map<String, Int> =
        if (noteIds.isEmpty()) emptyMap() else search.tagsOfNotes(noteIds).distinct().groupingBy { it.tag }.eachCount()

    /**
     * A tag changed on the Tags screen (PEN-216): renamed or merged into [to], or deleted when [to]
     * is null, the tags under it too, on [noteIds] here at once. The next pass's rows correct it.
     */
    suspend fun changeTagLocally(from: String, to: String?, noteIds: List<String>) = db.withTransaction {
        if (noteIds.isEmpty()) return@withTransaction
        val byNote = search.tagsOfNotes(noteIds).groupBy({ it.noteId }, { it.tag })
        for ((noteId, tags) in byNote) {
            val renamed = tags.mapNotNull { tag ->
                when {
                    tag == from -> to
                    tag.startsWith("$from/") -> to?.let { it + tag.substring(from.length) }
                    else -> tag
                }
            }.distinct().sorted()
            if (renamed == tags.sorted()) continue
            search.clearTags(noteId)
            search.addTags(renamed.map { NoteTagEntity(noteId, it) })
        }
    }

    /** Every tag on a live note and how many carry it, A–Z, from Room (offline). */
    fun observeTagCounts(): Flow<List<TagCountRow>> = search.observeTagCounts()

    /** One note's own tags, frontmatter and inline, as the phone has them (TG6, A656). */
    fun observeTagsOf(noteId: String): Flow<List<String>> = search.observeTagsOf(noteId)

    /** Each live note's tags, by note (T40 P6, TG1). */
    fun observeNoteTags(): Flow<List<List<String>>> = search.observeNoteTags().map { rows ->
        rows.groupBy({ it.noteId }, { it.tag }).values.toList()
    }

    /** The live notes with [tag] or a tag under it, newest first (TG2). */
    fun observeTagged(tag: String): Flow<List<NoteListRow>> = search.observeTagged(tag)

    /** Every note held with [tag] or a tag under it: the ids a rename sends (TG3). */
    suspend fun taggedIds(tag: String): List<String> = search.taggedIds(tag)

    /** This phone's sendable edits, to any note, and waiting captures: a rename waits for them (TG3, A468, review S4, R2). */
    fun observeUnsent(): Flow<Int> = search.observeUnsent()

    // --- links (T40 P7) ---

    /** Replaces the notes [noteId] links to (A473), never itself, and the [titles] of its links that hold no note (A2007). */
    internal suspend fun replaceLinks(noteId: String, targets: Collection<String>, titles: Collection<String>, held: Boolean = true) {
        val links = db.noteLinks()
        if (held) links.clearFrom(noteId)
        val to = targets.filter { it != noteId }.distinct().map { NoteLinkEntity(noteId, it) }
        if (to.isNotEmpty()) links.insertAll(to)
        if (held) links.clearTitlesFrom(noteId)
        val named = titles.map(::titleKey).filter { it.isNotEmpty() }.distinct().map { NoteTitleLinkEntity(noteId, it) }
        if (named.isNotEmpty()) links.insertTitles(named)
    }

    /**
     * The notes the open note links to, as the editor page reads them from its own document
     * (T40 P7, A473): the phone's own edits show in backlinks before the engine indexes them.
     */
    suspend fun setOwnLinks(noteId: String, targets: List<String>, titles: List<String> = emptyList()) = db.withTransaction {
        val links = db.noteLinks()
        val same = links.targetsOf(noteId) == targets.filter { it != noteId }.distinct().sorted() &&
            links.titlesOf(noteId).toSet() == titles.mapTo(HashSet(), ::titleKey)
        if (!same) {
            replaceLinks(noteId, targets, titles)
            ownLinksAt.update { it + (noteId to now()) }
        }
    }

    /**
     * Notes edited here that the notebook's index may not have reached (T40 P7 review S3):
     * those with edits not sent, and those whose links the page changed in
     * the last [INDEX_LAG_MS]. For them Room's links, not the engine's backlinks, say whether
     * they link to a note. The second set is this process's only: after a restart the index
     * has long caught up.
     */
    fun observeRecentLinkers(): Flow<Set<String>> =
        combine(updates.observePendingNoteIds(), ownLinksAt) { pending, own ->
            val since = now() - INDEX_LAG_MS
            pending.toSet() + own.filterValues { it > since }.keys
        }

    /** The notes [noteId] links to, sorted. */
    suspend fun linksOf(noteId: String): List<String> = db.noteLinks().targetsOf(noteId)

    /** What the graph is drawn from (T40 P7, LK7, LK8; A478): live notes, their links, the folders. */
    fun observeGraph(): Flow<GraphSource> =
        combine(
            db.throttled("notes") { notes.directory() }.distinctUntilChanged(),
            db.noteLinks().observeAll(),
            db.folders().observeAll(),
            folders.observeRootSortMode(),
            db.noteLinks().observeTitles(),
            ::GraphSource,
        )

    /** The live notes linking to [noteId], most recently edited first (LK5), offline. */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun observeBacklinkSources(noteId: String): Flow<List<BacklinkSource>> =
        db.noteLinks().observeTitle(noteId).map { titleKey(it.orEmpty()) }.distinctUntilChanged()
            .flatMapLatest { title -> db.noteLinks().observeSources(noteId, title) }

    suspend fun cachedBacklinks(noteId: String): BacklinksCacheEntity? = db.backlinksCache().get(noteId)

    suspend fun cacheBacklinks(noteId: String, json: String) {
        db.backlinksCache().put(BacklinksCacheEntity(noteId, json, now()))
    }

    // --- tags (T38) ---

    /**
     * The workspace's tags and how many notes carry each, as `tags` last said, for the
     * tag sheet's suggestions offline too. Tags themselves live in each note's document.
     */
    fun observeTagList(): Flow<List<TagCount>> = settings.observe(TAG_LIST).map(::tagsOf)

    suspend fun saveTagList(tags: List<TagCount>) = settings.put(SettingEntity(TAG_LIST, PenmossJson.encodeToString(TAG_LIST_JSON, tags)))

    /** A tag added on this phone is suggested at once, before the engine has indexed it. */
    suspend fun rememberTag(tag: String) = db.withTransaction {
        val known = tagsOf(settings.get(TAG_LIST))
        if (known.none { it.name == tag }) saveTagList(known + TagCount(tag, 1))
    }

    private fun tagsOf(json: String?): List<TagCount> =
        json?.let { runCatching { PenmossJson.decodeFromString(TAG_LIST_JSON, it) }.getOrNull() }.orEmpty()

    private companion object {
        /** How long after a change the engine's index may still lag, as the web's `INDEX_LAG_MS`. */
        const val INDEX_LAG_MS = 60_000L
        const val TAG_LIST = "tagList"
        val TAG_LIST_JSON = ListSerializer(TagCount.serializer())
    }
}
