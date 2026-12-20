package app.penmoss.git

import android.content.SharedPreferences
import androidx.core.content.edit
import app.penmoss.NotebookGraph
import app.penmoss.engine.git.GitNotebookView
import app.penmoss.engine.git.GitNotebooks
import app.penmoss.engine.git.GitRefusal
import app.penmoss.log.PenmossLog
import app.penmoss.sync.SyncStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * Between Notebooks coordination (A1137, A1550; PEN-148; PEN-338): Keep Settings in Step, Copy
 * Settings…, and Same Plugins in Every Notebook.
 */
internal class GitSettingsInStep(
    private val prefs: SharedPreferences,
    private val notebooks: GitNotebooks,
    private val list: StateFlow<List<GitNotebookView>>,
    private val graphOf: (String) -> NotebookGraph,
) {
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
    @OptIn(FlowPreview::class)
    suspend fun keepPluginsSame(primary: NotebookGraph) {
        val others = list.map { views -> views.map { it.localId }.filter { it != primary.localId } }
        samePluginsChoice.collectLatest { on ->
            if (!on) return@collectLatest
            // A pass that brings the primary another device's plugin folders copies them too.
            val synced = primary.sync.status.filter { it is SyncStatus.Synced }
                .onStart { emit(SyncStatus.Idle) }
            combine(primary.store.settings.observePluginStates(), others, pluginChanges, synced) { _, ids, _, _ -> ids }
                .debounce(SettingsCopy.IN_STEP_DELAY_MS)
                .collectLatest { ids ->
                    for (id in ids) {
                        try {
                            copyPlugins(primary, graphOf(id))
                        } catch (error: CancellationException) {
                            throw error
                        } catch (error: Throwable) {
                            PenmossLog.warn("PenmossGit", "Same Plugins could not copy", error)
                        }
                    }
                }
        }
    }

    /**
     * Copy Settings… (A1137; PEN-148): [from]'s settings into [to]'s, or every other notebook's
     * when [to] is null, replacing theirs, once. Quick Access and the badge stay as they are.
     * Answers how many settings changed.
     */
    suspend fun copySettings(from: String, to: String?): Int = withContext(Dispatchers.IO) {
        val source = settingsOf(graphOf(from))
            ?: throw GitRefusal("not_read", "Penmoss hasn’t read ${graphOf(from).name}’s settings yet. Try again once it has synced.")
        val targets = if (to != null) listOf(to) else notebooks.entries().map { it.localId }.filter { it != from }
        targets.sumOf { copyInto(source, graphOf(it)) }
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
            onFailure = { error -> PenmossLog.warn("PenmossGit", "Keep Settings in Step could not copy", error) },
        ) { from, id -> withContext(Dispatchers.IO) { copyInto(from, graphOf(id)) } }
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
        val now = settingsOf(graph)
            ?: throw GitRefusal("not_read", "Penmoss hasn’t read ${graph.name}’s settings yet. Try again once it has synced.")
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

    companion object {
        private const val IN_STEP = "settingsInStep"
        private const val SAME_PLUGINS = "samePlugins"

        /** At most this many device settings in one change, as the notes server takes them. */
        private const val DEVICE_PER_CHANGE = 50

        /** How long a pass to read or send a notebook's settings may take before Between Notebooks goes on. */
        private const val PASS_MS = 30_000L
    }
}
