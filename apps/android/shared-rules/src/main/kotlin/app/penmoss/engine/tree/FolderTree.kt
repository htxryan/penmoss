package app.penmoss.engine.tree

import java.text.Collator
import java.util.Locale

/** A folder as the device stores it; `parentId` is the parent the tree shows (A17, A281). */
data class FolderRow(
    val id: String,
    val name: String,
    val parentId: String?,
    val position: String,
    val sortMode: String,
)

/** A note's place in the tree, with what sorting needs. */
data class NoteRow(
    val id: String,
    val folderId: String?,
    val position: String,
    val title: String,
    val updatedAt: Long,
)

data class FolderContents<F, N>(val folders: List<F>, val notes: List<N>)

/**
 * Display order, as every client sorts (packages/core/src/workspace/tree.ts):
 * `manual` by fractional position then id; `alpha` by name or title (numbers
 * compared as numbers, case and accents ignored, an empty title as
 * "Untitled"); `modified` newest first. Subfolders sort by name in alpha and
 * modified modes (folders have no modified time). The engine resolves the
 * tree's parents, so this only orders siblings.
 */
object FolderTree {
    const val MANUAL = "manual"
    const val ALPHA = "alpha"
    const val MODIFIED = "modified"

    fun <F, N> contents(
        folderId: String?,
        rootSortMode: String,
        folders: List<F>,
        notes: List<N>,
        folderRow: (F) -> FolderRow,
        noteRow: (N) -> NoteRow,
    ): FolderContents<F, N> {
        val mode = if (folderId == null) {
            rootSortMode
        } else {
            folders.firstOrNull { folderRow(it).id == folderId }?.let { folderRow(it).sortMode } ?: MANUAL
        }
        val childFolders = folders.filter { folderRow(it).parentId == folderId }
            .sortedWith { a, b -> compareFolders(mode, folderRow(a), folderRow(b)) }
        val childNotes = notes.filter { noteRow(it).folderId == folderId }
            .sortedWith { a, b -> compareNotes(mode, noteRow(a), noteRow(b)) }
        return FolderContents(childFolders, childNotes)
    }

    fun compareFolders(mode: String, a: FolderRow, b: FolderRow): Int = when (mode) {
        MANUAL -> compareOrder(a.position, a.id, b.position, b.id)
        else -> natural(a.name, b.name).takeIf { it != 0 } ?: a.id.compareTo(b.id)
    }

    fun compareNotes(mode: String, a: NoteRow, b: NoteRow): Int = when (mode) {
        ALPHA -> natural(a.title.ifEmpty { UNTITLED }, b.title.ifEmpty { UNTITLED }).takeIf { it != 0 }
            ?: a.id.compareTo(b.id)
        MODIFIED -> b.updatedAt.compareTo(a.updatedAt).takeIf { it != 0 } ?: a.id.compareTo(b.id)
        else -> compareOrder(a.position, a.id, b.position, b.id)
    }

    /** Fractional keys compare as strings (UTF-16 code units, as JavaScript does), ties by id. */
    fun compareOrder(aPosition: String, aId: String, bPosition: String, bId: String): Int =
        aPosition.compareTo(bPosition).takeIf { it != 0 } ?: aId.compareTo(bId)

    /** A sibling's place in a manual order: its id and order key. */
    data class ReorderSibling(val id: String, val position: String)

    /** An optimistic order key and the normalized anchors to send as `place` (NT7). */
    data class ReorderKey(
        val position: String,
        val before: String?,
        val after: String?,
        /** Siblings to re-key with it, by id: empty unless their keys left no room. */
        val respace: Map<String, String> = emptyMap(),
    )

    /**
     * The key for moving [exclude] among [siblings] (its current siblings, itself included):
     * immediately before or after the anchor, as asked. A missing or foreign anchor means the
     * end (so a stale view never writes a stale key); `before` wins when both are given.
     *
     * The phone's own optimistic keys (an end key pasted past the last row) still sort, but the
     * engine could never have made them, so they cannot bound a new key.
     */
    fun reorderKey(siblings: List<ReorderSibling>, exclude: String, before: String?, after: String?): ReorderKey {
        val others = siblings.filter { it.id != exclude }.sortedWith { a, b -> compareOrder(a.position, a.id, b.position, b.id) }
        val ids = others.map { it.id }.toSet()
        val anchorBefore = before?.takeIf { it != exclude && it in ids }
        val anchorAfter = if (anchorBefore == null) after?.takeIf { it != exclude && it in ids } else null
        val index = when {
            anchorBefore != null -> others.indexOfFirst { it.id == anchorBefore }
            anchorAfter != null -> others.indexOfFirst { it.id == anchorAfter } + 1
            else -> others.size
        }
        val (position, respace) = orderAt(others, index)
        return ReorderKey(position, anchorBefore, if (anchorBefore == null) anchorAfter ?: others.lastOrNull()?.id else null, respace)
    }

