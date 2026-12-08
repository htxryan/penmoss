package app.penmoss.ui.plugins

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.PluginSummary
import app.penmoss.engine.api.PluginsSummary
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.PluginKinds
import app.penmoss.ui.common.roles
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/** Pages' kind (PEN-297): its New Page… is tracked by its own name. */
internal const val PAGES_KIND = "app.penmoss.pages/page"

/** New <Kind> Here…: a folder's wording of a kind's New command, as the Mac's folder menu. */
internal fun newItemHere(kind: app.penmoss.engine.api.PluginKindSummary): String =
    (kind.newTitle ?: "New ${kind.name}…").removeSuffix("…") + " Here…"

/**
 * A notebook's plug-ins on this phone (PEN-296, A1810): read from its engine page, which applies
 * the web's rules (`@penmoss/plugins`) to the shipped plug-ins, the notebook's `.penmoss/plugins`
 * folders and this phone's state, kept in the notebook's own database and never sent.
 */
internal class PluginsModel(private val graph: NotebookGraph) {
    private val settings get() = graph.store.settings

    /** The plug-ins as they are now; their kinds are learned for the lists' icons. */
    suspend fun summary(): PluginsSummary =
        graph.api.plugins(settings.pluginStatesNow()).also(PluginKinds::learn)

    /** Turns [plugin] on here, allowing what it asks (Turn On…'s answer). */
    suspend fun turnOn(plugin: PluginSummary) = edit { states ->
        states + (plugin.id to grant(true, plugin.permissions, plugin.network))
    }

    /** Turns [id] off here; what it was allowed is forgotten. */
    suspend fun turnOff(id: String) = edit { states -> states + (id to grant(false, emptyList(), emptyList())) }

    /** Removes [folder] from the notebook (every device), then syncs; forgets [id] here. */
    suspend fun remove(folder: String, id: String?) {
        graph.api.removePlugin(folder)
        if (id != null) edit { states -> states - id }
        graph.sync.syncNow()
    }

    private suspend fun edit(change: (Map<String, JsonObject>) -> Map<String, JsonObject>) {
        val now = runCatching { PenmossJson.parseToJsonElement(settings.pluginStatesNow()).jsonObject }.getOrNull()
            ?.mapValues { (_, value) -> runCatching { value.jsonObject }.getOrDefault(JsonObject(emptyMap())) }
            .orEmpty()
        settings.keepPluginStates(JsonObject(change(now)).toString())
    }

    private fun grant(on: Boolean, permissions: List<String>, network: List<String>) = JsonObject(
        mapOf(
            "on" to JsonPrimitive(on),
            "permissions" to JsonArray(permissions.map(::JsonPrimitive)),
            "network" to JsonArray(network.map(::JsonPrimitive)),
        ),
    )
}

/**
 * The notebook's plug-ins, read again whenever this phone's state for them changes, or [again]
 * is bumped (after a Remove, or a sync). Null until read; [problem] when the page couldn't answer.
 */
internal class PluginsState(val model: PluginsModel) {
    var summary by mutableStateOf<PluginsSummary?>(null)
    var problem by mutableStateOf<String?>(null)
    var again by mutableIntStateOf(0)
}

@Composable
internal fun rememberPlugins(graph: NotebookGraph): PluginsState {
    val state = remember(graph) { PluginsState(PluginsModel(graph)) }
    val states by remember(graph) { graph.store.settings.observePluginStates() }.collectAsStateWithLifecycle(initialValue = null)
    LaunchedEffect(graph, states, state.again) {
        if (states == null) return@LaunchedEffect
        runCatching { state.model.summary() }
            .onSuccess {
                state.summary = it
                state.problem = null
            }
            .onFailure { state.problem = it.message ?: "the notebook didn’t answer" }
    }
    return state
}

/** Turn On… (PEN-296): what a plug-in adds and may reach, before it runs here; the web's words. */
@Composable
internal fun TurnOnDialog(plugin: PluginSummary, onTurnOn: () -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("pluginTurnOn")
    PenmossDialog(
        title = "Turn On ${plugin.name}?",
        onDismiss = onDismiss,
        modifier = Modifier.testTag("pluginTurnOn"),
        dismiss = { DialogButton("Cancel", event = "plugin.turn-on.cancel", onClick = onDismiss) },
        confirm = {
            DialogButton(
                "Turn On",
                event = "plugin.turn-on.confirm",
                onClick = tracked.done {
                    onDismiss()
                    onTurnOn()
                },
                modifier = Modifier.testTag("pluginTurnOnConfirm"),
            )
        },
    ) {
        Column {
            Text("${plugin.author} · ${plugin.version}", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(plugin.description, Modifier.padding(top = 8.dp))
            Text("It adds ${plugin.adds}.", Modifier.padding(top = 8.dp))
            if (plugin.asks.isEmpty()) {
                Text("It asks for nothing beyond its own items.", Modifier.padding(top = 8.dp))
            } else {
                Text("It may:", Modifier.padding(top = 8.dp))
                for (ask in plugin.asks) Text("• $ask", Modifier.padding(start = 8.dp, top = 2.dp).testTag("pluginAsk"))
            }
            Text(
                "It runs sealed off from the rest of Penmoss, and is turned on only on this phone.",
                Modifier.padding(top = 8.dp),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** Remove… (PEN-296): a notebook plug-in's folder out of the notebook, on every device. */
@Composable
internal fun RemovePluginDialog(name: String, folder: String, onRemove: () -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("pluginRemove")
    PenmossDialog(
        title = "Remove $name?",
        onDismiss = onDismiss,
        modifier = Modifier.testTag("pluginRemove"),
        dismiss = { DialogButton("Cancel", event = "plugin.remove.cancel", onClick = onDismiss) },
        confirm = {
            DialogButton(
                "Remove",
                event = "plugin.remove.confirm",
                destructive = true,
                onClick = tracked.done {
                    onDismiss()
                    onRemove()
                },
                modifier = Modifier.testTag("pluginRemoveConfirm"),
            )
        },
    ) {
        Text(
            "Its folder, .penmoss/plugins/$folder, leaves the notebook on every device. Anything made with it stays in your notebook, and opens again if you add it back.",
        )
    }
}
