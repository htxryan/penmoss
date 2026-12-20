package app.penmoss.ui.history

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import app.penmoss.NotebookGraph
import app.penmoss.data.NoteStore
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.DiffOp
import app.penmoss.engine.api.HistoryAuthor
import app.penmoss.engine.api.NoteHistory
import app.penmoss.engine.api.NoteVersion
import app.penmoss.engine.api.PenmossApi
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.RevertConflict
import app.penmoss.engine.api.VersionDetail
import app.penmoss.engine.attempt
import app.penmoss.engine.sync.ExchangeResult
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.dayLabel
import app.penmoss.ui.common.shortWhen
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch

/*
 * Version history on the phone (T40 P3b, NT16–NT20, A435–A438): the note's versions with time,
 * author (device or agent) and summary; one version's diff; restore, revert and save.
 * Read scope lists and details (a folder-scoped token gets 404 outside its folder, as on every
 * `/api/notes/:id/` route); the writes need the write scope. No new server route.
 */

/** How the web names a version's reason (HistoryPanel): auto, restore and revert say nothing more. */
private val REASONS = mapOf(
    "auto" to "",
    "manual" to "Saved by hand",
    "restore" to "",
    "revert" to "",
    "edit" to "",
)

/** The versions a move to Trash or its restore cut (#113): no edit of the text to take back. */
private val TRASH_MOVES = setOf("Moved to Trash", "Restored from Trash")

/**
 * Whether the version offers Revert This Edit (T42, A574, N7; T40 NT30, A654; A1575), as the web's
 * `revertible`: every writer's edit (an agent's, this phone's, a Mac's), but never a "Moved to
 * Trash" or "Restored from Trash", which Trash and its Restore undo. Restore stays on every version.
 */
fun revertible(version: NoteVersion): Boolean = version.summary.trim() !in TRASH_MOVES

/** What History's ⓘ says (A574, A79): versions are a git notebook's commits, as the Mac's `GIT_VERSIONS` (A858). */
const val VERSIONS_EXPLAINED =
    "Each sync with git is a version: this phone commits its changes when it pushes, and every agent’s commit is a version of its own."

/** Unchanged lines kept around each change in the diff, as the web's CONTEXT. */
private const val DIFF_CONTEXT = 2

/** Versions whose summaries are read first: about the rows on screen; the rest follow in one read (the Mac's). */
private const val FIRST_SUMMARIES = 20

/** One row of a version's diff as shown: a line, or folded unchanged lines. */
sealed interface DiffRow {
    /** A line and its number: this version's, or the version before's on a removed line (R2-13). */
    data class Line(val op: String, val line: String, val n: Int) : DiffRow

    /** Unchanged lines folded away: how many, and this version's numbers for them. */
    data class Fold(val count: Int, val from: Int, val to: Int) : DiffRow
}

/**
 * The diff with long unchanged runs folded, each line numbered, as the web's `diffRows`: this
 * version's number on an unchanged or added line, the version before's on a removed one; folded
 * lines are counted, so the numbers run on across a fold.
 */
fun diffRows(diff: List<DiffOp>): List<DiffRow> {
    val rows = mutableListOf<DiffRow>()
    val changed = diff.map { it.op != "same" }
    fun near(i: Int): Boolean {
        for (j in maxOf(0, i - DIFF_CONTEXT)..minOf(diff.size - 1, i + DIFF_CONTEXT)) {
            if (changed[j]) return true
        }
        return false
    }
    var now = 0
    var before = 0
    var folded = 0
    fun close() {
        if (folded > 0) rows += DiffRow.Fold(folded, now - folded + 1, now)
        folded = 0
    }
    diff.forEachIndexed { i, op ->
        val folds = op.op == "same" && !near(i)
        if (!folds) close()
        if (op.op != "del") now++
        if (op.op != "add") before++
        if (folds) folded++ else rows += DiffRow.Line(op.op, op.line, if (op.op == "del") before else now)
    }
    close()
    return rows
}

/** `+3 −1 lines` as its two numbers, as the web's `lineCounts`; null for any other summary. */
fun lineCounts(summary: String): Pair<Int, Int>? =
    Regex("""^\+(\d+) [−-](\d+) lines?$""").find(summary.trim())?.let { it.groupValues[1].toInt() to it.groupValues[2].toInt() }

/**
 * A version's words in its one-line row (Ryan's review of #192, finding 13): its reason, and its
 * summary unless that is only the line counts, which the row shows at its end.
 */
fun rowWords(version: NoteVersion): String =
    listOf(REASONS[version.reason] ?: version.reason, version.summary.takeIf { lineCounts(it) == null }.orEmpty())
        .filter { it.isNotBlank() }.joinToString(" · ")

