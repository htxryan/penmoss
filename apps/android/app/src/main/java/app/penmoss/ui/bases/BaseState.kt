package app.penmoss.ui.bases

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.engine.api.PluginLayoutSummary
import app.penmoss.engine.api.PluginSummary
import app.penmoss.ui.plugins.PluginsModel
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** How many rows a page of a Table or Cards holds; a Board loads every card. */
internal const val BASE_PAGE = 300

/**
 * A base's screen's state (PEN-271): the engine page's answer for the view shown, asked again as
 * notes and the tree change (Room's list moves when a sync lands) and after each change made
 * here. Kotlin holds no base logic: every change is a [BaseChanges] the engine applies as the
 * Mac's page does, and what it says comes back as [said].
 */
@Stable
internal class BaseScreenState(
    private val graph: NotebookGraph,
    val baseId: String,
    private val scope: CoroutineScope,
    private val say: (Said) -> Unit,
) {
    /** The engine's answer for the view shown; null until the first one. */
    var reply by mutableStateOf<BaseScreenReply?>(null)
        private set

    /** Why the base couldn't be read, when it couldn't. */
    var problem by mutableStateOf<String?>(null)
        private set

    /** The view shown, by id; null: the first. */
    var shown by mutableStateOf<String?>(null)
        private set

    /** Plugins' layouts by `type` (PEN-376): a Map is drawn by the plugin that adds it. */
    var layouts by mutableStateOf<Map<String, PluginLayoutChoice>>(emptyMap())
        private set

    /** A plugin layout's rows for the view shown (core's `LayoutState`), when one shows. */
    var layoutState by mutableStateOf<JsonObject?>(null)
        private set

    private var layoutsRead = false

    /** How many rows are asked for (a Table and Cards load more as they scroll). */
    private var limit = BASE_PAGE
    private val asking = Mutex()

    val view: BaseViewSpec? get() = reply?.shownView
    val views: List<BaseViewSpec> get() = reply?.definition?.views.orEmpty()

    /** Asks the engine page again for the view shown. */
    fun refresh() {
        scope.launch { load() }
    }

    suspend fun load() = asking.withLock {
        try {
            val board = (views.firstOrNull { it.id == shown } ?: views.firstOrNull())?.type == "kanban"
            val next = graph.api.baseScreen(baseId, shown, 0, if (board) null else limit)
            reply = next
            problem = null
            if (shown == null || next.view.id != shown) shown = next.view.id
            loadLayout(next.shownView)
        } catch (error: Exception) {
            if (reply == null) problem = error.message ?: "The notebook didn’t answer."
        }
    }

    /** A plugin's layout: which plugin draws it, and the rows its frame is given. */
    private suspend fun loadLayout(view: BaseViewSpec?) {
        if (view == null || isShownLayout(view.type)) {
            layoutState = null
            if (!layoutsRead) readLayouts()
            return
        }
        readLayouts()
        val choice = layouts[view.type]
        layoutState = if (choice?.on == true) {
            runCatching { graph.api.baseLayout(baseId, view.id, choice.layout.options) }.getOrNull()
        } else {
            null
        }
    }

    private suspend fun readLayouts() {
        runCatching { PluginsModel(graph).summary() }.onSuccess {
            layouts = pluginLayouts(it.plugins)
            layoutsRead = true
        }
    }

    /** Writes a plugin frame's own keys of the view (PEN-376); a null value clears one. */
    fun setLayoutSettings(viewId: String, settings: JsonObject) {
        scope.launch {
            try {
                for ((key, value) in settings) graph.api.changeBase(baseId, BaseChanges.setSetting(viewId, key, value))
                load()
                graph.sync.requestSync()
            } catch (error: Exception) {
                say(Said(failed(error), SnackbarTone.Error))
            }
        }
    }

    /** Shows another view. */
    fun pick(viewId: String) {
        if (viewId == shown) return
        shown = viewId
        limit = BASE_PAGE
        refresh()
    }

    /** More rows, as the Table or Cards nears its end. */
    fun more() {
        val now = reply ?: return
        if (now.next == null) return
        limit += BASE_PAGE
        refresh()
    }

    /**
     * Sends one change; the engine page applies it to the base's document. With [show], the view
     * it made (Add View, Duplicate View) is shown; [done] says what happened when it worked.
     */
    fun change(change: JsonObject, done: String? = null, show: Boolean = false) {
        scope.launch {
            try {
                val changed = graph.api.changeBase(baseId, change)
                if (show) changed.view?.let { shown = it }
                load()
                graph.sync.requestSync()
                done?.let { say(Said(it, SnackbarTone.Done)) }
            } catch (error: Exception) {
                say(Said(failed(error), SnackbarTone.Error))
            }
        }
    }

    /** A row's cell set, or cleared ([value] null). */
    fun setCell(noteId: String, name: String, value: JsonElement) {
        scope.launch {
            try {
                graph.api.setBaseCell(noteId, name, value)
                load()
                graph.sync.requestSync()
            } catch (error: Exception) {
                say(Said("Couldn’t change $name: ${failed(error).removeSuffix(".")}.", SnackbarTone.Error))
            }
        }
    }

    /** Several rows' property values updated at once (PEN-352). */
    fun setCells(noteIds: List<String>, name: String, values: Map<String, JsonElement>, done: String) {
        scope.launch {
            try {
                for (noteId in noteIds) {
                    val value = values[noteId] ?: continue
                    graph.api.setBaseCell(noteId, name, value)
                }
                load()
                graph.sync.requestSync()
                say(Said(done, SnackbarTone.Done))
            } catch (error: Exception) {
                say(Said("Couldn’t change $name: ${failed(error).removeSuffix(".")}.", SnackbarTone.Error))
            }
        }
    }

    /** A Board's card moved to the lane whose key is [lane]. */
    fun moveCard(noteId: String, lane: JsonElement) {
        scope.launch {
            try {
                graph.api.moveBaseCard(baseId, shown, noteId, lane)
                load()
                graph.sync.requestSync()
            } catch (error: Exception) {
                say(Said(failed(error), SnackbarTone.Error))
            }
        }
    }

    /** Several Board cards moved to the lane whose key is [lane] (PEN-352). */
    fun moveCards(noteIds: List<String>, lane: JsonElement, done: String? = null) {
        scope.launch {
            try {
                for (noteId in noteIds) {
                    graph.api.moveBaseCard(baseId, shown, noteId, lane)
                }
                load()
                graph.sync.requestSync()
                done?.let { say(Said(it, SnackbarTone.Done)) }
            } catch (error: Exception) {
                say(Said(failed(error), SnackbarTone.Error))
            }
        }
    }

    /** New Note in the view, or in a lane ([lane]: its key); [open] opens the new note. */
    fun newNote(lane: JsonElement? = null, open: (String) -> Unit) {
        scope.launch {
            try {
                val made = graph.api.newNoteInBase(baseId, shown, lane)
                graph.sync.syncNow()
                say(Said(if (made.folderId == null) "New note in ${made.name}" else "New note in “${made.name}”", SnackbarTone.Done))
                open(made.id)
            } catch (error: Exception) {
                say(Said(failed(error), SnackbarTone.Error))
            }
        }
    }

    /** Add Formula…'s check as you type. */
    suspend fun checkFormula(name: String, expression: String) =
        runCatching { graph.api.checkBaseFormula(baseId, shown, name, expression) }.getOrNull()

    /** The view's rows as a Markdown table (`markdown`) or CSV (`csv`); null when it failed. */
    suspend fun export(format: String): String? =
        runCatching { graph.api.exportBase(baseId, shown, format).text }.getOrNull()

    /** Runs [block] in the screen's scope (a sheet's answer that waits). */
    fun launch(block: suspend () -> Unit) {
        scope.launch { block() }
    }

    /** Renames the base: its title, which names the `.base` file. */
    fun rename(title: String) = change(BaseChanges.renameBase(title))

    private fun failed(error: Exception): String = error.message?.let { if (it.endsWith(".")) it else "$it." } ?: "That didn’t work. Try again."
}

