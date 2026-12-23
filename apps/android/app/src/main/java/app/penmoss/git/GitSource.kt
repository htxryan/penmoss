package app.penmoss.git

import app.penmoss.NotebookGraph
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.attempt
import app.penmoss.engine.git.FramePort
import app.penmoss.engine.git.GitEngine
import app.penmoss.engine.git.GitEngineStatus
import app.penmoss.engine.git.GitNotebookApi
import app.penmoss.engine.git.GitRecovery
import app.penmoss.engine.git.GitRefusal
import app.penmoss.engine.git.OwnerAsks
import app.penmoss.engine.sync.SyncEngine
import app.penmoss.log.PenmossLog
import app.penmoss.sync.PassOutcome
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/**
 * One git notebook on this phone: its engine page (made again if its renderer goes), its own
 * graph and Room database, and its status.
 */
class GitSource internal constructor(private val hub: GitNotebookHub, val localId: String) {
    private val lock = Mutex()
    @Volatile
    private var current: Pair<GitEngine, FramePort>? = null
    private val shown = MutableStateFlow(GitEngineStatus())
    private val asks = OwnerAsks()
    @Volatile
    private var made: NotebookGraph? = null

    /** Room still holds copies from before the page's epoch (A886): tried again after each sync. */
    @Volatile
    private var recoveryDue = false

    /** Bringing back what Android cleared (A886): after the open, in the background, never holding it up. */
    private val recovery = GitRecovery.Runner(
        hub.io,
        pass = {
            opened()?.let { engine ->
                try {
                    GitRecovery(engine, RoomOldCopies(graph.database), log = { PenmossLog.warn("PenmossGit", it) })
                        .run { note -> hub.recovered(localId, note.title) }
                        .also { pass -> if (pass == null || !pass.later) recoveryDue = false }
                } finally {
                    // What waits, said in Settings, never held silently.
                    runCatching { countOldCopies(engine) }
                }
            }
        },
        onPass = { pass -> if (!pass.later) hub.unrecovered(localId, pass.unrecovered.map { it.title }) },
        log = { PenmossLog.warn("PenmossGit", it) },
    )

    /** The page's sync status, through page restarts. */
    val status: StateFlow<GitEngineStatus> = shown.asStateFlow()

    /** Its graph if made already; null makes nothing. */
    val madeGraph: NotebookGraph? get() = made

    /** The notebook's own graph: its Room database, its engine, its sync loop. */
    val graph: NotebookGraph
        get() = made ?: synchronized(this) {
            made ?: run {
                val entry = hub.notebooks.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
                (
                    hub.makeGraph?.invoke(localId, entry.notebookId, entry.name) ?: run {
                        val api = GitNotebookApi(asks) { engine() }
                        NotebookGraph(hub.context, hub.main(), PenmossDatabase.open(hub.context, GitNotebookHub.databaseName(localId)), localId, entry.notebookId, entry.name, api, salt = { hub.notebooks.salt(localId) })
                    }
                ).also { graph ->
                        graph.sync.start()
                        made = graph
                        // A notebook added before its salt was kept reads it once, ahead of Today.
                        if (entry.salt == null) hub.io.launch { attempt { hub.notebooks.salt(localId) } }
                    }
            }
        }

    /** A page: made on the main thread by [GitPages.open] itself, so callable from any thread. */
    private fun page(onGone: () -> Unit) = hub.pages.open("engine", onGone)

    /** The engine page, opened: made now if there is none, or its renderer went. */
    suspend fun engine(): GitEngine = lock.withLock {
        current?.let { return@withLock it.first }
        val entry = hub.notebooks.entry(localId) ?: throw GitRefusal("not_found", "No such git notebook.")
        lateinit var engine: GitEngine
        val port = page {
            engine.closed("The notebook's page stopped")
            current = null
        }
        engine = GitEngine(localId, port, hub.notebooks, hub.io, asks, withheld = RoomOldCopies(graph.database), ai = hub.main().aiDescriptions)
        engine.onChanged = { made?.sync?.requestSync() }
        hub.io.launch {
            var phase: String? = null
            engine.status.collect { status ->
                shown.value = status
                hub.statusMap.update { it + (localId to status) }
                // A sync landed: git's notes and Delete for good marks are known (A886).
                if (recoveryDue && status.phase == "synced") recovery.soon()
                // A sync may have withheld a copy (A886): Settings and Sync say so at once.
                if (status.phase != phase && status.phase != "syncing") attempt { hub.readWithheld(localId) }
                phase = status.phase
            }
        }
        // Android may have cleared the page's store (A886): the page holds Room's notes of
        // another epoch than its own, so Room keeps them until they have been tried.
        val epochs = attempt { RoomOldCopies(graph.database).epochs() }.getOrDefault(emptyList())
        try {
            engine.open(entry, hub.label, front = false, roomEpochs = epochs)
            hub.keptMap.update { it + (localId to engine.persisted) }
        } catch (error: Exception) {
            attempt { port.close() }
            throw error
        }
        current = engine to port
        recoveryDue = true
        recovery.soon()
        hub.io.launch { hub.readWithheld(localId) }
        engine
    }

