package app.penmoss.ui.settings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.trackedClick
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.folders.FolderPickerSheet
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.json.JsonPrimitive

/** The notebook's Templates folder (PEN-363), core's `template.folder`: a folder's id. */
internal const val TEMPLATE_FOLDER_SETTING = "template.folder"

/** What a template may hold, filled in when it's used (PEN-363), as the Mac's page lists it. */
private val TEMPLATE_PLACEHOLDERS = listOf(
    "{{title}}" to "The note’s title",
    "{{date}}" to "Today’s date",
    "{{time}}" to "Now",
    "{{date:dddd D MMMM}}" to "A date in your format",
    "{{time:h:mm A}}" to "A time in your format",
    "{{longDate}}, {{weekday}}, {{week}}" to "As in Daily Notes",
)

/**
 * Settings → Templates on the phone (PEN-363), the Mac's page: each notebook's Templates folder,
 * whose notes are its templates (kept in the notebook, so every device and agent has the same),
 * and what a template may hold. A notebook whose screens are closed is watched while shown.
 */
@Composable
internal fun TemplatesSettingsRoute(host: SettingsHost, onBack: () -> Unit) {
    val hub = host.device.gitIfAny
    val list = hub?.list?.collectAsStateWithLifecycle()?.value.orEmpty()
    val graphs = remember(list, host.notebook) {
        if (hub == null) listOfNotNull(host.notebook)
        else list.mapNotNull { view ->
            if (host.notebook?.localId == view.localId) host.notebook else runCatching { hub.graph(view.localId) }.getOrNull()
        }
    }
    SectionScreen("Templates", onBack) {
        Column(Modifier.fillMaxWidth().testTag("templatesSettings")) {
            if (graphs.isEmpty()) Help("No notebooks here yet.")
            for (graph in graphs) {
                TemplatesFolderRow(graph, named = graphs.size > 1, watched = graph !== host.notebook)
            }
            Help("A note in the Templates folder is a template: New Note from Template… and Insert Template… list them.", Modifier.padding(top = 8.dp))
            GroupTitle("Placeholders")
            for ((code, meaning) in TEMPLATE_PLACEHOLDERS) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(code, Modifier.weight(1f), style = MaterialTheme.roles.code)
                    Text(meaning, Modifier.weight(1f), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Help("The Templater plugin adds prompts, the cursor and dates to come.", Modifier.padding(top = 8.dp, bottom = 24.dp))
        }
    }
}

@Composable
private fun TemplatesFolderRow(graph: NotebookGraph, named: Boolean, watched: Boolean) {
    DisposableEffect(graph, watched) {
        // Another notebook's engine page stays open while its folder shows (as rememberPrimary).
        val release = if (watched) graph.sync.watch() else null
        onDispose { release?.invoke() }
    }
    val state by graph.settings.collectAsStateWithLifecycle()
    val chosen = (state.settings.values[TEMPLATE_FOLDER_SETTING] as? JsonPrimitive)?.takeIf { it.isString }?.content
    val choices by remember(graph) {
        combine(graph.store.folders.observeFolders(), graph.store.folders.observeRootSortMode()) { folders, mode ->
            Items.folderChoices(mode, folders).filter { it.id != null }
        }
    }.collectAsStateWithLifecycle(emptyList())
    val folders by remember(graph) { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(emptyList())
    val path = chosen?.let { app.penmoss.ui.bases.folderPathOf(folders, it) }
    var picking by remember { mutableStateOf(false) }
    val label = if (named) graph.name else "Templates Folder"
    ListItem(
        headlineContent = { Text(label) },
        supportingContent = { Text(path ?: if (chosen != null) "A folder this phone doesn’t have yet" else "None chosen") },
        trailingContent = {
            if (chosen != null) {
                TextButton(
                    onClick = trackedClick("settings.templates.clear") { graph.changeSetting(TEMPLATE_FOLDER_SETTING, null) },
                    enabled = state.known,
                    modifier = Modifier.testTag("templatesClear-${graph.localId}"),
                ) { Text("Clear") }
            } else {
                Text("›", style = MaterialTheme.roles.rowLabel)
            }
        },
        modifier = Modifier.settingRow(settingId("Templates Folder")).testTag("templatesFolder-${graph.localId}")
            .clickable(enabled = state.known, role = Role.Button, onClick = trackedClick("settings.templates.folder") { picking = true }),
    )
    if (picking) {
        FolderPickerSheet(
            title = "Templates Folder",
            choices = choices,
            current = chosen,
            onPick = { id ->
                picking = false
                if (id != null) graph.changeSetting(TEMPLATE_FOLDER_SETTING, JsonPrimitive(id))
            },
            onDismiss = { picking = false },
        )
    }
}
