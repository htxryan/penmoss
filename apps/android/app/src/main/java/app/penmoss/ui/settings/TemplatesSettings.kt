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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.trackedClick
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.engine.api.TemplateEntry
import app.penmoss.ui.folders.FolderPickerSheet
import app.penmoss.ui.note.TemplatePickerMode
import app.penmoss.ui.note.TemplatePickerSheet
import app.penmoss.ui.note.TemplatesLoad
import app.penmoss.ui.note.loadTemplates
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.json.JsonPrimitive

/** The notebook's Templates folder (PEN-363), core's `template.folder`: a folder's id. */
internal const val TEMPLATE_FOLDER_SETTING = "template.folder"

/** A folder's template (PEN-363), core's `template.for.<folderId>`: the template note's id. */
internal const val FOLDER_TEMPLATE_PREFIX = "template.for."

/** The folder templates in [values], folder id to template id, in key order (core's `folderTemplatesOf`). */
internal fun folderTemplatesOf(values: Map<String, kotlinx.serialization.json.JsonElement>): List<Pair<String, String>> =
    values.keys.filter { it.startsWith(FOLDER_TEMPLATE_PREFIX) }.sorted().mapNotNull { key ->
        val template = (values[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val folder = key.removePrefix(FOLDER_TEMPLATE_PREFIX)
        if (template.isNullOrEmpty() || folder.isEmpty()) null else folder to template
    }

/**
 * The template a new note in [folderId] starts from: that folder's, else the nearest folder's
 * above it ([parentOf]); null when none has one (core's `folderTemplateIdFor`).
 */
internal fun folderTemplateIdFor(values: Map<String, kotlinx.serialization.json.JsonElement>, folderId: String?, parentOf: (String) -> String?): String? {
    val seen = mutableSetOf<String>()
    var at = folderId
    while (at != null && seen.add(at)) {
        val template = (values[FOLDER_TEMPLATE_PREFIX + at] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (!template.isNullOrEmpty()) return template
        at = parentOf(at)
    }
    return null
}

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
            GroupTitle("Folder Templates")
            for (graph in graphs) {
                FolderTemplateRows(graph, named = graphs.size > 1, watched = graph !== host.notebook)
            }
            Help("A new note in the folder, or a folder inside it, starts from its template.", Modifier.padding(top = 8.dp))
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

/**
 * One notebook's Folder Templates (PEN-363), as the Mac's table: a row for each folder with a
 * template and its Remove, then Add Folder Template…, which picks the folder and then the template.
 */
@Composable
private fun FolderTemplateRows(graph: NotebookGraph, named: Boolean, watched: Boolean) {
    DisposableEffect(graph, watched) {
        val release = if (watched) graph.sync.watch() else null
        onDispose { release?.invoke() }
    }
    val state by graph.settings.collectAsStateWithLifecycle()
    val rows = folderTemplatesOf(state.settings.values)
    val choices by remember(graph) {
        combine(graph.store.folders.observeFolders(), graph.store.folders.observeRootSortMode()) { folders, mode ->
            Items.folderChoices(mode, folders).filter { it.id != null }
        }
    }.collectAsStateWithLifecycle(emptyList())
    // Null until the folders are read, so a row never says its folder is missing while they load.
    val folders by remember(graph) { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(null)
    // The templates' titles, read again as the rows change (a template added or renamed elsewhere).
    var templates by remember(graph) { mutableStateOf<List<TemplateEntry>?>(null) }
    LaunchedEffect(graph, rows) { templates = (loadTemplates(graph) as? TemplatesLoad.Loaded)?.list?.templates }
    var picking by remember { mutableStateOf<String?>(null) }
    var pickingFolder by remember { mutableStateOf(false) }
    for ((folderId, templateId) in rows) {
        val path = folders?.let { app.penmoss.ui.bases.folderPathOf(it, folderId) }
        val title = templates?.firstOrNull { it.id == templateId }?.title
        ListItem(
            headlineContent = { Text(path ?: if (folders == null) "" else "A folder this phone doesn’t have", maxLines = 1, overflow = TextOverflow.Ellipsis) },
            supportingContent = {
                Text(
                    when {
                        title != null -> "Starts from “${title.ifBlank { "Untitled" }}”"
                        templates == null -> "Reading the templates…"
                        else -> "A template that’s no longer in Templates"
                    },
                )
            },
            trailingContent = {
                TextButton(
                    onClick = trackedClick("settings.templates.folder-template-remove") { graph.changeSetting(FOLDER_TEMPLATE_PREFIX + folderId, null) },
                    enabled = state.known,
                    modifier = Modifier.testTag("folderTemplateRemove-$folderId"),
                ) { Text("Remove") }
            },
            modifier = Modifier.testTag("folderTemplate-$folderId"),
        )
    }
    ListItem(
        headlineContent = { Text(if (named) graph.name else "Add Folder Template…") },
        supportingContent = if (named) {
            { Text("Add Folder Template…") }
        } else if (rows.isEmpty()) {
            { Text("No folder has a template yet") }
        } else {
            null
        },
        trailingContent = { Text("›", style = MaterialTheme.roles.rowLabel) },
        modifier = Modifier.settingRow(settingId("Folder Templates")).testTag("folderTemplateAdd-${graph.localId}")
            .clickable(enabled = state.known, role = Role.Button, onClick = trackedClick("settings.templates.folder-template-add") { pickingFolder = true }),
    )
    if (pickingFolder) {
        FolderPickerSheet(
            title = "Folder Template",
            choices = choices,
            current = null,
            onPick = { id ->
                pickingFolder = false
                if (id != null) picking = id
            },
            onDismiss = { pickingFolder = false },
        )
    }
    picking?.let { folderId ->
        TemplatePickerSheet(
            graph = graph,
            mode = TemplatePickerMode.FOLDER,
            title = "Template for “${app.penmoss.ui.bases.folderPathOf(folders.orEmpty(), folderId) ?: "Folder"}”",
            onPick = { template ->
                picking = null
                graph.changeSetting(FOLDER_TEMPLATE_PREFIX + folderId, JsonPrimitive(template.id))
            },
            onChooseFolder = { picking = null },
            onDismiss = { picking = null },
        )
    }
}