/** A writer's name as the Mac's History says it: `Agent · Claude Code`, `Pixel 9`. */
fun authorName(author: HistoryAuthor): String {
    val label = author.label.ifBlank { if (author.kind == "agent") "Agent" else "Device" }
    return if (author.kind == "agent" && !label.equals("Agent", ignoreCase = true)) "Agent · $label" else label
}

/** Core's `splitFrontmatter` fence: `---`, the YAML, `---` on its own line and one blank line. */
private val FRONTMATTER = Regex("^---\\r?\\n(?:[\\s\\S]*?\\r?\\n)?---(?:\\r?\\n|$)(?:\\r?\\n)?")

/** A version's markdown without its frontmatter (the title and tags): what Copy copies, as the web's `bodyOf`. */
fun bodyOf(markdown: String): String = FRONTMATTER.find(markdown)?.let { markdown.substring(it.range.last + 1) } ?: markdown

/** One day's versions, newest first, under its heading. */
data class VersionDay(val key: java.time.LocalDate, val label: String, val versions: List<NoteVersion>)

/** The versions by day (finding 13): each under its [dayLabel], as the Mac's. */
fun versionDays(
    versions: List<NoteVersion>,
    now: Long = System.currentTimeMillis(),
    zone: java.time.ZoneId = java.time.ZoneId.systemDefault(),
): List<VersionDay> =
    versions.groupBy { java.time.Instant.ofEpochMilli(it.createdAt).atZone(zone).toLocalDate() }.map { (day, inDay) ->
        VersionDay(day, dayLabel(inDay.first().createdAt, now, zone), inDay)
    }

data class HistoryUi(
    val loading: Boolean = false,
    /** The notebook's history could not be read: the cached list below, or nothing. */
    val problem: String? = null,
    val history: NoteHistory? = null,
    val selected: Long? = null,
    val detail: VersionDetail? = null,
    val detailLoading: Boolean = false,
    /** The selected version's whole markdown instead of its diff (NT17). */
    val showWhole: Boolean = false,
    /** The detail could not be read. */
    val detailError: String? = null,
    val message: Said? = null,
    /** What a revert could not undo (NT19); the dialog shows them until dismissed. */
    val conflicts: List<RevertConflict> = emptyList(),
    /** A restore waiting for its confirm (NT18). */
    val confirming: Long? = null,
    val busy: Boolean = false,
)

/**
 * A note's version history (NT16–NT20).
 *
 * [flushEditor] stores the open editor's last edits (the controller's `flushAndWait`); every
 * change calls it first, so it includes the phone's last edits. [exchangeNow] exchanges the
 * note at once after a restore or revert, so the content shows without waiting for the next
 * pass, and before saving, so the version includes what the exchange brought up; null when the
 * exchange did not go through (offline, or Penmoss did not answer), which save treats as not
 * saved and restore/revert say outright.
 */
