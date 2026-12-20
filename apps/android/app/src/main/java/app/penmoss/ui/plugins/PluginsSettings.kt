package app.penmoss.ui.plugins

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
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
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.Toggle
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.DeviceOnlyHeadline
import app.penmoss.ui.settings.GroupTitle
import app.penmoss.ui.settings.Help
import app.penmoss.ui.settings.SectionScreen
import app.penmoss.ui.settings.SettingsHost
import app.penmoss.ui.settings.settingId
import app.penmoss.ui.settings.settingRow
import kotlinx.coroutines.launch

/**
 * Settings → Plugins on the phone (PEN-296, A1810), the Mac's page: each notebook's plugins on
 * this phone, Pages on until turned off, a notebook plugin off until Turn On…, Remove… for one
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
    // Same Plugins in Every Notebook (PEN-338): on, the primary's plugins are every notebook's.
    val same = hub?.samePlugins?.collectAsStateWithLifecycle()?.value ?: false
    val primaryId = remember(list) { hub?.journal() }
    val primary = graphs.firstOrNull { it.localId == primaryId } ?: graphs.firstOrNull()
    val several = graphs.size > 1
    val every = same && several && primary != null
    val shown = if (every) listOfNotNull(primary) else graphs
    SectionScreen("Plugins", onBack) {
        Column(Modifier.fillMaxWidth().testTag("pluginsSettings")) {
            if (graphs.isEmpty()) Help("No notebooks here yet.")
            if (several && hub != null && primary != null) {
                Toggle(
                    "Same Plugins in Every Notebook",
                    "Every notebook uses ${primary.name}’s plugins.",
                    same,
                    enabled = true,
                    "pluginsSame",
                    Modifier.settingRow(settingId("Same Plugins in Every Notebook")),
                    event = "settings.plugins.same-everywhere",
                    headline = { DeviceOnlyHeadline(it) },
                    onChange = hub::setSamePlugins,
                )
            }
            for (graph in shown) {
                // The app's own features (Dad Jokes, Homepage) are the Primary Notebook's alone (PEN-389).
                NotebookPlugins(graph, host.device, named = several, every = every, watched = graph !== host.notebook, primary = graph === primary) {
                    said = it
                    hub?.pluginsChanged()
                }
            }
            Help("Plugins in a notebook’s .penmoss/plugins folder show here on every device, each off until turned on.", Modifier.padding(top = 8.dp, bottom = 24.dp))
            said?.let { Help(it.text, Modifier.testTag("pluginsSaid")) }
        }
    }
}

@Composable
private fun NotebookPlugins(
    graph: NotebookGraph,
    device: app.penmoss.DeviceGraph,
    named: Boolean,
    every: Boolean,
    watched: Boolean,
    primary: Boolean,
    say: (Said) -> Unit,
) {
    DisposableEffect(graph, watched) {
        // Another notebook's engine page stays open while its plugins show (as rememberPrimary).
        val release = if (watched) graph.sync.watch() else null
        onDispose { release?.invoke() }
    }
    val state = rememberPlugins(graph)
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf<PluginSummary?>(null) }
    // A plugin just installed here: Turn On asks once the notebook lists it (PEN-339).
    var justInstalled by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf<Pair<String, String?>?>(null) }
    var removingName by remember { mutableStateOf("") }
    // Install from GitHub… and Check for Updates (PEN-296 T9): the repository to start at, or
    // "" for the picker; and the newer releases found, by plugin id.
    var installing by remember { mutableStateOf<Updating?>(null) }
    var picking by remember { mutableStateOf(false) }
    var updates by remember { mutableStateOf<Map<String, GitHubPlugins.Origin>>(emptyMap()) }
    var checking by remember { mutableStateOf(false) }
    val installer = remember(graph, device) {
        PluginInstaller(
            browse = device.githubBrowse,
            plugins = device.githubPlugins,
            token = device.githubToken::token,
            preview = { archive -> graph.api.pluginPreview(archive.bytes, archive.kind, archive.origin.json, graph.store.settings.pluginStatesNow()) },
            install = { archive, preview ->
                graph.api.installPlugin(archive.bytes, archive.kind, archive.origin.json, graph.store.settings.pluginStatesNow(), preview.staged)
                // Sent by the next pass; the list shows it at once, never waiting on the network.
                graph.sync.requestSync()
            },
        )
    }
    GroupTitle(if (every) "Every Notebook" else if (named) graph.name else "In This Notebook", deviceOnly = true)
    val summary = state.summary
    LaunchedEffect(summary, justInstalled) {
        val id = justInstalled ?: return@LaunchedEffect
        summary?.plugins?.firstOrNull { it.id == id }?.let {
            justInstalled = null
            if (it.status != "on") asking = it
        }
    }
    when {
        summary == null && state.problem != null -> Help("Couldn’t read its plugins: ${state.problem!!.trimEnd('.')}.")
        summary == null -> Help("Reading its plugins…")
        else -> {
            // Not one whose features the phone hasn't (Hover Previews, Saved Workspaces), and the
            // app's own (Dad Jokes, Homepage) only under the Primary Notebook (PEN-389).
            for (plugin in summary.plugins.filter { !it.notOnAndroid && (primary || !it.appWide) }) {
                PluginRow(
                    plugin,
                    // Put away by itself once the notebook has it, from here or another device.
                    update = updates[plugin.id]?.takeIf { latest -> plugin.origin?.let { GitHubPlugins.isNewer(it, latest) } == true },
                    onUpdate = { plugin.origin?.let { installing = Updating(it.repo, plugin.id, plugin.name) } },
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
                if (plugin.status == "on") PluginSettingRows(graph, plugin)
            }
            for (broken in summary.broken) {
                BrokenRow(broken) {
                    removingName = broken.folder
                    removing = broken.folder to null
                }
            }
        }
    }
    GroupTitle("Add a Plugin")
    ListItem(
        headlineContent = { Text("From GitHub") },
        supportingContent = {
            Column {
                Text("Copies a plugin’s latest release into this notebook, so your other devices get it too.", style = MaterialTheme.roles.help)
                TextButton(onClick = trackedClick("settings.plugins.install-from-github") { picking = true }, modifier = Modifier.testTag("pluginInstallFromGitHub")) { Text("Install from GitHub…") }
            }
        },
        modifier = Modifier.settingRow(settingId("From GitHub")),
    )
    val fromGitHub = summary?.plugins.orEmpty().filter { it.origin != null }
    if (fromGitHub.isNotEmpty()) {
        ListItem(
            headlineContent = { Text("Plugin Updates") },
            supportingContent = {
                Column {
                    Text("Compares each plugin installed from GitHub with its latest release.", style = MaterialTheme.roles.help)
                    TextButton(
                        enabled = !checking,
                        onClick = trackedClick("settings.plugins.check-for-updates") {
                            scope.launch {
                                checking = true
                                val token = device.githubToken.token()
                                val found = mutableMapOf<String, GitHubPlugins.Origin>()
                                val failed = mutableListOf<String>()
                                for (plugin in fromGitHub) {
                                    val installed = plugin.origin ?: continue
                                    when (val offer = device.githubPlugins.offer(token, installed.repo)) {
                                        is GitHubPlugins.Answer.Ok -> if (GitHubPlugins.isNewer(installed, offer.value.origin)) found[plugin.id] = offer.value.origin
                                        is GitHubPlugins.Answer.Failed -> failed += plugin.name
                                    }
                                }
                                checking = false
                                updates = found
                                say(
                                    when {
                                        failed.isNotEmpty() -> Said("Couldn’t check ${failed.joinToString(", ")}: GitHub didn’t answer.", SnackbarTone.Error)
                                        found.isEmpty() -> Said("Every plugin from GitHub is up to date.", SnackbarTone.Done)
                                        found.size == 1 -> Said("An update is ready.", SnackbarTone.Done)
                                        else -> Said("${found.size} updates are ready.", SnackbarTone.Done)
                                    },
                                )
                            }
                        },
                        modifier = Modifier.testTag("pluginCheckForUpdates"),
                    ) { Text(if (checking) "Checking…" else "Check for Updates") }
                }
            },
            modifier = Modifier.settingRow(settingId("Plugin Updates")),
        )
    }
    if (picking || installing != null) {
        InstallFromGitHub(
            installer,
            updating = installing,
            onInstall = { archive, p, done ->
                scope.launch {
                    runCatching { installer.install(archive, p) }
                        .onSuccess {
                            updates = updates - p.id
                            state.again++
                            if (p.update) say(Said("Updated ${p.name} to ${p.version}", SnackbarTone.Done)) else justInstalled = p.id
                        }
                        .onFailure {
                            val verb = if (p.update) "update" else "install"
                            say(Said("Couldn’t $verb ${p.name}: ${it.message?.trimEnd('.') ?: "the notebook didn’t answer"}.", SnackbarTone.Error))
                        }
                    done()
                }
            },
            onDismiss = {
                installing = null
                picking = false
            },
        )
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
            primary = if (every) graph.name else null,
        )
    }
}

@Composable
private fun PluginRow(plugin: PluginSummary, update: GitHubPlugins.Origin?, onUpdate: () -> Unit, onToggle: (Boolean) -> Unit, onRemove: (() -> Unit)?) {
    val on = plugin.status == "on"
    val origin = plugin.origin
    // A built-in plugin says only what it is (PEN-340); the web's words.
    val line = when {
        plugin.shipped -> plugin.description
        origin != null -> "${plugin.description} From ${plugin.author}, ${origin.version}, github.com/${origin.repo}. Adds ${plugin.adds}."
        else -> "${plugin.description} From ${plugin.author}, ${plugin.version}. Adds ${plugin.adds}."
    }
    ListItem(
        leadingContent = {
            Icon(KindIcons.of(plugin.kinds.firstOrNull()?.icon ?: "plugin"), contentDescription = null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
        },
        headlineContent = { Text(plugin.name) },
        supportingContent = {
            Column {
                Text(line, style = MaterialTheme.roles.help)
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
                if (update != null) {
                    Text("${update.version} is ready.", Modifier.testTag("pluginUpdateReady"), style = MaterialTheme.roles.help)
                }
                Row {
                    if (update != null) {
                        TextButton(onClick = trackedClick("settings.plugins.update", onUpdate), modifier = Modifier.testTag("pluginUpdate-${plugin.id}")) { Text("Update…") }
                    }
                    onRemove?.let {
                        TextButton(onClick = trackedClick("settings.plugins.remove", it), modifier = Modifier.testTag("pluginRemove-${plugin.id}")) { Text("Remove…") }
                    }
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
