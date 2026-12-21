package app.penmoss.ui.note

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.editor.EditorWebView
import app.penmoss.engine.api.PluginsSummary
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.BlockPlugin
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.ui.plugins.NotebookPluginSettings
import app.penmoss.ui.plugins.rememberPlugins
import kotlinx.serialization.json.JsonObject

/** Loads notebook plugin bundles for the open editor page (PEN-296 T10, PEN-412). */
internal class NoteBlocksLoader(private val graph: NotebookGraph) {
    suspend fun loadEntries(summary: PluginsSummary, own: JsonObject): List<BlockPlugin> =
        summary.plugins
            // The app's features a plugin turns on (PEN-389) too: the page draws key links by Note Keys.
            .filter { it.status == "on" && (it.blocks.isNotEmpty() || it.service || it.features.isNotEmpty()) }
            .mapNotNull { plugin ->
                val values = NotebookPluginSettings.valuesOf(plugin, own)
                if (plugin.shipped) {
                    BlockPlugin(plugin.id, null, values)
                } else {
                    // A notebook plugin whose files can't be read now offers nothing.
                    val folder = plugin.folder ?: return@mapNotNull null
                    attempt { graph.api.pluginBundle(folder) }.getOrNull()?.let { BlockPlugin(plugin.id, it, values) }
                }
            }
}

/**
 * The plugins whose blocks, editor services or app features the note's page offers (PEN-296 T10;
 * API 2, PEN-367; PEN-389). Answers each plugin's name by its id, for a block editor's Open Link? (A1820).
 */
@Composable
internal fun rememberNoteBlocks(graph: NotebookGraph, channel: EditorWebView.Channel, ready: Boolean): Map<String, String> {
    val loader = remember(graph) { NoteBlocksLoader(graph) }
    val plugins = rememberPlugins(graph)
    val summary = plugins.summary
    val settings by graph.settings.collectAsStateWithLifecycle()
    val timeZone = settings.settings.timeZone
    val own = settings.settings.values
    LaunchedEffect(loader, summary, ready, own, timeZone) {
        if (summary == null || !ready) return@LaunchedEffect
        val entries = loader.loadEntries(summary, own)
        channel.send(PluginProtocol.encode(ToPlugin.BlockPlugins(entries, timeZone)))
    }
    return summary?.plugins.orEmpty().associate { it.id to it.name }
}