class HistoryModel(
    private val noteId: String,
    private val store: NoteStore,
    private val api: PenmossApi,
    private val flushEditor: suspend () -> Unit,
    private val exchangeNow: suspend () -> ExchangeResult?,
    scope: CoroutineScope? = null,
    private val now: () -> Long = System::currentTimeMillis,
) : ViewModel() {
    private val work = scope ?: viewModelScope
    private val state = MutableStateFlow(HistoryUi())

    val ui: StateFlow<HistoryUi> = state

    /** Reads the versions; when the notebook doesn't answer, the last list read, and it says so (NT16). */
    fun load() {
        work.launch {
            state.update { it.copy(loading = true) }
            val cached = attempt { store.editor.cachedHistory(noteId)?.let { decode(it.json) to it.fetchedAt } }.getOrNull()
            try {
                // The list from the log at once, with the summaries read before (kept with the
                // list in Room, by commit); the rest are read after, a few at a time (PEN-292).
                val known = cached?.first?.versions.orEmpty().filter { it.commit.isNotEmpty() && it.summary.isNotEmpty() }.associate { it.commit to it.summary }
                val listed = api.versionList(noteId)
                val history = listed.copy(versions = listed.versions.map { version -> known[version.commit]?.takeIf { version.summary.isEmpty() }?.let { version.copy(summary = it) } ?: version })
                keep(history)
                state.update {
                    it.copy(
                        loading = false,
                        problem = null,
                        history = history,
                        selected = kept(it.selected, it.history, history) ?: history.versions.firstOrNull()?.id,
                        detail = null,
                        detailError = null,
                        showWhole = false,
                    )
                }
                state.value.selected?.let { select(it) }
                fillSummaries(history)
            } catch (error: CancellationException) {
                throw error
            } catch (error: ApiException) {
                run {
                    state.update {
                        it.copy(
                            loading = false,
                            problem = "Version history could not read this notebook’s git history. Try again in a moment.",
                            history = cached?.first ?: it.history,
                        )
                    }
                }
            } catch (error: IOException) {
                state.update {
                    val (history, at) = cached ?: (null to null)
                    it.copy(
                        loading = false,
                        problem = if (history != null) {
                            "The notebook didn’t answer: showing versions from ${shortWhen(at, now())}."
                        } else {
                            "Version history could not read this notebook’s git history."
                        },
                        history = history,
                        selected = if (history != null) kept(it.selected, it.history, history) ?: history.versions.firstOrNull()?.id else it.selected,
                    )
                }
                state.value.selected?.let { selected -> if (state.value.detail?.id != selected) select(selected) }
            }
        }
    }

    /**
     * The version chosen before, in [history]: by the commit that made it, since a list's ids are
     * its own (only the rows shown are listed, PEN-298) and move when a version is added.
     */
    private fun kept(selected: Long?, before: NoteHistory?, history: NoteHistory): Long? {
        if (selected == null) return null
        val commit = before?.versions?.firstOrNull { it.id == selected }?.commit.orEmpty()
        if (commit.isNotEmpty()) return history.versions.firstOrNull { it.commit == commit }?.id
        return selected.takeIf { id -> history.versions.any { it.id == id } }
    }

    /** The commit that made [version] in the list shown, or "" where the list has none. */
    private fun commitOf(version: Long): String = state.value.history?.versions?.firstOrNull { it.id == version }?.commit.orEmpty()

    private suspend fun keep(history: NoteHistory) {
        attempt { store.editor.cacheHistory(noteId, PenmossJson.encodeToString(NoteHistory.serializer(), history)) }
    }

    /**
     * Reads the summaries [history] lacks: the first rows' first, then the rest in one read, as
     * the Mac's History does. Each lands in the list on screen (by commit), and the list is kept
     * with them, so History opened again reads only the versions made since.
     */
    private suspend fun fillSummaries(history: NoteHistory) {
        val missing = history.versions.filter { it.summary.isEmpty() && it.commit.isNotEmpty() }.map { it.commit }
        for (part in listOf(missing.take(FIRST_SUMMARIES), missing.drop(FIRST_SUMMARIES))) {
            if (part.isEmpty()) continue
            val read = try {
                api.versionSummaries(noteId, part)
            } catch (error: CancellationException) {
                throw error
            } catch (error: ApiException) {
                return
            } catch (error: IOException) {
                return
            }
            val now = state.updateAndGet { ui ->
                val shown = ui.history ?: return@updateAndGet ui
                ui.copy(history = shown.copy(versions = shown.versions.map { version -> read[version.commit]?.let { version.copy(summary = it) } ?: version }))
            }
            now.history?.let { keep(it) }
        }
    }

    private fun decode(json: String): NoteHistory? = runCatching {
        PenmossJson.decodeFromString(NoteHistory.serializer(), json)
    }.getOrNull()

    /**
     * Reads one version's diff (NT17). The detail already read stays until the new one arrives:
     * choosing a version offline, or one that will not load, keeps showing what was read before.
     */
    fun select(version: Long) {
        work.launch {
            state.update { it.copy(selected = version, detailError = null, detailLoading = true, showWhole = false) }
            try {
                val detail = api.versionDetailAt(noteId, version, commitOf(version))
                state.update { if (it.selected == version) it.copy(detail = detail, detailLoading = false) else it.copy(detailLoading = false) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: ApiException) {
                state.update { it.copy(detailLoading = false, detailError = "That version could not be loaded (error ${error.status}).") }
            } catch (error: IOException) {
                state.update { it.copy(detailLoading = false, detailError = "That version didn’t load. Try again.") }
            }
        }
    }

    fun toggleWhole(shown: Boolean) {
        state.update { it.copy(showWhole = shown) }
    }

    /** Asks for the confirm before restoring (NT18). */
    fun askRestore(version: Long) {
        state.update { it.copy(confirming = version) }
    }

    fun dismissConfirm() {
        state.update { it.copy(confirming = null) }
    }

    /**
     * Restores a version as a new change (NT18): the open editor flushes first, then the restore
     * goes, then the note is exchanged at once. The epoch stays, so pending edits merge as usual
     * and no conflict copy is made. When the exchange did not go through, the restore still went:
     * the message says the content is still coming.
     */
    fun restore(version: Long) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, confirming = null, message = null, conflicts = emptyList()) }
        work.launch {
            var exchanged = true
            val said = try {
                flushEditor()
                val result = api.restoreVersionAt(noteId, version, commitOf(version))
                exchanged = exchangeNow() != null
                val whenOf = state.value.history?.versions?.firstOrNull { it.id == version }?.createdAt
                if (result.changed) {
                    Said("Restored the version of ${shortWhen(whenOf?.takeIf { it > 0 }, now())} as a new change.", SnackbarTone.Done)
                } else {
                    Said("The note already matches this version.", SnackbarTone.Info)
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Said(HISTORY_FAILURE, SnackbarTone.Error)
            }
            val message = if (!exchanged && said.tone == SnackbarTone.Done) said.copy(text = "${said.text} $AFTER_SYNC") else said
            state.update { it.copy(busy = false, message = message) }
            load()
        }
    }

    /**
     * Undoes an agent's change (NT19): the open editor flushes first, then the revert goes, then
     * the note is exchanged at once. What overlapped later edits is listed, as the web lists it.
     * When the exchange did not go through, the revert still went: the message says the content
     * is still coming.
     */
    fun revert(version: Long) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, message = null, conflicts = emptyList()) }
        work.launch {
            var conflicts: List<RevertConflict> = emptyList()
            var exchanged = true
            val said = try {
                flushEditor()
                val result = api.revertVersionAt(noteId, version, commitOf(version))
                exchanged = exchangeNow() != null
                conflicts = result.conflicts
                val n = conflicts.size
                when {
                    n > 0 -> Said("Reverted what did not overlap later edits. $n ${if (n == 1) "part was" else "parts were"} changed again since, and kept.", SnackbarTone.Done)
                    result.changed -> Said("Reverted this edit; later edits are kept.", SnackbarTone.Done)
                    else -> Said("Nothing to revert: the note no longer has this edit.", SnackbarTone.Info)
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Said(HISTORY_FAILURE, SnackbarTone.Error)
            }
            val message = if (!exchanged && said.tone == SnackbarTone.Done) said.copy(text = "${said.text} $AFTER_SYNC") else said
            state.update { it.copy(busy = false, message = message, conflicts = conflicts) }
            load()
        }
    }

    /**
     * Saves a version now (NT20): the open editor flushes first, then the note is exchanged, so
     * the version includes the phone's last edits, then it is saved. When the exchange did not go
     * through, nothing is saved: a version then would miss the phone's last edits.
     */
    fun saveNow() {
        if (state.value.busy) return
        state.update { it.copy(busy = true, message = null, conflicts = emptyList()) }
        work.launch {
            val said = try {
                flushEditor()
                if (exchangeNow() == null) {
                    Said("The version was not saved: the notebook didn’t answer. Try again.", SnackbarTone.Error)
                } else {
                    api.saveVersion(noteId)
                    Said("Saved a version of the note as it is now.", SnackbarTone.Done)
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Said(HISTORY_FAILURE, SnackbarTone.Error)
            }
            state.update { it.copy(busy = false, message = said) }
            load()
        }
    }

    fun messageShown() = state.update { it.copy(message = null) }

    fun conflictsDismissed() = state.update { it.copy(conflicts = emptyList()) }
}