/** A plugin's layout for bases, and whether the plugin is on here. */
internal data class PluginLayoutChoice(val plugin: PluginSummary, val layout: PluginLayoutSummary, val on: Boolean)

/** Each layout type to the plugin that draws it: one that's on wins a type, as the Mac's registry. */
internal fun pluginLayouts(plugins: List<PluginSummary>): Map<String, PluginLayoutChoice> {
    val out = LinkedHashMap<String, PluginLayoutChoice>()
    for (plugin in plugins.sortedBy { if (it.status == "on") 0 else 1 }) {
        for (layout in plugin.layouts) out.putIfAbsent(layout.type, PluginLayoutChoice(plugin, layout, plugin.status == "on"))
    }
    return out
}

/** The screen's state, asked again whenever a note, the tree or the base itself changes. */
@OptIn(FlowPreview::class)
@Composable
internal fun rememberBaseScreenState(graph: NotebookGraph, baseId: String, say: (Said) -> Unit): BaseScreenState {
    val scope = rememberCoroutineScope()
    val state = remember(baseId) { BaseScreenState(graph, baseId, scope, say) }
    LaunchedEffect(baseId) {
        combine(graph.store.editor.observeList(), graph.store.editor.observeNote(baseId)) { list, base -> list to base?.updatedAt }
            .debounce(150)
            .collect { state.load() }
    }
    return state
}
