package app.penmoss.git

import android.content.Context
import android.content.SharedPreferences
import android.net.Network
import android.os.Build
import androidx.core.content.edit
import androidx.work.WorkInfo
import androidx.work.WorkManager
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.analytics.SettingEvents
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.attempt
import app.penmoss.engine.git.AddResult
import app.penmoss.engine.git.CommitKeyStore
import app.penmoss.engine.git.CommitKeyType
import app.penmoss.engine.git.CommitPurges
import app.penmoss.engine.git.FramePort
import app.penmoss.engine.git.GitEngineStatus
import app.penmoss.engine.git.GitGuard
import app.penmoss.engine.git.GitIdentity
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.engine.git.GitNotebooks
import app.penmoss.engine.git.GitRefusal
import app.penmoss.engine.git.GitRemotes
import app.penmoss.engine.git.OwnerConfirm
import app.penmoss.engine.git.PageGuard
import app.penmoss.engine.git.PendingPurge
import app.penmoss.engine.git.SecretSeal
import app.penmoss.engine.notes.DeepLinks
import app.penmoss.engine.settings.DadJokes
import app.penmoss.engine.settings.NotebookBadge
import app.penmoss.engine.settings.NotebookBadges
import app.penmoss.engine.settings.SettingKeys
import app.penmoss.log.PenmossLog
import app.penmoss.security.SecretBox
import app.penmoss.sync.DeviceConditions
import app.penmoss.ui.note.NoteRef
import app.penmoss.ui.plugins.PluginsBeganOff
import java.io.File
import java.io.OutputStream
import java.time.Duration
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * Git notebooks on this phone (T50 G7, G8; A870–A889): the registry and its checks
 * ([GitNotebooks], with JGit), each open notebook's engine page and its own [NotebookGraph] (its own
 * Room database, its notebook calls through [GitNotebookApi]), the commit check page, and the runs the
 * app and WorkManager make.
 *
 * Focused collaborators own recovery notices and withheld copies ([GitNotebookRecovery]),
 * between-notebooks settings and plugins sync ([GitSettingsInStep]), and commit identity and
 * signing keys ([GitCommitIdentity]).
 */
