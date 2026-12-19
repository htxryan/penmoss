package app.penmoss.ui.note

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.editor.EditorWebView
import app.penmoss.engine.bridge.BlockPlugin
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.ui.plugins.NotebookPluginSettings
import app.penmoss.ui.plugins.rememberPlugins

/**
 * The plugins whose blocks, editor services or app features the note's page offers (PEN-296 T10;
 * API 2, PEN-367; PEN-389): those on here that add any, a notebook plugin's files as the engine page read them
 * (a shipped one's are the APK's), each one's settings in the notebook, and the notebook's time
 * zone. Sent whenever they change and each time the page is ready (a new or reloaded page holds
 * none).
 * Answers each plugin's name by its id, for a block editor's Open Link? (A1820).
 */
@Composable
internal fun rememberNoteBlocks(graph: NotebookGraph, channel: EditorWebView.Channel, ready: Boolean): Map<String, String> {
    val plugins = rememberPlugins(graph)
    val summary = plugins.summary
    val settings by graph.settings.collectAsStateWithLifecycle()
    val timeZone = settings.settings.timeZone
    val own = settings.settings.values
    LaunchedEffect(graph, summary, ready, own, timeZone) {
        if (summary == null || !ready) return@LaunchedEffect
        val entries = summary.plugins
            // The app's features a plugin turns on (PEN-389) too: the page draws key links by Note Keys.
            .filter { it.status == "on" && (it.blocks.isNotEmpty() || it.service || it.features.isNotEmpty()) }
            .mapNotNull { plugin ->
                val values = NotebookPluginSettings.valuesOf(plugin, own)
                if (plugin.shipped) {
                    BlockPlugin(plugin.id, null, values)
                } else {
                    // A notebook plugin whose files can't be read now offers nothing.
                    val folder = plugin.folder ?: return@mapNotNull null
                    runCatching { graph.api.pluginBundle(folder) }.getOrNull()?.let { BlockPlugin(plugin.id, it, values) }
                }
            }
        channel.send(PluginProtocol.encode(ToPlugin.BlockPlugins(entries, timeZone)))
    }
    return summary?.plugins.orEmpty().associate { it.id to it.name }
}
