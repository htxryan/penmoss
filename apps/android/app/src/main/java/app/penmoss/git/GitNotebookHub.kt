package app.penmoss.git

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import androidx.core.content.edit
import app.penmoss.NotebookGraph
import app.penmoss.data.PenmossDatabase
import app.penmoss.engine.git.AddResult
import app.penmoss.engine.git.CommitPurges
import app.penmoss.engine.git.GitEngineStatus
import app.penmoss.engine.git.GitGuard
import app.penmoss.engine.git.GitIdentity
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.engine.git.GitNotebooks
import app.penmoss.engine.git.GitRecovery
import app.penmoss.engine.git.GitRefusal
import app.penmoss.engine.git.OwnerConfirm
import app.penmoss.engine.git.PageGuard
import app.penmoss.engine.git.PendingPurge
import app.penmoss.engine.git.SecretSeal
import app.penmoss.engine.settings.NotebookBadge
import app.penmoss.engine.settings.NotebookBadges
import app.penmoss.security.SecretBox
import java.io.File
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * Git notebooks on this phone (T50 G7, G8; A870–A889): the registry and its checks
 * ([GitNotebooks], with JGit), each open notebook's engine page and its own [NotebookGraph] (its own
 * Room database, its notebook calls through [GitNotebookApi]), the commit check page, and the runs the
 * app and WorkManager make.
 *
 * The page is trusted with nothing the app checks: git calls go through [GitNotebooks.op], the
 * owner checks are Kotlin's words through [OwnerConfirm] (BiometricPrompt, device credential
 * allowed), and a page may ask for one only while the app's own request for it runs (A877).
 */