class GitNotebookHub(
    internal val context: Context,
    /** The app's graph: every notebook's graph is built beside it and shares its settings and errors. */
    internal val main: () -> DeviceGraph,
    box: SecretBox,
    owner: OwnerConfirm,
    /** This phone's git notebook choices: the git identity, the Journal notebook (not secret). */
    private val prefs: SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE),
    /** The pages: WebViews in the app; tests give their own. */
    internal val pages: Pages = Pages.WebViews(context),
    private val scheduler: GitScheduler = GitScheduler.of(context),
    /** This phone's commit-signing key (#172, A921): the Keystore's; tests give a software one. */
    private val signingKeys: CommitKeyStore? = KeystoreCommitKeys(),
    /**
     * Builds a notebook's graph from its local id, notebook id and name; null builds the real
     * one (its database file, its page's notes server). Tests give one in memory and offline.
     */
    internal val makeGraph: ((localId: String, notebookId: String, name: String) -> NotebookGraph)? = null,
) : GitBackgroundHost {
    /** Makes the engine and guard pages: the app's WebViews, or a test's stand-in. */
    fun interface Pages {
        fun open(role: String, onGone: () -> Unit): FramePort

        class WebViews(private val context: Context) : Pages {
            override fun open(role: String, onGone: () -> Unit) = GitPages.open(context, role, onGone)
        }
    }

    /**
     * The hub's own work (syncs it starts, recovery reads): a failure is logged and reported to the
     * app's errors, which feedback's context lists (A791, review A11), and ends no other task.
     */
    internal val io = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { context, error ->
            LOGGED.handleException(context, error)
            runCatching { main().reportUnlessOffline(error) }
        },
    )
    val label: String = deviceLabel(Build.MODEL ?: "")

    /** The token and writer secrets, sealed with a Keystore key of their own (A857). */
    private val seal = object : SecretSeal {
        override fun seal(plain: String): String? =
            runCatching { Base64.getEncoder().encodeToString(box.seal(plain.toByteArray())) }.getOrNull()

        override fun unseal(sealed: String): String? =
            runCatching { String(box.open(Base64.getMimeDecoder().decode(sealed))) }.getOrNull()
    }

    private val guard = HubGuard()

    val notebooks: GitNotebooks = GitNotebooks(
        dir = File(context.filesDir, "git-notebooks"),
        seal = seal,
        owner = owner,
        guard = guard,
        identity = ::identity,
        signingKeys = signingKeys,
        // A notebook on GitHub commits as its account's no-reply address (PEN-399).
        githubAccount = { remote, token ->
            if (token == null || GitRemotes.hostOf(remote)?.lowercase() != "github.com") null
            else main().githubBrowse.account(token)
        },
    )

    private val listed = MutableStateFlow<List<GitNotebookView>>(emptyList())

    /** The notebooks on this phone, as Settings and Home list them. */
    val list: StateFlow<List<GitNotebookView>> = listed.asStateFlow()

    private val listRead = MutableStateFlow(false)

    /** Whether [list] has been read once: until then an empty list says nothing (the first run waits). */
    val loaded: StateFlow<Boolean> = listRead.asStateFlow()

    private val sources = ConcurrentHashMap<String, GitSource>()

    internal val statusMap = MutableStateFlow<Map<String, GitEngineStatus>>(emptyMap())

    /** Each open notebook's sync status, by local id (Settings and Home). */
    val statuses: StateFlow<Map<String, GitEngineStatus>> = statusMap.asStateFlow()

    internal val keptMap = MutableStateFlow<Map<String, Boolean?>>(emptyMap())

    /** Whether each open notebook's store is kept under low storage (`navigator.storage.persist()`, A886). */
    val storageKept: StateFlow<Map<String, Boolean?>> = keptMap.asStateFlow()

    internal val oldCopiesMap = MutableStateFlow<Map<String, GitOldCopies>>(emptyMap())

    /** Room's copies from before each notebook's store was cleared, waiting or kept (A886). */
    val oldCopies: StateFlow<Map<String, GitOldCopies>> = oldCopiesMap.asStateFlow()

    private val recovery = GitNotebookRecovery(prefs, notebooks, io, ::source) { sources[it] }
    private val inStepSync = GitSettingsInStep(prefs, notebooks, list, ::graph)
    private val commitIdentity = GitCommitIdentity(prefs, label, notebooks, signingKeys, ::refreshOffMain)

    /** Notes brought back after Android cleared a notebook's engine store (A886), by local id. */
    val recoveries: StateFlow<Map<String, GitRecoveryNotice>> = recovery.recoveries

    /** Copies withheld from the push (A886), by local id. */
    val withheld: StateFlow<Map<String, List<WithheldView>>> = recovery.withheld

    /** Keep Settings in Step: this phone's choice, off until turned on in All Notebooks. */
    val settingsInStep: StateFlow<Boolean> = inStepSync.settingsInStep

    /** Same Plugins in Every Notebook (PEN-338): this phone's choice, off until turned on in Plugins. */
    val samePlugins: StateFlow<Boolean> = inStepSync.samePlugins

    /** This phone's signing key as last read, so a screen shows it at once; null until [signingKey] has read it. */
    val signingKeyKnown: String? get() = commitIdentity.signingKeyKnown

    /** Each notebook's badge (A1579), by local id. */
    @OptIn(ExperimentalCoroutinesApi::class)
    val badges: Flow<Map<String, NotebookBadge>> by lazy {
        list.flatMapLatest { views ->
            if (views.isEmpty()) flowOf(emptyMap()) else combine(views.map(::badgeOf)) { it.toMap() }
        }.distinctUntilChanged().flowOn(Dispatchers.IO)
    }

    private fun badgeOf(view: GitNotebookView): Flow<Pair<String, NotebookBadge>> {
        val graph = runCatching { graph(view.localId) }.getOrNull()
            ?: return flowOf(view.localId to NotebookBadges.defaultBadge(view.notebookId, view.name))
        return graph.store.settings.observeSettings().map { state ->
            view.localId to NotebookBadges.badgeOf(view.notebookId, view.name, state.settings.values)
        }
    }

    /** The GitHub account whose token the notebook keeps (PEN-311 item 6); null for a typed token or none. */
    fun tokenAccount(localId: String): String? {
        val accounts = main().githubToken
        return accounts.accounts().firstOrNull { account ->
            val token = accounts.tokenFor(account.login)
            token != null && notebooks.tokenIs(localId, token)
        }?.let { it.login ?: "GitHub" }
    }

    fun setBadge(localId: String, key: String, value: JsonElement?) {
        require(key == NotebookBadges.COLOR || key == NotebookBadges.GLYPH) { "not a badge setting: $key" }
        graph(localId).changeSetting(key, value)
    }

    /** The notebook's configured Relay URL origin (`relay.url`), or null (PEN-354). */
    fun relayUrl(localId: String): String? =
        graph(localId).settings.value.settings.relayUrl

    /** Sets or clears a notebook's Relay URL (`relay.url`, PEN-354). */
    fun setRelayUrl(localId: String, value: String?) {
        val normalized = value?.let(DeepLinks::normalizeRelayUrl)
        graph(localId).changeSetting(
            SettingKeys.RELAY_URL,
            normalized?.let { JsonPrimitive(it) },
        )
    }

    // --- recovery & withheld delegation ---

    suspend fun readWithheld(localId: String) = recovery.readWithheld(localId)

    suspend fun saveWithheld(localId: String, out: OutputStream) = recovery.saveWithheld(localId, out)

    suspend fun dropWithheld(localId: String, noteId: String) = recovery.dropWithheld(localId, noteId)

    suspend fun keepWithheld(localId: String, noteId: String) = recovery.keepWithheld(localId, noteId)

    internal fun recovered(localId: String, title: String) = recovery.recovered(localId, title)

    internal fun unrecovered(localId: String, titles: List<String>) = recovery.unrecovered(localId, titles)

    fun dismissRecovery(localId: String) = recovery.dismissRecovery(localId)

    suspend fun saveUnrecovered(localId: String, out: OutputStream) = recovery.saveUnrecovered(localId, out)

    init {
        notebooks.onChange { refresh() }
        io.launch { refresh() }
    }

    /** [refresh] for the suspending changes: the registry and the secrets are read off the main thread (PEN-292). */
    private suspend fun refreshOffMain() = withContext(Dispatchers.IO) { refresh() }

    private fun refresh() {
        val read = runCatching { notebooks.list() }
        listed.value = read.getOrDefault(emptyList())
        listRead.value = true
        // The notebooks this phone had when every plugin began off keep Pages and Excalidraw on.
        val had = read.getOrNull() ?: return
        if (!prefs.getBoolean(PLUGINS_BEGAN_OFF, false)) io.launch { keepPluginsOnceOn(had.map { it.localId }) }
    }

    private suspend fun keepPluginsOnceOn(localIds: List<String>) {
        if (prefs.getBoolean(PLUGINS_BEGAN_OFF, false)) return
        // Dad Jokes stays off where this phone had turned jokes off (PEN-389).
        val jokesOff = attempt { !DadJokes.on(main().store.settingsNow().settings) }.getOrDefault(false)
        for (id in localIds) {
            try {
                val settings = graph(id).store.settings
                val states = settings.pluginStatesNow()
                val kept = PluginsBeganOff.keepOnceOn(states, jokesOff)
                if (kept != states) settings.keepPluginStates(kept)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                PenmossLog.warn("PenmossGit", "Could not keep a notebook's plugins on", error)
            }
        }
        prefs.edit { putBoolean(PLUGINS_BEGAN_OFF, true) }
    }

    // --- commit identity & signing delegation ---

    fun identity(): GitIdentity = commitIdentity.identity()

    fun identitySet(): Pair<String, String> = commitIdentity.identitySet()

    fun setIdentity(name: String, email: String) = commitIdentity.setIdentity(name, email)

    suspend fun setSignCommits(localId: String, on: Boolean) = commitIdentity.setSignCommits(localId, on)

    suspend fun setAuthor(localId: String, name: String?, email: String?): GitNotebookView =
        commitIdentity.setAuthor(localId, name, email)

    suspend fun signingKey(): String? = commitIdentity.signingKey()

    suspend fun newSigningKey(type: CommitKeyType = CommitKeyType.P256) = commitIdentity.newSigningKey(type)

    // --- journal & note lookup ---

    /** The Journal notebook (A827): where Today, This week and captures go on this phone. */
    fun journal(): String? {
        val picked = prefs.getString(JOURNAL, null)
        // From the registry itself: a capture sheet may ask before the list is first read.
        val ids = notebooks.entries().map { it.localId }
        return picked?.takeIf { it in ids } ?: ids.firstOrNull()
    }

    /** The notebook to open [noteId] in, for a `penmoss://note/<id>` link (A1040). */
    suspend fun notebookOfNote(noteId: String): String? {
        val ids = notebooks.entries().map { it.localId }
        return ids.firstOrNull { id -> holds(id, noteId) } ?: journal()
    }

    /** The notebook and note a short reference names (PEN-69, `K7QD-9HTF2CXA`). */
    suspend fun noteOfRef(ref: String): Pair<String, String>? {
        val parts = ref.uppercase().split('-')
        if (parts.size != 2) return null
        val (tag, end) = parts
        val entry = notebooks.entries().firstOrNull { NoteRef.notebookTag(it.notebookId) == tag } ?: return null
        val ids = attempt { idsEndingWith(entry.localId, end) }.getOrDefault(emptyList())
        val id = if (end.length > NoteRef.NOTE_LENGTH) ids.firstOrNull { it == end } else ids.filter { it.length == 26 }.minOrNull()
        return id?.let { entry.localId to it }
    }

    private suspend fun idsEndingWith(localId: String, end: String): List<String> {
        val made = sources[localId]?.madeGraph
        if (made != null) return made.store.editor.idsEndingWith(end)
        if (!context.getDatabasePath(databaseName(localId)).exists()) return emptyList()
        val db = PenmossDatabase.open(context, databaseName(localId))
        try {
            return db.notes().idsEndingWith(end)
        } finally {
            db.close()
        }
    }

    /** Whether the notebook's Room cache has [noteId]: its graph's if made, else its file read once (no page, no sync). */
    private suspend fun holds(localId: String, noteId: String): Boolean = attempt {
        val made = sources[localId]?.madeGraph
        if (made != null) return@attempt made.store.editor.note(noteId) != null
        if (!context.getDatabasePath(databaseName(localId)).exists()) return@attempt false
        val db = PenmossDatabase.open(context, databaseName(localId))
        try {
            db.notes().note(noteId) != null
        } finally {
            db.close()
        }
    }.getOrDefault(false)

    /** The Journal notebook as the person picked it: a git notebook's id, or null (never picked). */
    fun journalPicked(): String? = prefs.getString(JOURNAL, null)

    fun setJournal(localId: String) {
        prefs.edit { putString(JOURNAL, localId) }
        journalPicks.value = localId
    }

    private val journalPicks = MutableStateFlow(prefs.getString(JOURNAL, null))

    /** The Journal notebook as picked, as it changes: the device's settings are read again (A1014). */
    val journalPick: StateFlow<String?> = journalPicks.asStateFlow()

    // --- Between Notebooks delegation ---

    fun setSettingsInStep(on: Boolean) = inStepSync.setSettingsInStep(on)

    fun setSamePlugins(on: Boolean) = inStepSync.setSamePlugins(on)

    fun pluginsChanged() = inStepSync.pluginsChanged()

    suspend fun copyPlugins(from: NotebookGraph, to: NotebookGraph): List<String> = inStepSync.copyPlugins(from, to)

    suspend fun keepPluginsSame(primary: NotebookGraph) = inStepSync.keepPluginsSame(primary)

    suspend fun copySettings(from: String, to: String?): Int = inStepSync.copySettings(from, to)

    suspend fun keepInStep(primary: NotebookGraph) = inStepSync.keepInStep(primary)

    /** How many notes the notebook has on this phone (its page's Notes row); null before its notes are read. */
    suspend fun noteCount(localId: String): Int? = withContext(Dispatchers.IO) {
        attempt {
            val made = sources[localId]?.madeGraph
            if (made != null) return@attempt made.store.editor.noteCount()
            if (!context.getDatabasePath(databaseName(localId)).exists()) return@attempt null
            val db = PenmossDatabase.open(context, databaseName(localId))
            try {
                db.notes().liveCount()
            } finally {
                db.close()
            }
        }.getOrNull()
    }

    // --- the registry, through GitNotebooks' checks ---

    suspend fun add(remote: String, branch: String?, dir: String?, name: String?, token: String?): AddResult {
        val result = notebooks.add(remote, branch, dir, name, token)
        refreshOffMain()
        if (result is AddResult.Added) {
            io.launch { source(result.notebook.localId).syncNow() }
            scheduleWork()
        }
        return result
    }

    /** The sample notes the first run's new notebook starts with (PEN-211). */
    suspend fun sampleNotes(localId: String): String? = graph(localId).api.sampleNotes()

    /** Remove (A856): the owner check names how many changes are lost; the clone, store, database and secrets go. */
    suspend fun remove(localId: String) {
        val source = sources[localId]
        val notebookId = notebooks.remove(localId, source?.unpushed(), source?.oldCopyCount() ?: 0)
        (sources.remove(localId) ?: GitSource(this, localId)).close(notebookId)
        statusMap.update { it - localId }
        recovery.clear(localId)
        oldCopiesMap.update { it - localId }
        keptMap.update { it - localId }
        refreshOffMain()
        scheduleWork()
        if (prefs.getString(JOURNAL, null) == localId) prefs.edit { remove(JOURNAL) }
    }

    /** What Remove would lose (A856, A913): the engine's changes and Room's; null while unknown. */
    suspend fun unpushed(localId: String): Int? = sources[localId]?.unpushed()

    /** The notebook's sync now: git, then its notes into Room. */
    suspend fun syncNow(localId: String): GitEngineStatus = source(localId).syncNow()

    suspend fun purgesToConfirm(localId: String): List<PendingPurge> = notebooks.purgesToConfirm(localId)

    /** Confirm Delete for good again (only notes confirmed here once; A855), then sync. */
    suspend fun confirmPurgesAgain(localId: String, ids: List<String>) {
        notebooks.confirmPurgesAgain(localId, ids)
        io.launch { source(localId).syncNow() }
    }

    /** Delete for good of a note never confirmed on this phone (A855, A913). */
    suspend fun confirmPurge(localId: String, noteId: String) {
        notebooks.confirmPurge(localId, noteId)
        io.launch { source(localId).syncNow() }
    }

    /** Keep note (A855): a Delete for good nobody confirmed here, taken back before it lands. */
    suspend fun keepNote(localId: String, noteId: String, keep: Boolean = true): String? {
        if (keep && notebooks.purgesToConfirm(localId, listOf(noteId)).none { it.id == noteId }) {
            return "This note is already deleted for good in the repository, so Keep note did nothing."
        }
        source(localId).engine().keep(noteId, keep)
        io.launch { source(localId).syncNow() }
        return null
    }

    /** Settings → cadence and Wi-Fi only; the open page follows at once. */
    suspend fun update(localId: String, pushDelayS: Int? = null, pullEveryMin: Int? = null, wifiOnly: Boolean? = null) {
        val view = notebooks.update(localId, pushDelayS, pullEveryMin, wifiOnly)
        pushDelayS?.let { SettingEvents.recordValue("git.pushAfter", it) }
        pullEveryMin?.let { SettingEvents.recordValue("git.pullEvery", it) }
        wifiOnly?.let { SettingEvents.recordValue("git.wifiOnly", it) }
        sources[localId]?.opened()?.setCadence(view.pushDelayS, view.pullEveryMin)
        scheduleWork()
    }

    /** One notebook's source: made on first use, kept while the process lives. */
    fun source(localId: String): GitSource {
        if (notebooks.entry(localId) == null) throw GitRefusal("not_found", "No such git notebook.")
        return sources.getOrPut(localId) { GitSource(this, localId) }
    }

    /** The graph of a notebook, for its screens and captures. */
    fun graph(localId: String): NotebookGraph = source(localId).graph

    /** Whether the notebook's page is open now (Settings shows its status only then). */
    fun opened(localId: String): GitSource? = sources[localId]

    /** The git notebooks' graphs made in this process (their screens, outboxes and stores). */
    fun madeGraphs(): List<NotebookGraph> = sources.values.mapNotNull { it.madeGraph }

    // --- runs ---

    /** A background run (G8, A881): each notebook in turn, bounded; Wi-Fi only ones are skipped on a metered network. */
    suspend fun background(metered: Boolean, budgetMs: Long): List<Pair<String, String>> {
        val outcomes = mutableListOf<Pair<String, String>>()
        val started = System.currentTimeMillis()
        for (entry in notebooks.entries()) {
            val left = budgetMs - (System.currentTimeMillis() - started)
            if (left < 20_000) {
                outcomes += entry.localId to "deferred"
                continue
            }
            if (entry.wifiOnly && metered) {
                outcomes += entry.localId to "wifi-only"
                continue
            }
            val outcome = attempt { source(entry.localId).background(metered, minOf(left - 10_000, BACKGROUND_SYNC_MS)) }
                .getOrElse { "failed: ${it.message}" }
            outcomes += entry.localId to outcome
        }
        prefs.edit { putLong(LAST_RUN, System.currentTimeMillis()) }
        return outcomes
    }

    /** The periodic run while there are notebooks (A881), off the main thread. */
    fun scheduleWork() {
        io.launch {
            val entries = notebooks.entries()
            // A phone that never had a git notebook never touches WorkManager for them.
            if (entries.isEmpty() && !prefs.getBoolean(SCHEDULED, false)) return@launch
            runCatching { scheduler.schedule(entries, Duration.ofMinutes(backgroundEveryMin().toLong())) }
            prefs.edit { putBoolean(SCHEDULED, entries.isNotEmpty()) }
        }
    }

    override fun conditions(network: Network?) = DeviceConditions.read(context, network)

    override suspend fun run(metered: Boolean, budgetMs: Long) = background(metered, budgetMs)

    override fun any(): Boolean = notebooks.entries().isNotEmpty()

    /** When the next periodic run may come, for Settings (G8): WorkManager's own estimate. */
    fun nextRun(): Long? = runCatching {
        WorkManager.getInstance(context).getWorkInfosForUniqueWork(GitScheduler.PERIODIC).get()
            .firstOrNull { it.state == WorkInfo.State.ENQUEUED }?.nextScheduleTimeMillis?.takeIf { it in 1 until Long.MAX_VALUE }
    }.getOrNull()

    /** How often notebooks sync while the app is closed, in minutes (PEN-311 item 2): 15 until chosen. */
    fun backgroundEveryMin(): Int =
        prefs.getInt(BACKGROUND_EVERY, GitScheduler.EVERY_MIN.first()).takeIf { it in GitScheduler.EVERY_MIN } ?: GitScheduler.EVERY_MIN.first()

    /** Settings → Notebooks → Background Sync: the period, kept on this phone, the run moved to it. */
    fun setBackgroundEveryMin(minutes: Int) {
        require(minutes in GitScheduler.EVERY_MIN) { "not a background period: $minutes" }
        prefs.edit { putInt(BACKGROUND_EVERY, minutes) }
        scheduleWork()
    }

    /** When the last background run ended, for Settings (G8). */
    fun lastBackgroundRun(): Long? = prefs.getLong(LAST_RUN, 0).takeIf { it > 0 }

    /** The app left the screen: one short sync of what waits (A825), and a run soon if more waits. */
    fun leftScreen() {
        io.launch {
            var waiting = false
            for (source in sources.values) {
                attempt { source.opened()?.let { it.setFront(false); it.close(leaving = true) } }
                if (attempt { source.pending().isNotEmpty() }.getOrDefault(false)) waiting = true
            }
            if (waiting) scheduler.pushSoon()
        }
    }

    /** Something was stored for a notebook (a capture): a run soon, even if the app closes now. */
    fun storedForLater() = scheduler.pushSoon()

    /** The commit check page (A876), made again when its renderer goes. */
    private inner class HubGuard : GitGuard {
        private val lock = Mutex()
        private var current: PageGuard? = null

        private suspend fun guard(): PageGuard = lock.withLock {
            current?.let { return@withLock it }
            lateinit var made: PageGuard
            val port = pages.open("guard") {
                made.closed("The commit check stopped")
                current = null
            }
            made = PageGuard(port, io) { notebooks }
            current = made
            made
        }

        override suspend fun commitPurges(localId: String, root: String, head: String?, changes: Map<String, ByteArray?>): CommitPurges =
            guard().commitPurges(localId, root, head, changes)

        override suspend fun purgedAt(localId: String, root: String, head: String?): Set<String> = guard().purgedAt(localId, root, head)

        override suspend fun titles(localId: String, root: String, head: String?, ids: List<String>): Map<String, String> =
            guard().titles(localId, root, head, ids)
    }

    companion object {
        /** Logs what a coroutine of the hub's threw, instead of ending the app. */
        val LOGGED = CoroutineExceptionHandler { _, error ->
            PenmossLog.warn("PenmossGit", "A git notebook task failed", error)
        }

        const val PREFS = "penmoss.git"
        private const val JOURNAL = "journalNotebook"
        private const val LAST_RUN = "background.lastRun"
        private const val SCHEDULED = "background.scheduled"
        private const val BACKGROUND_EVERY = "background.everyMin"

        /** Set once the notebooks here kept Pages and Excalidraw on when every plugin began off. */
        private const val PLUGINS_BEGAN_OFF = "plugins.beganOff"

        /** A background run's git sync, per notebook: the page's own limit in front (A859). */
        const val BACKGROUND_SYNC_MS = 90_000L

        fun databaseName(localId: String) = "git-$localId.db"

        /** What a commit's writer and the notebook's page call this phone: `Penmoss for Android (<model>)`. */
        fun deviceLabel(model: String): String {
            val name = model.trim()
            return if (name.isEmpty()) "Penmoss for Android" else "Penmoss for Android ($name)".take(80)
        }

        /** Whether this phone has held a git notebook (its registry exists). */
        fun anyEver(context: Context): Boolean = File(context.filesDir, "git-notebooks/git-notebooks.json").exists()
    }
}