/** What History says when an action failed, in the Mac's words. */
internal const val HISTORY_FAILURE = "That did not work. Try again."

/** Added to a restore or revert whose note the phone hasn't exchanged yet. */
private const val AFTER_SYNC = "The note shows it after the next sync."


@Composable
internal fun HistoryRoute(
    graph: NotebookGraph,
    noteId: String,
    flushEditor: suspend () -> Unit,
    exchangeNow: suspend () -> ExchangeResult?,
    onBack: () -> Unit,
    /** In the note panel (T51, A936). */
    embedded: Boolean = false,
) {
    val model = viewModel {
        HistoryModel(
            noteId,
            graph.store,
            graph.api,
            flushEditor = flushEditor,
            exchangeNow = exchangeNow,
        )
    }
    LaunchedEffect(noteId) { model.load() }
    val ui by model.ui.collectAsStateWithLifecycle()
    HistoryScreen(
        ui = ui,
        onSelect = model::select,
        onToggleWhole = model::toggleWhole,
        onAskRestore = model::askRestore,
        onDismissConfirm = model::dismissConfirm,
        onRestore = model::restore,
        onRevert = model::revert,
        onSaveNow = model::saveNow,
        onMessageShown = model::messageShown,
        onConflictsDismissed = model::conflictsDismissed,
        onRefresh = model::load,
        onBack = onBack,
        embedded = embedded,
    )
}
