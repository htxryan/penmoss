package app.penmoss.engine.sync

import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.NotebookApi
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Told about every stored exchange, e.g. to hand a reply to the open note's editor. */
fun interface ExchangeListener {
    fun onExchange(result: ExchangeResult)
}

/** What one sync pass did. */
data class SyncReport(
    val treeChanged: Boolean,
    val notesChanged: Int,
    val exchanged: Int,
    val retried: Int,
    /** False when the pass stopped at its batch limit with notes still due. */
    val complete: Boolean,
)

/**
 * Catch-up sync in Kotlin (T32, A11, A280): the folder tree, then the notes
 * changed since the device's clock (`changes`), then their content
 * through `batch` as opaque update bytes. Kotlin never reads Yjs: it
 * stores what the engine sends, uploads what the editor produced, and keeps
 * the engine's state vector as a cursor. Background scheduling is T35's; the
 * app runs a pass when it starts, comes to the foreground or saves an edit.
 */
class SyncEngine(
    private val api: NotebookApi,
    private val store: SyncStore,
    private val listener: ExchangeListener = ExchangeListener {},
) {
    /** One exchange at a time, so two never decide on the same stored state. */
    private val exchanges = Mutex()

    suspend fun sync(prefetch: Boolean = true, maxBatches: Int = MAX_BATCHES): SyncReport {
        val treeChanged = syncTree()
        val notesChanged = syncChanges()
        var exchanged = 0
        var retried = 0
        val skip = mutableSetOf<String>()
        var batches = 0
        // Asked for several batches at once: each question reads past every note already here.
        val waiting = ArrayDeque<String>()
        while (batches < maxBatches) {
            if (waiting.isEmpty()) waiting += store.dueIds(BATCH_NOTES * DUE_BATCHES, prefetch, skip)
            val due = List(minOf(BATCH_NOTES, waiting.size)) { waiting.removeFirst() }
            if (due.isEmpty()) return SyncReport(treeChanged, notesChanged, exchanged, retried, complete = true)
            // Search runs on the notebook's engine page (A1997), so sync no longer asks for plain text.
            val results = exchange(due, withText = false)
            for (result in results) {
                // Each note once a pass (a retried or refused note waits for the next), unless
                // it sent part of a long run of edits and more wait: it goes again (A289).
                if (!result.uploadedPart) skip += result.noteId
                if (result.kind == ExchangeResult.Kind.RETRY) retried++ else exchanged++
            }
            batches++
        }
        return SyncReport(treeChanged, notesChanged, exchanged, retried, complete = false)
    }

    /** Exchanges one note now (opening it, or after an edit), in front. */
    suspend fun syncNote(noteId: String): ExchangeResult? {
        var content = store.content(noteId)
        var result = exchange(listOf(noteId), withText = false, mapOf(noteId to content.clock)).firstOrNull()
        // A long run of edits goes in several requests (A289); each one confirms some.
        while (result != null && result.uploadedPart) {
            content = store.content(noteId)
            result = exchange(listOf(noteId), withText = false, mapOf(noteId to content.clock)).firstOrNull()
        }
        return result
    }

    /**
     * The open note's poll: catches up on `changes` and exchanges the note only
     * when it changed on the engine or has unsent edits. An exchange always carries the
     * note's whole delete set (Yjs state vectors do not cover deletions), so polling
     * with exchanges would store a new update every time.
     */
    suspend fun refreshNote(noteId: String): ExchangeResult? {
        syncChanges()
        return if (store.content(noteId).due) syncNote(noteId) else null
    }

    /** The folder tree, unless its hash is unchanged. True when it changed. */
    suspend fun syncTree(): Boolean {
        val tree = api.tree(store.treeHash())
        if (tree.unchanged) return false
        store.saveTree(tree)
        return true
    }

    /** Pages through `changes` from the stored clock. Returns how many notes changed. */
    suspend fun syncChanges(): Int {
        var count = 0
        var since = store.changesClock()
        while (true) {
            val page = api.changes(since)
            store.saveChanges(page)
            count += page.notes.size
            if (!page.hasMore || page.clock <= since) return count
            since = page.clock
        }
    }

    /**
     * Exchanges [due]'s notes, their content read under the lock: an earlier exchange may have
     * changed them. [clocks] are clocks read before it, never gone back from.
     */
    private suspend fun exchange(
        due: List<String>,
        withText: Boolean,
        clocks: Map<String, Long> = emptyMap(),
    ): List<ExchangeResult> = exchanges.withLock {
        val current = store.contents(due).map { it.copy(clock = maxOf(clocks[it.noteId] ?: 0, it.clock)) }
        // Requests kept under the engine's size limit: notes go in the next one once full.
        val groups = mutableListOf<MutableList<NoteContent>>()
        var chars = 0L
        for (content in current) {
            val size = Exchange.entry(content).let { entry ->
                (entry.stateVector?.length ?: 0) + (entry.update?.sumOf { it.length } ?: 0) + 200L
            }
            if (groups.isEmpty() || chars + size > MAX_REQUEST_CHARS) {
                groups += mutableListOf<NoteContent>()
                chars = 0
            }
            groups.last() += content
            chars += size
        }
        groups.flatMap { send(it, Exchange.MAX_UPDATES, withText) }
    }

    /**
     * One `batch` request, and what to do when the engine refuses it whole
     * (A289): too large, it is halved, down to one note and then fewer of its
     * edits, as the web client does; malformed, each note goes alone, so one
     * bad note never holds the others back. A note refused alone waits for the
     * next pass. Any other failure (offline, 401) stops the exchange.
     */
    private suspend fun send(notes: List<NoteContent>, maxUpdates: Int, withText: Boolean): List<ExchangeResult> {
        val entries = notes.map { Exchange.entry(it, maxUpdates, withText) }
        val reply = try {
            api.batch(entries)
        } catch (error: ApiException) {
            val uploads = entries.singleOrNull()?.update?.size ?: 0
            return when {
                error.code == ApiException.TOO_LARGE && notes.size > 1 ->
                    send(notes.subList(0, notes.size / 2), maxUpdates, withText) +
                        send(notes.subList(notes.size / 2, notes.size), maxUpdates, withText)
                error.code == ApiException.TOO_LARGE && uploads > 1 -> send(notes, uploads / 2, withText)
                error.code == ApiException.INVALID_REQUEST && notes.size > 1 ->
                    notes.flatMap { send(listOf(it), maxUpdates, withText) }
                error.code == ApiException.INVALID_REQUEST || error.code == ApiException.TOO_LARGE ->
                    notes.map { retry(it.noteId) }
                else -> throw error
            }
        }
        val byId = reply.notes.associateBy { it.id }
        val results = notes.mapIndexed { index, sent ->
            val noteReply = byId[sent.noteId]
            val decided = if (noteReply == null) {
                ExchangeResult(sent.noteId, ExchangeResult.Kind.RETRY)
            } else {
                Exchange.decide(sent, entries[index], noteReply)
            }
            val result = decided.copy(
                uploadedPart = decided.confirmPending.isNotEmpty() &&
                    sent.pending.size > decided.confirmPending.size + decided.conflictPending.size,
            )
            result
        }
        // The batch's replies stored together, then told (PEN-299).
        store.saveExchanges(results.filter { it.kind != ExchangeResult.Kind.RETRY || it.conflictPending.isNotEmpty() })
        results.forEach(listener::onExchange)
        return results
    }

    private fun retry(noteId: String): ExchangeResult =
        ExchangeResult(noteId, ExchangeResult.Kind.RETRY).also(listener::onExchange)

    companion object {
        /** Notes per `batch` request (the engine's limit). */
        const val BATCH_NOTES = 50

        /** Batches whose notes are asked for at once. */
        private const val DUE_BATCHES = 10

        /** Batches per pass: 2,000 notes, so a first sync of a large vault spreads over passes. */
        const val MAX_BATCHES = 40

        /** Base64 characters per request: half the engine's 16 MB request limit. */
        const val MAX_REQUEST_CHARS = 8L * 1024 * 1024
    }
}
