package app.penmoss.ui.plugins

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import app.penmoss.ui.common.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.engine.api.BrokenPluginSummary
import app.penmoss.engine.api.PluginSummary
import app.penmoss.ui.common.KindIcons
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.GroupTitle
import app.penmoss.ui.settings.Help
import app.penmoss.ui.settings.SectionScreen
import app.penmoss.ui.settings.SettingsHost
import app.penmoss.ui.settings.settingId
import app.penmoss.ui.settings.settingRow
import kotlinx.coroutines.launch

/**
 * Settings → Plug-Ins on the phone (PEN-296, A1810), the Mac's page: each notebook's plug-ins on
 * this phone, Pages on until turned off, a notebook plug-in off until Turn On…, Remove… for one
 * in the notebook's `.penmoss/plugins`. A notebook whose screens are closed is watched while shown.
 */
@Composable
internal fun PluginsSettingsRoute(host: SettingsHost, onBack: () -> Unit) {
    val hub = host.device.gitIfAny
    val list = hub?.list?.collectAsStateWithLifecycle()?.value.orEmpty()
    val graphs = remember(list, host.notebook) {
        if (hub == null) listOfNotNull(host.notebook)
        else list.mapNotNull { view ->
            if (host.notebook?.localId == view.localId) host.notebook else runCatching { hub.graph(view.localId) }.getOrNull()
        }
    }
    var said by remember { mutableStateOf<Said?>(null) }
    SectionScreen("Plug-Ins", onBack) {
        Column(Modifier.fillMaxWidth().testTag("pluginsSettings")) {
            if (graphs.isEmpty()) Help("No notebooks here yet.")
            for (graph in graphs) NotebookPlugins(graph, named = graphs.size > 1, watched = graph !== host.notebook) { said = it }
            Help("Plug-ins in a notebook’s .penmoss/plugins folder show here on every device, each off until turned on.", Modifier.padding(top = 8.dp, bottom = 24.dp))
            said?.let { Help(it.text, Modifier.testTag("pluginsSaid")) }
        }
    }
}

@Composable
private fun NotebookPlugins(graph: NotebookGraph, named: Boolean, watched: Boolean, say: (Said) -> Unit) {
    DisposableEffect(graph, watched) {
        // Another notebook's engine page stays open while its plug-ins show (as rememberPrimary).
        val release = if (watched) graph.sync.watch() else null
        onDispose { release?.invoke() }
    }
    val state = rememberPlugins(graph)
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf<PluginSummary?>(null) }
    var removing by remember { mutableStateOf<Pair<String, String?>?>(null) }
    var removingName by remember { mutableStateOf("") }
    GroupTitle(if (named) graph.name else "In This Notebook", deviceOnly = true)
    val summary = state.summary
    when {
        summary == null && state.problem != null -> Help("Couldn’t read its plug-ins: ${state.problem!!.trimEnd('.')}.")
        summary == null -> Help("Reading its plug-ins…")
        else -> {
            for (plugin in summary.plugins) {
                PluginRow(
                    plugin,
                    onToggle = { on ->
                        if (on) asking = plugin else scope.launch { state.model.turnOff(plugin.id) }
                    },
                    onRemove = plugin.folder?.let { folder ->
                        {
                            removingName = plugin.name
                            removing = folder to plugin.id
                        }
                    },
                )
            }
            for (broken in summary.broken) {
                BrokenRow(broken) {
                    removingName = broken.folder
                    removing = broken.folder to null
                }
            }
        }
    }
    asking?.let { plugin ->
        TurnOnDialog(plugin, onTurnOn = { scope.launch { state.model.turnOn(plugin) } }, onDismiss = { asking = null })
    }
    removing?.let { (folder, id) ->
        RemovePluginDialog(
            removingName,
            folder,
            onRemove = {
                scope.launch {
                    runCatching { state.model.remove(folder, id) }
                        .onSuccess {
                            state.again++
                            say(Said("Removed $removingName", SnackbarTone.Done))
                        }
                        .onFailure { say(Said("Couldn’t remove $removingName: ${it.message?.trimEnd('.') ?: "the notebook didn’t answer"}.", SnackbarTone.Error)) }
                }
            },
            onDismiss = { removing = null },
        )
    }
}

@Composable
private fun PluginRow(plugin: PluginSummary, onToggle: (Boolean) -> Unit, onRemove: (() -> Unit)?) {
    val on = plugin.status == "on"
    val from = if (plugin.shipped) "Comes with Penmoss." else "From ${plugin.author}, ${plugin.version}."
    ListItem(
        leadingContent = {
            Icon(KindIcons.of(plugin.kinds.firstOrNull()?.icon ?: "plugin"), contentDescription = null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
        },
        headlineContent = { Text(plugin.name) },
        supportingContent = {
            Column {
                Text("${plugin.description} $from Adds ${plugin.adds}.", style = MaterialTheme.roles.help)
                if (!plugin.shipped && plugin.asks.isNotEmpty()) {
                    Text("May: ${plugin.asks.joinToString(", ")}.", style = MaterialTheme.roles.help)
                }
                if (plugin.status == "paused") {
                    Text(
                        "Paused: it now asks for more than it was allowed. Turn it on again to allow it.",
                        Modifier.testTag("pluginPaused"),
                        style = MaterialTheme.roles.help,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                onRemove?.let {
                    TextButton(onClick = trackedClick("settings.plugins.remove", it), modifier = Modifier.testTag("pluginRemove-${plugin.id}")) { Text("Remove…") }
                }
            }
        },
        trailingContent = { Switch(checked = on, onCheckedChange = null) },
        modifier = Modifier
            .settingRow(settingId(plugin.name))
            .testTag("pluginRow-${plugin.id}")
            .toggleable(value = on, role = Role.Switch, onValueChange = trackedToggle("settings.plugins.toggle") { onToggle(it) }),
    )
}

@Composable
private fun BrokenRow(broken: BrokenPluginSummary, onRemove: () -> Unit) {
    ListItem(
        leadingContent = { Icon(KindIcons.of("file"), contentDescription = null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.error) },
        headlineContent = { Text(broken.folder) },
        supportingContent = {
            Column {
                Text("Can’t load: its penmoss-plugin.json needs fixing.", style = MaterialTheme.roles.help)
                for (problem in broken.problems) Text("• $problem", style = MaterialTheme.roles.help)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = trackedClick("settings.plugins.remove", onRemove), modifier = Modifier.testTag("pluginRemove-${broken.folder}")) { Text("Remove…") }
                }
            }
        },
        modifier = Modifier.testTag("pluginBroken-${broken.folder}"),
    )
}
