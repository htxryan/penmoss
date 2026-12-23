package app.penmoss.ui.common

import androidx.compose.runtime.Immutable
import app.penmoss.data.BASE_KIND
import app.penmoss.data.isPluginKind
import app.penmoss.data.FolderEntity
import app.penmoss.data.NoteListRow
import app.penmoss.engine.tree.FolderRow
import app.penmoss.engine.tree.FolderTree
import app.penmoss.engine.tree.NoteRow
import java.time.ZoneId

/**
 * A note as the lists show it, with every string worked out before it reaches
 * Compose (off the main thread), so a row does no formatting while it scrolls.
 */
@Immutable
data class NoteItem(
    val id: String,
    val title: String,
    val excerpt: String,
    val date: String,
    val updatedAt: Long = 0,
    /** Sequential key (e.g. `PEN-342`), when present. */
    val key: String? = null,
    /** A base (PEN-27): its own icon, and it opens to its table. */
    val base: Boolean = false,
    /** A plugin's item (PEN-296): its kind, `app.penmoss.pages/page`, whose icon it shows. */
    val kind: String? = null,
)

/** A folder as the lists show it. */
@Immutable
data class FolderItem(val id: String, val name: String, val keyPrefix: String? = null)

/**
 * A row of the folder picker (T38): the top level (null id), or a folder at its depth in the tree,
 * with its parent's name ([parent], null for a top-level folder) for TalkBack.
 */
@Immutable
data class FolderChoice(
    val id: String?,
    val name: String,
    val depth: Int,
    val parent: String? = null,
)

object Items {
    const val UNTITLED = "Untitled"

    /** What a folder with no name is called. */
    const val UNTITLED_FOLDER = "Untitled folder"

    /** A note's title as the lists show it: Untitled for none. */
    fun noteTitle(title: String): String = title.ifBlank { UNTITLED }

    /** A folder's name as the lists show it: Untitled folder for none. */
    fun folderName(name: String): String = name.ifBlank { UNTITLED_FOLDER }
    private const val EXCERPT_CHARS = 140

    fun notes(rows: List<NoteListRow>, now: Long, zone: ZoneId = ZoneId.systemDefault()): List<NoteItem> {
        val dates = DateLabels(now, zone)
        return rows.map { note(it, dates) }
    }

    fun note(row: NoteListRow, dates: DateLabels): NoteItem = NoteItem(
        id = row.id,
        title = noteTitle(row.title),
        excerpt = row.excerpt.replace(WHITESPACE, " ").trim().take(EXCERPT_CHARS),
        date = if (row.updatedAt > 0) dates.label(row.updatedAt) else "",
        updatedAt = row.updatedAt,
        key = row.noteKey,
        base = row.kind == BASE_KIND,
        kind = row.kind.takeIf(::isPluginKind),
    )

    /** A folder's subfolders and notes in the order every client shows them (A17). */
    fun folder(
        folderId: String?,
        rootSortMode: String,
        folders: List<FolderEntity>,
        notes: List<NoteListRow>,
        now: Long,
        zone: ZoneId = ZoneId.systemDefault(),
    ): Pair<List<FolderItem>, List<NoteItem>> {
        val contents = FolderTree.contents(
            folderId,
            rootSortMode,
            folders,
            notes,
            { FolderRow(it.id, it.name, it.parentId, it.position, it.sortMode) },
            { NoteRow(it.id, it.folderId, it.position, it.title, it.updatedAt) },
        )
        val dates = DateLabels(now, zone)
        return contents.folders.map(::item) to contents.notes.map { note(it, dates) }
    }

    /**
     * A folder path as the bars show it: "Projects › Penmoss", or Top Level. Each name is isolated
     * (FSI…PDI) so a name with a bidi override can't reorder the others (T39 pass 3 review, A907).
     */
    fun pathText(names: List<String>): String =
        if (names.isEmpty()) TOP_LEVEL else names.joinToString(" › ") { "\u2068${it.ifBlank { "Untitled folder" }}\u2069" }

    /** A folder's row. */
    fun item(folder: FolderEntity): FolderItem = FolderItem(folder.id, folderName(folder.name), folder.keyPrefix)

