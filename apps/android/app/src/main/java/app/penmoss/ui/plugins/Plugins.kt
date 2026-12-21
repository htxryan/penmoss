package app.penmoss.ui.plugins

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.PluginKindSummary
import app.penmoss.engine.api.PluginSummary
import app.penmoss.engine.api.PluginsSummary
import app.penmoss.engine.api.TurnOnRow
import app.penmoss.engine.attempt
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.KindIcons
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.PluginKinds
import app.penmoss.ui.common.roles
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/** Pages' kind (PEN-297): its New Page… is tracked by its own name. */
internal const val PAGES_KIND = "app.penmoss.pages/page"

/** <Kind>…: a kind in a folder's New (PEN-341), as the Mac's folder menu. */
internal fun newItemHere(kind: PluginKindSummary): String = "${kind.name}…"

/**
 * A notebook's plugins on this phone (PEN-296, A1810): read from its engine page, which applies
 * the web's rules (`@penmoss/plugins`) to the shipped plugins, the notebook's `.penmoss/plugins`
 * folders and this phone's state, kept in the notebook's own database and never sent.
 */
internal class PluginsModel(private val graph: NotebookGraph) {
    private val settings get() = graph.store.settings

    /** The plugins as they are now; their kinds are learned for the lists' icons. */
    suspend fun summary(): PluginsSummary =
        graph.api.plugins(settings.pluginStatesNow()).also(PluginKinds::learn)

    /** Turns [plugin] on here, allowing what it asks (Turn On…'s answer). */
    suspend fun turnOn(plugin: PluginSummary) = edit { states ->
        states + (plugin.id to grant(true, plugin.permissions, plugin.network))
    }

    /** Turns [id] off here; what it was allowed is forgotten. */
    suspend fun turnOff(id: String) = edit { states -> states + (id to grant(false, emptyList(), emptyList())) }

    /**
     * Removes [folder] from the notebook (every device) and asks for a sync to send it; forgets
     * [id] here. The list shows it gone at once: it never waits on the network.
     */
    suspend fun remove(folder: String, id: String?) {
        graph.api.removePlugin(folder)
        if (id != null) edit { states -> states - id }
        graph.sync.requestSync()
    }

    /** Builds a GitHub [PluginInstaller] wired to this notebook's engine page. */
    fun installer(device: DeviceGraph): PluginInstaller = PluginInstaller(
        browse = device.githubBrowse,
        plugins = device.githubPlugins,
        token = device.githubToken::token,
        preview = { archive -> graph.api.pluginPreview(archive.bytes, archive.kind, archive.origin.json, settings.pluginStatesNow()) },
        install = { archive, preview ->
            graph.api.installPlugin(archive.bytes, archive.kind, archive.origin.json, settings.pluginStatesNow(), preview.staged)
            graph.sync.requestSync()
        },
    )

    private suspend fun edit(change: (Map<String, JsonObject>) -> Map<String, JsonObject>) {
        val now = attempt { PenmossJson.parseToJsonElement(settings.pluginStatesNow()).jsonObject }.getOrNull()
            ?.mapValues { (_, value) -> attempt { value.jsonObject }.getOrDefault(JsonObject(emptyMap())) }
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
 * The notebook's plugins, read again whenever this phone's state for them changes, or [again]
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
        attempt { state.model.summary() }
            .onSuccess {
                state.summary = it
                state.problem = null
            }
            .onFailure { state.problem = it.message ?: "the notebook didn’t answer" }
    }
    return state
}

/** Turn On… (PEN-296): what a plugin adds and may reach, before it runs here; the web's words. */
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
        // Ryan's option C (PEN-331): rows that say where each thing shows or what it reaches.
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Text(plugin.description)
            if (plugin.addRows.isNotEmpty()) {
                RowsHeading("Adds")
                TurnOnRows(plugin.addRows, "pluginAdd")
            }
            if (plugin.askRows.isEmpty()) {
                Text(
                    "It asks for nothing beyond its own items.",
                    Modifier.padding(top = 12.dp),
                    style = MaterialTheme.roles.meta,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                RowsHeading("May")
                TurnOnRows(plugin.askRows, "pluginAsk")
            }
            Text(
                "${plugin.author} · ${plugin.version}",
                Modifier.padding(top = 12.dp).testTag("pluginBy"),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun RowsHeading(text: String) {
    Text(
        text,
        Modifier.padding(top = 12.dp, bottom = 4.dp),
        style = MaterialTheme.roles.meta.copy(fontWeight = FontWeight.SemiBold),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** Turn On…'s rows, boxed as one list: an icon, a name, and a line under it. */
@Composable
private fun TurnOnRows(rows: List<TurnOnRow>, tag: String) {
    Column(Modifier.fillMaxWidth().border(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
        rows.forEachIndexed { i, row ->
            if (i > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp).testTag(tag),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(KindIcons.of(row.icon), contentDescription = null, Modifier.padding(top = 1.dp).size(16.dp))
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(row.name, style = MaterialTheme.roles.body.copy(fontWeight = FontWeight.SemiBold))
                    Text(row.detail, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

/** Remove… (PEN-296): a notebook plugin's folder out of the notebook, on every device. */
@Composable
internal fun RemovePluginDialog(
    name: String,
    folder: String,
    onRemove: () -> Unit,
    onDismiss: () -> Unit,
    /** Same Plugins is on: the primary notebook it leaves; the others keep their copies (A1879). */
    primary: String? = null,
) {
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
            if (primary == null) {
                "Its folder, .penmoss/plugins/$folder, leaves the notebook on every device. Anything made with it stays in your notebook, and opens again if you add it back."
            } else {
                "Its folder, .penmoss/plugins/$folder, leaves $primary on every device. Your other notebooks keep their copies. Anything made with it stays, and opens again if you add it back."
            },
        )
    }
}