    fun opened(): GitEngine? = current?.first

    private suspend fun countOldCopies(engine: GitEngine) {
        val epoch = engine.epoch ?: return
        val room = RoomOldCopies(graph.database)
        val counts = room.counts(epoch).let { (waiting, kept) -> GitOldCopies(waiting, kept, room.withheldCount()) }
        hub.oldCopiesMap.update { if (counts.total == 0) it - localId else it + (localId to counts) }
    }

    /** Room's old copies Remove would lose (A886): waiting for a sync, or kept. */
    suspend fun oldCopyCount(): Int {
        val engine = opened() ?: return hub.oldCopiesMap.value[localId]?.total ?: 0
        return attempt { countOldCopies(engine); hub.oldCopiesMap.value[localId]?.total ?: 0 }.getOrDefault(hub.oldCopiesMap.value[localId]?.total ?: 0)
    }

    suspend fun pending(): List<String> = opened()?.pending().orEmpty()

    /**
     * How many changes Remove would lose (A856): known only while its page and screens are
     * open (the engine's and Room's own); null otherwise, and the words say changes may be lost.
     */
    suspend fun unpushed(): Int? {
        val engine = opened() ?: return null
        val graph = made ?: return null
        val inEngine = attempt { withTimeoutOrNull(5_000) { engine.pending().size } }.getOrNull() ?: return null
        val inRoom = attempt { graph.store.editor.unsentCount() }.getOrNull() ?: return null
        return inEngine + inRoom
    }

    /**
     * In front (its activity resumed): pull now and on its interval; Room every minute. Out
     * of front, what waits is pushed; [leaving] (the screen finishing) may stop a push still
     * running at the time limit, a plain pause never (#174 delta review).
     */
    suspend fun front(value: Boolean, leaving: Boolean = false) {
        graph.sync.setForeground(value)
        engine().setFront(value)
        if (!value) attempt { engine().close(leaving) }
    }

    suspend fun syncNow(): GitEngineStatus {
        graph.sync.syncNow()
        val status = engine().sync()
        graph.sync.syncNow()
        return status
    }

    suspend fun background(metered: Boolean, limitMs: Long): String {
        val batches = if (metered) 2 else SyncEngine.MAX_BATCHES
        val first = graph.sync.backgroundPass(prefetch = !metered, maxBatches = batches)
        val status = engine().sync(limitMs, background = true)
        val second = graph.sync.backgroundPass(prefetch = !metered, maxBatches = batches)
        val room = if (first == PassOutcome.FAILED || second == PassOutcome.FAILED) "room failed" else null
        return listOfNotNull(status.phase, status.code, room).joinToString(" ")
    }

    /** Removed: the page's store, the database and the notebook's preferences go. */
    internal suspend fun close(notebookId: String) {
        val held = current
        current = null
        val (engine, port) = held ?: run {
            // No page open: one without a notebook, only to delete its store.
            val bare = page {}
            GitEngine(localId, bare, hub.notebooks, hub.io, asks) to bare
        }
        // The page's store goes on its own time: the notebook is gone from the phone already.
        hub.io.launch {
            if (held != null) attempt { withTimeoutOrNull(5_000) { engine.stop() } }
            attempt { withTimeoutOrNull(15_000) { engine.forget(notebookId) } }
            attempt { port.close() }
        }
        made?.let { graph ->
            attempt { withTimeoutOrNull(10_000) { graph.sync.quiesce() } }
            attempt { graph.database.close() }
        }
        made = null
        hub.context.deleteDatabase(GitNotebookHub.databaseName(localId))
        for (name in NotebookGraph.gitPrefs(localId)) hub.context.deleteSharedPreferences(name)
    }
}
