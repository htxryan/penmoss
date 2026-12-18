package app.penmoss.ui.plugins

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.engine.settings.PluginFeatures

/**
 * The app's features a built-in plugin turns on (PEN-389), in Compose: whether one is on where it
 * applies, the note's notebook for a note's feature, the Primary Notebook for the whole app's.
 * Off until read, as every plugin starts.
 */
@Composable
internal fun rememberFeatureOn(graph: NotebookGraph, feature: String): Boolean {
    val flow = remember(graph, feature) {
        if (feature in PluginFeatures.APP_WIDE) graph.device.appFeatureOn(feature) else graph.featureOn(feature)
    }
    val on by flow.collectAsStateWithLifecycle(false)
    return on
}

/** Whether a feature of the whole app is on: its plugin in the Primary Notebook. */
@Composable
internal fun rememberAppFeatureOn(device: DeviceGraph, feature: String): Boolean {
    val flow = remember(device, feature) { device.appFeatureOn(feature) }
    val on by flow.collectAsStateWithLifecycle(false)
    return on
}

/** The commands each feature brings: gone from Search's actions while it is off. */
internal val FEATURE_COMMANDS: Map<String, String> = mapOf(
    "app.symbols" to PluginFeatures.LINE_SYMBOLS,
    "note.footnotesPanel" to PluginFeatures.FOOTNOTES_TAB,
    "app.homepage" to PluginFeatures.HOMEPAGE,
    "note.setHomepage" to PluginFeatures.HOMEPAGE,
)

/** The commands of the features that are off for [graph]'s screens now. */
@Composable
internal fun rememberCommandsOff(graph: NotebookGraph): Set<String> {
    val symbols = rememberFeatureOn(graph, PluginFeatures.LINE_SYMBOLS)
    val footnotes = rememberFeatureOn(graph, PluginFeatures.FOOTNOTES_TAB)
    val homepage = rememberFeatureOn(graph, PluginFeatures.HOMEPAGE)
    val on = mapOf(
        PluginFeatures.LINE_SYMBOLS to symbols,
        PluginFeatures.FOOTNOTES_TAB to footnotes,
        PluginFeatures.HOMEPAGE to homepage,
    )
    return remember(on) { FEATURE_COMMANDS.filterValues { on[it] != true }.keys }
}