class GitNotebookHub(
    internal val context: Context,
    /** The app's graph: every notebook's graph is built beside it and shares its settings and errors. */
    internal val main: () -> app.penmoss.DeviceGraph,
    box: SecretBox,
    owner: OwnerConfirm,
    /** This phone's git notebook choices: the git identity, the Journal notebook (not secret). */
    private val prefs: SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE),
    /** The pages: WebViews in the app; tests give their own. */
    internal val pages: Pages = Pages.WebViews(context),
    private val scheduler: GitScheduler = GitScheduler.of(context),
    /** This phone's commit-signing key (#172, A921): the Keystore's; tests give a software one. */
    private val signingKeys: app.penmoss.engine.git.CommitKeyStore? = KeystoreCommitKeys(),
    /**
     * Builds a notebook's graph from its local id, notebook id and name; null builds the real
     * one (its database file, its page's notes server). Tests give one in memory and offline.
     */
    internal val makeGraph: ((localId: String, notebookId: String, name: String) -> NotebookGraph)? = null,
) : GitBackgroundHost {
    /** Makes the engine and guard pages: the app's WebViews, or a test's stand-in. */
    fun interface Pages {
        fun open(role: String, onGone: () -> Unit): app.penmoss.engine.git.FramePort

        class WebViews(private val context: Context) : Pages {
            override fun open(role: String, onGone: () -> Unit) = GitPages.open(context, role, onGone)
        }
    }

    /**
     * The hub's work and its pages' calls. A failure in one (a page gone mid-answer, a sync that
     * threw) is logged and stays there: the supervisor keeps the others, and the handler keeps it
     * from the thread's uncaught handler, which would end the app.
     */
    /**
     * The hub's own work (syncs it starts, recovery reads): a failure is logged and reported to the
     * app's errors, which feedback's context lists (A791, review A11), and ends no other task.
     */
    internal val io = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + kotlinx.coroutines.CoroutineExceptionHandler { context, error ->
            LOGGED.handleException(context, error)
            runCatching { main().reportUnlessOffline(error) }
        },
    )
    val label: String = deviceLabel(Build.MODEL ?: "")

    /** The token and writer secrets, sealed with a Keystore key of their own (A857). */
    private val seal = object : SecretSeal {
        override fun seal(plain: String): String? = runCatching { Base64.getEncoder().encodeToString(box.seal(plain.toByteArray())) }.getOrNull()

        override fun unseal(sealed: String): String? = runCatching { String(box.open(Base64.getMimeDecoder().decode(sealed))) }.getOrNull()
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
            if (token == null || app.penmoss.engine.git.GitRemotes.hostOf(remote)?.lowercase() != "github.com") null
            else main().githubBrowse.account(token)
        },
    )

    private val listed = MutableStateFlow<List<GitNotebookView>>(emptyList())

    /** The notebooks on this phone, as Settings and Home list them. */
    val list: StateFlow<List<GitNotebookView>> = listed.asStateFlow()

    private val listRead = MutableStateFlow(false)

    /** Whether [list] has been read once: until then an empty list says nothing (the first run waits). */
    val loaded: StateFlow<Boolean> = listRead.asStateFlow()

    /**
     * Each notebook's badge (A1579), by local id: from its own settings as its store holds them
     * (the last pass's, with changes made here laid over them) and its name, as the Mac's. Reading
     * them makes the notebook's graph (its database and an idle sync loop, never its page).
     */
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

    /**
     * Changes a notebook's badge (A1579): [key] is `badge.color` or `badge.glyph`, a null value
     * back to its default. Its own setting, sent by its next pass, which runs now if anything
     * watches the notebook (its page in Settings does).
     */
    /**
     * The GitHub account whose token the notebook keeps (PEN-311 item 6): the one it was added
     * with, so its Git tab names it, not a typed token. Null for a typed token or none.
     */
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
        val normalized = value?.let(app.penmoss.engine.notes.DeepLinks::normalizeRelayUrl)
        graph(localId).changeSetting(
            app.penmoss.engine.settings.SettingKeys.RELAY_URL,
            normalized?.let { kotlinx.serialization.json.JsonPrimitive(it) },
        )
    }

    private val sources = ConcurrentHashMap<String, GitSource>()

    internal val statusMap = MutableStateFlow<Map<String, GitEngineStatus>>(emptyMap())

    /** Each open notebook's sync status, by local id (Settings and Home). */
    val statuses: StateFlow<Map<String, GitEngineStatus>> = statusMap.asStateFlow()

    private val recoveryMap = MutableStateFlow(readRecoveries())

    /**
     * Notes brought back after Android cleared a notebook's engine store (A886), by local id,
     * until the person dismisses the notice: Settings and the notebook's Sync say so.
     */
    val recoveries: StateFlow<Map<String, GitRecoveryNotice>> = recoveryMap.asStateFlow()

    internal val keptMap = MutableStateFlow<Map<String, Boolean?>>(emptyMap())

    /** Whether each open notebook's store is kept under low storage (`navigator.storage.persist()`, A886). */
    val storageKept: StateFlow<Map<String, Boolean?>> = keptMap.asStateFlow()

    internal val oldCopiesMap = MutableStateFlow<Map<String, GitOldCopies>>(emptyMap())

    /** Room's copies from before each notebook's store was cleared, waiting or kept (A886). */
    val oldCopies: StateFlow<Map<String, GitOldCopies>> = oldCopiesMap.asStateFlow()

    private val withheldMap = MutableStateFlow<Map<String, List<WithheldView>>>(emptyMap())

    /**
     * Copies withheld from the push (A886), by local id: brought back, their original then deleted
     * for good on another device. Kept on this phone only until the person saves their text,
     * deletes them for good or keeps and syncs them (Settings and the notebook's Sync).
     */
    val withheld: StateFlow<Map<String, List<WithheldView>>> = withheldMap.asStateFlow()

    /** Reads the withheld copies of [localId] again, for Settings and Sync. */
    suspend fun readWithheld(localId: String) {
        val source = sources[localId] ?: return
        val copies = runCatching { RoomOldCopies(source.graph.database).withheld() }.getOrNull() ?: return
        val views = copies.map { WithheldView(it.noteId, it.title) }
        withheldMap.update { if (views.isEmpty()) it - localId else it + (localId to views) }
    }

    private suspend fun withheldCopy(localId: String, noteId: String): Pair<GitSource, app.penmoss.engine.git.WithheldCopy> {
        val source = source(localId)
        val copy = RoomOldCopies(source.graph.database).withheld().firstOrNull { it.noteId == noteId }
            ?: throw GitRefusal("not_found", "That copy is no longer kept on this phone.")
        return source to copy
    }

    /** Save their text (A886): every withheld copy, what was typed on it included, as markdown into [out]. */
    suspend fun saveWithheld(localId: String, out: java.io.OutputStream) {
        val source = source(localId)
        val engine = source.engine()
        val copies = RoomOldCopies(source.graph.database).withheld()
        out.write(GitRecovery(engine, RoomOldCopies(source.graph.database)).exportWithheld(copies).toByteArray(Charsets.UTF_8))
    }

    /**
     * Delete for good of a withheld copy (A886): the owner check names it; then it is gone from the
     * phone. It was never pushed, so nothing goes to git.
     */
    suspend fun dropWithheld(localId: String, noteId: String) {
        val (source, copy) = withheldCopy(localId, noteId)
        notebooks.confirmDropCopy(localId, noteId, copy.title)
        RoomOldCopies(source.graph.database).drop(noteId)
        runCatching { source.opened()?.forgetCopy(noteId) }
        readWithheld(localId)
    }

    /**
     * Keep and sync (A886): the owner check names the copy; then it goes back in the notebook with
     * everything typed on it, and the next sync pushes it as a new note, which the commit check
     * lets through for that copy only.
     */
    suspend fun keepWithheld(localId: String, noteId: String) {
        val (source, copy) = withheldCopy(localId, noteId)
        notebooks.confirmKeepCopy(localId, noteId, copy.title)
        source.engine().keepCopy(copy)
        // The page has it whole now: Room's rows of it go, and Room lists it afresh.
        RoomOldCopies(source.graph.database).drop(noteId)
        readWithheld(localId)
        io.launch { source.syncNow() }
    }

    private fun readRecoveries(): Map<String, GitRecoveryNotice> =
        prefs.all.filterKeys { it.startsWith(RECOVERED) }.mapNotNull { (key, value) ->
            val notice = (value as? String)?.let { runCatching { GitRecoveryNotice.decode(it) }.getOrNull() } ?: return@mapNotNull null
            key.removePrefix(RECOVERED) to notice
        }.toMap()

    private fun notice(localId: String, change: (GitRecoveryNotice) -> GitRecoveryNotice?) {
        synchronized(recoveryMap) {
            val next = change(recoveryMap.value[localId] ?: GitRecoveryNotice(System.currentTimeMillis(), emptyList()))
            if (next == null || (next.titles.isEmpty() && next.unrecovered.isEmpty())) {
                prefs.edit { remove(RECOVERED + localId) }
                recoveryMap.update { it - localId }
            } else {
                prefs.edit { putString(RECOVERED + localId, next.encode()) }
                recoveryMap.update { it + (localId to next) }
            }
        }
    }

    /** One more note brought back (A886), kept with the notebook's notice. */
    internal fun recovered(localId: String, title: String) = notice(localId) { it.copy(titles = it.titles + title, quiet = false) }

    /** The copies a pass could not bring back (A886): the notice names them, again if they changed. */
    internal fun unrecovered(localId: String, titles: List<String>) = notice(localId) {
        if (it.unrecovered == titles) it else it.copy(unrecovered = titles, quiet = false)
    }

    /** The person read the notice: copies still kept stay named, quietly, until something changes. */
    fun dismissRecovery(localId: String) = notice(localId) { if (it.unrecovered.isEmpty()) null else it.copy(titles = emptyList(), quiet = true) }

    /**
     * Save their text (A886): what can be read of each of Room's old copies, waiting for a sync or
     * kept after they could not be brought back, as markdown into [out]. The copies stay in Room.
     */
    suspend fun saveUnrecovered(localId: String, out: java.io.OutputStream) {
        val source = source(localId)
        val engine = source.engine()
        val copies = RoomOldCopies(source.graph.database)
        val old = copies.before(engine.epoch ?: throw GitRefusal("not_open", "The notebook is not open."))
        val recovery = GitRecovery(engine, copies)
        out.write(recovery.export(old).toByteArray(Charsets.UTF_8))
        // And the copies kept on this phone only (A886): Remove loses them too.
        val withheld = copies.withheld()
        if (withheld.isNotEmpty()) out.write(("\n" + recovery.exportWithheld(withheld)).toByteArray(Charsets.UTF_8))
    }

    init {
        notebooks.onChange { refresh() }
        io.launch { refresh() }
    }

    /** [refresh] for the suspending changes: the registry and the secrets are read off the main thread (PEN-292). */
    private suspend fun refreshOffMain() = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { refresh() }

    private fun refresh() {
        val read = runCatching { notebooks.list() }
        listed.value = read.getOrDefault(emptyList())
        listRead.value = true
        // The notebooks this phone had when every plugin began off keep Pages and Excalidraw on.
        val had = read.getOrNull() ?: return
        if (!prefs.getBoolean(PLUGINS_BEGAN_OFF, false)) io.launch { keepPluginsOnceOn(had.map { it.localId }) }
    }

    /**
     * Once, on the first list after every plugin began off (Ryan's answer, 18 Dec 2026): each
     * notebook here keeps Pages and Excalidraw on, as they were ([PluginsBeganOff]). Notebooks added
     * since start with every plugin off.
     */
    private suspend fun keepPluginsOnceOn(localIds: List<String>) {
        if (prefs.getBoolean(PLUGINS_BEGAN_OFF, false)) return
        // Dad Jokes stays off where this phone had turned jokes off (PEN-389).
        val jokesOff = runCatching { !app.penmoss.engine.settings.DadJokes.on(main().store.settingsNow().settings) }.getOrDefault(false)
        for (id in localIds) {
            try {
                val settings = graph(id).store.settings
                val states = settings.pluginStatesNow()
                val kept = app.penmoss.ui.plugins.PluginsBeganOff.keepOnceOn(states, jokesOff)
                if (kept != states) settings.keepPluginStates(kept)
            } catch (error: kotlinx.coroutines.CancellationException) {
                throw error
            } catch (error: Throwable) {
                app.penmoss.log.PenmossLog.warn("PenmossGit", "Could not keep a notebook's plugins on", error)
            }
        }
        prefs.edit { putBoolean(PLUGINS_BEGAN_OFF, true) }
    }

    // --- this phone's choices ---

    /** Who commits from this phone (A825): Settings → Git notebooks, or the device's name. */
    fun identity(): GitIdentity {
        val name = prefs.getString(NAME, null)?.trim().orEmpty()
        val email = prefs.getString(EMAIL, null)?.trim().orEmpty()
        return if (name.isNotEmpty() && email.isNotEmpty()) GitIdentity(name, email) else GitIdentity.fallback(label)
    }

    fun identitySet(): Pair<String, String> = prefs.getString(NAME, "").orEmpty() to prefs.getString(EMAIL, "").orEmpty()

    fun setIdentity(name: String, email: String) {
        val cleanName = name.trim().take(200)
        val cleanEmail = email.trim().take(200)
        require(cleanEmail.isEmpty() || EMAIL_SHAPE.matches(cleanEmail)) { "That is not an email address git takes." }
        require(cleanName.none { it.isISOControl() || it == '<' || it == '>' }) { "A name can't hold < or >." }
        prefs.edit {
            putString(NAME, cleanName)
            putString(EMAIL, cleanEmail)
        }
    }

    /**
     * The Journal notebook (A827): where Today, This week and captures go on this phone. The one
     * the person picked, else the first git notebook; null with none (A1040). A pick of the
     * personal notes, kept from before T59, counts as no pick.
     */
    fun journal(): String? {
        val picked = prefs.getString(JOURNAL, null)
        // From the registry itself: a capture sheet may ask before the list is first read.
        val ids = notebooks.entries().map { it.localId }
        return picked?.takeIf { it in ids } ?: ids.firstOrNull()
    }

    /**
     * The notebook to open [noteId] in, for a `penmoss://note/<id>` link (A1040): the one whose
     * notes include it, else the Journal notebook; null with no notebook.
     */
    suspend fun notebookOfNote(noteId: String): String? {
        val ids = notebooks.entries().map { it.localId }
        return ids.firstOrNull { id -> holds(id, noteId) } ?: journal()
    }

    /**
     * The notebook and note a short reference names (PEN-69, `K7QD-9HTF2CXA` from a
     * `penmoss://note/…` link): the notebook whose id's 4 characters it starts with, and of its notes
     * the one whose id it ends with (the oldest, as `NoteRef` names them). Null when this phone
     * holds no such note.
     */
    suspend fun noteOfRef(ref: String): Pair<String, String>? {
        val parts = ref.uppercase().split('-')
        if (parts.size != 2) return null
        val (tag, end) = parts
        val entry = notebooks.entries().firstOrNull { app.penmoss.ui.note.NoteRef.notebookTag(it.notebookId) == tag } ?: return null
        val ids = runCatching { idsEndingWith(entry.localId, end) }.getOrDefault(emptyList())
        val id = if (end.length > app.penmoss.ui.note.NoteRef.NOTE_LENGTH) ids.firstOrNull { it == end } else ids.filter { it.length == 26 }.minOrNull()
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
    private suspend fun holds(localId: String, noteId: String): Boolean = runCatching {
        val made = sources[localId]?.madeGraph
        if (made != null) return@runCatching made.store.editor.note(noteId) != null
        if (!context.getDatabasePath(databaseName(localId)).exists()) return@runCatching false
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

    // --- Between Notebooks (A1137, A1550; PEN-148) ---

    private val inStep = MutableStateFlow(prefs.getBoolean(IN_STEP, false))

    /** Keep Settings in Step: this phone's choice, off until turned on in All Notebooks. */
    val settingsInStep: StateFlow<Boolean> = inStep.asStateFlow()

    fun setSettingsInStep(on: Boolean) {
        prefs.edit { if (on) putBoolean(IN_STEP, true) else remove(IN_STEP) }
        inStep.value = on
    }

    private val samePluginsChoice = MutableStateFlow(prefs.getBoolean(SAME_PLUGINS, false))

    /** Same Plugins in Every Notebook (PEN-338): this phone's choice, off until turned on in Plugins. */
    val samePlugins: StateFlow<Boolean> = samePluginsChoice.asStateFlow()

    fun setSamePlugins(on: Boolean) {
        prefs.edit { if (on) putBoolean(SAME_PLUGINS, true) else remove(SAME_PLUGINS) }
        samePluginsChoice.value = on
    }

    private val pluginChanges = MutableStateFlow(0)

    /** A plugin was installed, updated or removed in a notebook: Same Plugins copies again. */
    fun pluginsChanged() = pluginChanges.update { it + 1 }

    /**
     * Same Plugins (PEN-338), as the Mac's `copyPlugins`: [to]'s plugin states on this phone become
     * [from]'s, then each plugin folder [from] holds that [to] lacks or holds otherwise is copied
     * in, pushed at once. Nothing is removed from [to]. Answers the folders copied.
     */
    suspend fun copyPlugins(from: NotebookGraph, to: NotebookGraph): List<String> = withContext(Dispatchers.IO) {
        to.store.settings.keepPluginStates(from.store.settings.pluginStatesNow())
        val folders = to.api.pluginFoldersToCopy(from.api.pluginSources())
        for (folder in folders) to.api.putPluginFolder(folder, from.api.pluginBundle(folder))
        folders
    }

    /**
     * While Same Plugins is on, the [primary]'s plugins go to every other notebook: once when it is
     * turned on or a notebook is added, then a moment after each change of the primary's plugin
     * states (Turn On, Turn Off) or its folders ([pluginsChanged]), and after each pass of its
     * sync, which may bring another device's. A copy that fails is left for the next.
     */
    @OptIn(kotlinx.coroutines.FlowPreview::class)
    suspend fun keepPluginsSame(primary: NotebookGraph) {
        val others = list.map { views -> views.map { it.localId }.filter { it != primary.localId } }
        samePluginsChoice.collectLatest { on ->
            if (!on) return@collectLatest
            // A pass that brings the primary another device's plugin folders copies them too.
            val synced = primary.sync.status.filter { it is app.penmoss.sync.SyncStatus.Synced }
                .onStart { emit(app.penmoss.sync.SyncStatus.Idle) }
            combine(primary.store.settings.observePluginStates(), others, pluginChanges, synced) { _, ids, _, _ -> ids }
                .debounce(SettingsCopy.IN_STEP_DELAY_MS)
                .collectLatest { ids ->
                    for (id in ids) {
                        try {
                            copyPlugins(primary, graph(id))
                        } catch (error: kotlinx.coroutines.CancellationException) {
                            throw error
                        } catch (error: Throwable) {
                            app.penmoss.log.PenmossLog.warn("PenmossGit", "Same Plugins could not copy", error)
                        }
                    }
                }
        }
    }

    /**
     * A notebook's settings now (its device map as its page holds it, and its own as its last
     * pass read them, a pass running first if none has); null while they cannot be read.
     */
    private suspend fun settingsOf(graph: NotebookGraph): NotebookSettings? {
        if (!graph.store.settings.settingsNow().known) passNow(graph)
        val own = graph.store.settings.settingsNow().takeIf { it.known } ?: return null
        val device = graph.notesServer.deviceSettings().device
        return NotebookSettings(device, JsonObject(own.settings.values.filterKeys(SettingsCopy::isOwn)))
    }

    /** A pass of [graph]'s Room sync now, its screens open or not (a pass runs only while watched). */
    private suspend fun passNow(graph: NotebookGraph) {
        val release = graph.sync.watch()
        try {
            withTimeoutOrNull(PASS_MS) { graph.sync.syncNow() }
        } finally {
            release()
        }
    }

    /**
     * Writes [from] into [graph]'s settings, replacing what differs (A1137): its device map through
     * its page, at once; its own settings through the next pass, which runs now. Answers how many
     * settings changed. Refused while its settings cannot be read yet.
     */
    private suspend fun copyInto(from: NotebookSettings, graph: NotebookGraph): Int {
        val now = settingsOf(graph) ?: throw GitRefusal("not_read", "Penmoss hasn’t read ${graph.name}’s settings yet. Try again once it has synced.")
        val changes = SettingsCopy.changes(from, now)
        if (changes.isEmpty) return 0
        for (chunk in changes.device.entries.chunked(DEVICE_PER_CHANGE)) {
            val reply = graph.notesServer.changeDeviceSettings(JsonObject(chunk.associate { (key, value) -> key to (value ?: JsonNull) }))
            // The primary's device map is the device's settings (A1014): they show it at once.
            graph.store.settings.putDeviceMap(reply.device)
        }
        var queued = false
        for ((key, value) in changes.own) if (graph.store.settings.changeSetting(key, value)) queued = true
        if (queued) passNow(graph)
        return changes.size
    }

    /**
     * Copy Settings… (A1137; PEN-148): [from]'s settings into [to]'s, or every other notebook's
     * when [to] is null, replacing theirs, once. Quick Access and the badge stay as they are.
     * Answers how many settings changed.
     */
    suspend fun copySettings(from: String, to: String?): Int = withContext(Dispatchers.IO) {
        val source = settingsOf(graph(from)) ?: throw GitRefusal("not_read", "Penmoss hasn’t read ${graph(from).name}’s settings yet. Try again once it has synced.")
        val targets = if (to != null) listOf(to) else notebooks.entries().map { it.localId }.filter { it != from }
        targets.sumOf { copyInto(source, graph(it)) }
    }

    /**
     * Keep Settings in Step (A1137; PEN-148): while this phone's choice is on, each change of the
     * [primary] notebook's settings goes to every other notebook a moment after it is made, and
     * once when the choice is turned on or a notebook is added. Runs until cancelled.
     */
    suspend fun keepInStep(primary: NotebookGraph) {
        val settings = combine(primary.store.settings.observeDeviceMap(), primary.store.settings.observeSettings()) { device, own ->
            if (device == null || !own.known) null else NotebookSettings(device, JsonObject(own.settings.values.filterKeys(SettingsCopy::isOwn)))
        }
        val others = list.map { views -> views.map { it.localId }.filter { it != primary.localId } }
        SettingsCopy.keepInStep(
            inStep,
            settings,
            others,
            onFailure = { error -> app.penmoss.log.PenmossLog.warn("PenmossGit", "Keep Settings in Step could not copy", error) },
        ) { from, id -> withContext(Dispatchers.IO) { copyInto(from, graph(id)) } }
    }

    /** How many notes the notebook has on this phone (its page's Notes row); null before its notes are read. */
    suspend fun noteCount(localId: String): Int? = withContext(Dispatchers.IO) {
        runCatching {
            val made = sources[localId]?.madeGraph
            if (made != null) return@runCatching made.store.editor.noteCount()
            if (!context.getDatabasePath(databaseName(localId)).exists()) return@runCatching null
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

    /**
     * The sample notes the first run's new notebook starts with (PEN-211), written by its page as
     * the Mac writes them; Room gets them by sync. The guide's id, null when none were written.
     */
    suspend fun sampleNotes(localId: String): String? = graph(localId).api.sampleNotes()

    /**
     * Remove (A856): the owner check names how many changes are lost (A855's "Remove warns about
     * unpushed edits"); the clone, the page's store, the notebook's database and secrets go.
     */
    suspend fun remove(localId: String) {
        val source = sources[localId]
        val notebookId = notebooks.remove(localId, source?.unpushed(), source?.oldCopyCount() ?: 0)
        (sources.remove(localId) ?: GitSource(this, localId)).close(notebookId)
        statusMap.update { it - localId }
        notice(localId) { null }
        oldCopiesMap.update { it - localId }
        withheldMap.update { it - localId }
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

    /**
     * Delete for good of a note never confirmed on this phone (A855, A913): the phone's own check,
     * naming the note as the branch has it (the engine asks), then the sync goes on.
     */
    suspend fun confirmPurge(localId: String, noteId: String) {
        notebooks.confirmPurge(localId, noteId)
        io.launch { source(localId).syncNow() }
    }

    /**
     * Keep note (A855): a Delete for good nobody confirmed here, taken back before it lands. A
     * purge that landed is for good: refused. Nothing is deleted, so no owner check.
     */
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
        // Recorded by name (PEN-137), with the value chosen, never the notebook; only once the
        // write succeeded (PEN-175), as the Mac's main process records them.
        pushDelayS?.let { app.penmoss.analytics.SettingEvents.recordValue("git.pushAfter", it) }
        pullEveryMin?.let { app.penmoss.analytics.SettingEvents.recordValue("git.pullEvery", it) }
        wifiOnly?.let { app.penmoss.analytics.SettingEvents.recordValue("git.wifiOnly", it) }
        sources[localId]?.opened()?.setCadence(view.pushDelayS, view.pullEveryMin)
        scheduleWork()
    }

    /** Sign commits, per notebook (#172, A921): on makes this phone's key first if it has none. */
    suspend fun setSignCommits(localId: String, on: Boolean) {
        notebooks.setSignCommits(localId, on)
        // Once the write succeeded (PEN-175): a key that could not be made records nothing.
        app.penmoss.analytics.SettingEvents.recordValue("git.signCommits", on)
        refreshOffMain()
    }

    /** This notebook's own commit name and email (#170 F6); null for both is this phone's. */
    suspend fun setAuthor(localId: String, name: String?, email: String?): GitNotebookView {
        val view = notebooks.setAuthor(localId, name, email)
        refreshOffMain()
        return view
    }

    /** The public half of this phone's signing key, for GitHub; null until one is made. */
    /** This phone's signing key as last read, so a screen shows it at once; null until [signingKey] has read it. */
    @Volatile
    var signingKeyKnown: String? = null
        private set

    /** This phone's signing key line, read from the Keystore off the main thread (PEN-292). */
    suspend fun signingKey(): String? = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        notebooks.signingKeyLine(label).also { signingKeyKnown = it }
    }

    /**
     * Makes a new signing key of [type], replacing this phone's: commits are signed with it from
     * now on. A kind the Keystore cannot make is refused, and the key before it stays.
     */
    suspend fun newSigningKey(type: app.penmoss.engine.git.CommitKeyType = app.penmoss.engine.git.CommitKeyType.P256) {
        val keys = signingKeys ?: throw GitRefusal("signing", "Sync stopped: signing. This phone cannot keep a signing key.")
        kotlinx.coroutines.withContext(Dispatchers.IO) { keys.create(type) }
        refreshOffMain()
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

    /**
     * A background run (G8, A881): each notebook in turn, bounded; Wi-Fi only ones are skipped on a
     * metered network. Its Room pass first (a capture or an edit made offline reaches the engine),
     * then git, then Room again (what the fetch brought).
     */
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
            val outcome = runCatching { source(entry.localId).background(metered, minOf(left - 10_000, BACKGROUND_SYNC_MS)) }
                .getOrElse { "failed: ${it.message}" }
            outcomes += entry.localId to outcome
        }
        prefs.edit { putLong(LAST_RUN, System.currentTimeMillis()) }
        return outcomes
    }

    /** The periodic run while there are notebooks (A881), off the main thread. */
    fun scheduleWork() {
        // The registry and the preferences are read here too, never on the caller's thread (PEN-292).
        io.launch {
            val entries = notebooks.entries()
            // A phone that never had a git notebook never touches WorkManager for them.
            if (entries.isEmpty() && !prefs.getBoolean(SCHEDULED, false)) return@launch
            runCatching { scheduler.schedule(entries, java.time.Duration.ofMinutes(backgroundEveryMin().toLong())) }
            prefs.edit { putBoolean(SCHEDULED, entries.isNotEmpty()) }
        }
    }

    override fun conditions(network: android.net.Network?) = app.penmoss.sync.DeviceConditions.read(context, network)

    override suspend fun run(metered: Boolean, budgetMs: Long) = background(metered, budgetMs)

    override fun any(): Boolean = notebooks.entries().isNotEmpty()

    /** When the next periodic run may come, for Settings (G8): WorkManager's own estimate. */
    fun nextRun(): Long? = runCatching {
        androidx.work.WorkManager.getInstance(context).getWorkInfosForUniqueWork(GitScheduler.PERIODIC).get()
            .firstOrNull { it.state == androidx.work.WorkInfo.State.ENQUEUED }?.nextScheduleTimeMillis?.takeIf { it in 1 until Long.MAX_VALUE }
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
                runCatching { source.opened()?.let { it.setFront(false); it.close(leaving = true) } }
                if (runCatching { source.pending().isNotEmpty() }.getOrDefault(false)) waiting = true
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
        val LOGGED = kotlinx.coroutines.CoroutineExceptionHandler { _, error ->
            app.penmoss.log.PenmossLog.warn("PenmossGit", "A git notebook task failed", error)
        }

        const val PREFS = "penmoss.git"
        private const val RECOVERED = "recovered."
        private const val NAME = "identity.name"
        private const val EMAIL = "identity.email"
        private const val JOURNAL = "journalNotebook"
        private const val LAST_RUN = "background.lastRun"
        private const val SCHEDULED = "background.scheduled"
        private const val BACKGROUND_EVERY = "background.everyMin"
        private const val IN_STEP = "settingsInStep"
        /** Set once the notebooks here kept Pages and Excalidraw on when every plugin began off. */
        private const val PLUGINS_BEGAN_OFF = "plugins.beganOff"
        private const val SAME_PLUGINS = "samePlugins"

        /** At most this many device settings in one change, as the notes server takes them. */
        private const val DEVICE_PER_CHANGE = 50

        /** How long a pass to read or send a notebook's settings may take before Between Notebooks goes on. */
        private const val PASS_MS = 30_000L
        private val EMAIL_SHAPE = Regex("^[^\\s<>@]+@[^\\s<>@]+$")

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
