package app.penmoss.ui.note

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import app.penmoss.NotebookGraph
import app.penmoss.editor.EditorWebView
import app.penmoss.engine.bridge.BlockPlugin
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.ui.plugins.rememberPlugins

/**
 * The plug-ins whose blocks the note's page offers (PEN-296 T10): those on here that add any, a
 * notebook plug-in's files as the engine page read them (a shipped one's are the APK's). Sent
 * whenever they change and each time the page is ready (a new or reloaded page holds none).
 * Answers each plug-in's name by its id, for a block editor's Open Link? (A1820).
 */
@Composable
internal fun rememberNoteBlocks(graph: NotebookGraph, channel: EditorWebView.Channel, ready: Boolean): Map<String, String> {
    val plugins = rememberPlugins(graph)
    val summary = plugins.summary
    LaunchedEffect(graph, summary, ready) {
        if (summary == null || !ready) return@LaunchedEffect
        val entries = summary.plugins
            .filter { it.status == "on" && it.blocks.isNotEmpty() }
            .mapNotNull { plugin ->
                if (plugin.shipped) {
                    BlockPlugin(plugin.id, null)
                } else {
                    // A notebook plug-in whose files can't be read now offers no blocks.
                    val folder = plugin.folder ?: return@mapNotNull null
                    runCatching { graph.api.pluginBundle(folder) }.getOrNull()?.let { BlockPlugin(plugin.id, it) }
                }
            }
        channel.send(PluginProtocol.encode(ToPlugin.BlockPlugins(entries)))
    }
    return summary?.plugins.orEmpty().associate { it.id to it.name }
}