    /**
     * The key that puts an item at [index] among [siblings], in the order shown, and new keys for
     * the siblings that left it no room (core's `orderAt`): neighbours whose keys cannot frame a new
     * one, a tie from two devices adding at the same spot or a key no client could have made, are
     * stepped past, and those between get fresh keys with the item.
     */
    private fun orderAt(siblings: List<ReorderSibling>, index: Int): Pair<String, Map<String, String>> {
        fun framed(i: Int) = i !in siblings.indices || OrderKeys.isValid(siblings[i].position)
        var lower = index - 1
        var upper = index
        while (true) {
            if (!framed(lower)) lower--
            else if (!framed(upper)) upper++
            else if (lower >= 0 && upper < siblings.size && siblings[lower].position >= siblings[upper].position) upper++
            else break
        }
        val end = siblings.getOrNull(upper)?.position
        val keys = mutableListOf<String>()
        repeat(upper - lower) { keys += OrderKeys.keyBetween(keys.lastOrNull() ?: siblings.getOrNull(lower)?.position, end) }
        val respace = (lower + 1 until upper).associate { siblings[it].id to keys[it - lower - if (it < index) 1 else 0] }
        return keys[index - lower - 1] to respace
    }

    private const val UNTITLED = "Untitled"
    private val collator: Collator = Collator.getInstance(Locale.ROOT).apply { strength = Collator.PRIMARY }

    /**
     * The marks between words in ICU's root order (punctuation, then symbols), which core's
     * `Intl.Collator` compares and Java's collator ignores: a tab, a space, `_`, `-`, `,` and on.
     * Marks in one group sort as equals; any other mark sorts after these, by its code.
     */
    private val MARKS = listOf(
        "\t", " \u00a0", "_", "-", "–", "—", ",", ";", ":", "!", "?", "…", ".", "·", "'‘’", "\"“”", "«", "»",
        "(", ")", "[", "]", "{", "}", "@", "*", "/", "\\", "&", "#", "%", "•", "`", "^", "+", "<", "=", ">",
        "|", "~", "$",
    )

    /** What a run of a name is; marks sort before digits, and digits before letters, as in ICU. */
    private enum class Run { MARK, DIGITS, LETTERS }

    private fun runOf(c: Char): Run = when {
        c.isDigit() -> Run.DIGITS
        c.isLetter() || Character.getType(c) == Character.NON_SPACING_MARK.toInt() -> Run.LETTERS
        else -> Run.MARK
    }

    private fun markRank(c: Char): Int = MARKS.indexOfFirst { c in it }.takeIf { it >= 0 } ?: (MARKS.size + c.code)

    /**
     * Core's `compareNames` (`Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })`):
     * case and accents aside, digit runs as numbers, and the marks between words in ICU's order.
     * `FolderTreeTest` replays `contract/tree-sort-v1.json`.
     */
    fun natural(a: String, b: String): Int {
        val left = chunks(a)
        val right = chunks(b)
        for (i in 0 until minOf(left.size, right.size)) {
            val x = left[i]
            val y = right[i]
            val kinds = runOf(x.first()).compareTo(runOf(y.first()))
            val result = when {
                kinds != 0 -> kinds
                runOf(x.first()) == Run.DIGITS ->
                    x.trimStart('0').length.compareTo(y.trimStart('0').length).takeIf { it != 0 }
                        ?: x.trimStart('0').compareTo(y.trimStart('0'))
                runOf(x.first()) == Run.MARK -> markRank(x.first()).compareTo(markRank(y.first()))
                else -> collator.compare(x, y)
            }
            if (result != 0) return result
        }
        return left.size.compareTo(right.size)
    }

    /** A name's runs of digits and of letters, and each mark on its own. */
    private fun chunks(text: String): List<String> {
        val out = mutableListOf<String>()
        var start = 0
        for (i in 1..text.length) {
            if (i == text.length || runOf(text[i]) != runOf(text[start]) || runOf(text[start]) == Run.MARK) {
                out += text.substring(start, i)
                start = i
            }
        }
        return out
    }
}