    /** Home's top-level folders, in the top level's order. */
    fun home(rootSortMode: String, folders: List<FolderEntity>, now: Long): List<FolderItem> =
        folder(null, rootSortMode, folders, emptyList(), now).first

    /**
     * Every folder as the picker shows it (T38): the top level first, then the tree depth first,
     * each folder's subfolders in that folder's own order, as the lists show them (A17).
     */
    fun folderChoices(rootSortMode: String, folders: List<FolderEntity>): List<FolderChoice> {
        val out = mutableListOf(FolderChoice(null, TOP_LEVEL, 0))
        val seen = HashSet<String>()
        fun visit(parentId: String?, parentName: String?, depth: Int) {
            val children = FolderTree.contents(
                parentId,
                rootSortMode,
                folders,
                emptyList<FolderEntity>(),
                { FolderRow(it.id, it.name, it.parentId, it.position, it.sortMode) },
                { error("no notes") },
            ).folders
            for (folder in children) {
                // The engine resolves cycles (A17); this only keeps a bad tree from looping.
                if (!seen.add(folder.id)) continue
                val name = folderName(folder.name)
                out += FolderChoice(folder.id, name, depth, parentName)
                visit(folder.id, name, depth + 1)
            }
        }
        visit(null, null, 0)
        return out
    }

    const val TOP_LEVEL = "Top Level"

    /** The same place inside a sentence: "Moved to the top level." */
    const val THE_TOP_LEVEL = "the top level"

    /**
     * Every folder as the move picker shows it (T40 P4, NT5), except [exclude] and the folders
     * below it: a folder cannot move into itself or one of its subfolders (the engine refuses
     * those too). The top level stays, as every folder may move there.
     */
    fun folderChoicesExcluding(rootSortMode: String, folders: List<FolderEntity>, exclude: String): List<FolderChoice> {
        val doomed = HashSet<String>()
        val queue = ArrayDeque<String>()
        queue += exclude
        while (queue.isNotEmpty()) {
            val id = queue.removeFirst()
            if (!doomed.add(id)) continue
            for (child in folders.filter { it.parentId == id }) queue += child.id
        }
        return folderChoices(rootSortMode, folders.filter { it.id !in doomed })
    }

    /**
     * A folder's path from the top (T40 P4, NT11): the chain of its parents, root first, for the
     * breadcrumb. A cycle or an unknown folder ends the path, as the lists do (A17).
     */
    fun folderPath(folders: List<FolderEntity>, folderId: String?): List<FolderItem> {
        if (folderId == null) return emptyList()
        val byId = folders.associateBy { it.id }
        val chain = mutableListOf<FolderItem>()
        var current: String? = folderId
        val seen = HashSet<String>()
        while (current != null && seen.add(current)) {
            val folder = byId[current] ?: break
            chain += FolderItem(folder.id, folderName(folder.name))
            current = folder.parentId
        }
        return chain.reversed()
    }

    /** Search snippets mark matches with U+0002…U+0003; the list shows plain text. */
    fun plainSnippet(snippet: String): String = snippetMatches(snippet).first

    /**
     * A search snippet's plain text and where it matched (T39), from its U+0002…U+0003 marks,
     * so a result can show the matching words. A mark left open runs to the end.
     */
    fun snippetMatches(snippet: String): Pair<String, List<IntRange>> {
        val text = StringBuilder(snippet.length)
        val matches = mutableListOf<IntRange>()
        var start = -1
        for (char in snippet) {
            when (char) {
                '\u0002' -> if (start < 0) start = text.length
                '\u0003' -> if (start >= 0) {
                    if (text.length > start) matches += start until text.length
                    start = -1
                }
                else -> text.append(char)
            }
        }
        if (start >= 0 && text.length > start) matches += start until text.length
        return text.toString() to matches
    }

    private val WHITESPACE = Regex("\\s+")
}

/** "3:42 PM" today, "Oct 21" this year, "Oct 21, 2025" before (core's `listDate`). */
class DateLabels(private val now: Long, private val zone: ZoneId) {
    fun label(at: Long): String = listDate(at, now, zone)
}
