package app.penmoss.ui.bases

import android.net.Uri
import android.webkit.WebView
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.editor.EditorWebView
import app.penmoss.editor.PluginPage
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.readableTheme
import app.penmoss.ui.plugins.OpenLinkDialog
import kotlinx.serialization.json.JsonObject

/**
 * A plugin's layout of the view shown (PEN-376), such as a Map: the plugin page in a WebView of
 * its own, never the note's editor page, with the plugin's frame started by the shared code the
 * Mac's base page runs. It gets the view's rows ([layoutState], core's `LayoutState` from the
 * engine page) and again whenever they change; it can open one of the view's notes, write its own
 * options' keys of the view, and say something or ask to open a link, as an item's frame can.
 */
@Composable
internal fun BasePluginLayout(
    graph: NotebookGraph,
    state: BaseScreenState,
    viewId: String,
    choice: PluginLayoutChoice,
    layoutState: JsonObject,
    onOpenNote: (String) -> Unit,
    say: (Said) -> Unit,
) {
    val key = listOf(state.baseId, viewId, choice.plugin.id, choice.layout.type)
    val channel = remember(key) { EditorWebView.Channel() }
    val frames = remember(key) { PluginPage.PluginFrames() }
    var webView by remember(key) { mutableStateOf<android.view.View?>(null) }
    var failed by remember(key) { mutableStateOf<String?>(null) }
    var link by remember(key) { mutableStateOf<String?>(null) }
    val latest by rememberUpdatedState(layoutState)
    // The plugin and the view's rows, once; then the rows again as they change.
    LaunchedEffect(channel) {
        val files = if (choice.plugin.shipped) null else choice.plugin.folder?.let { graph.api.pluginBundle(it) }
        channel.send(PluginProtocol.encode(ToPlugin.BaseView(state.baseId, choice.plugin.id, choice.layout.type, files, latest)))
    }
    LaunchedEffect(channel, layoutState) {
        channel.send(PluginProtocol.encode(ToPlugin.BaseViewState(state.baseId, layoutState)))
    }
    // The app's theme, as an item's page gets it (A305): the frame follows it.
    val appearance by graph.device.appearance.collectAsStateWithLifecycle()
    val dark = appearance.isDark(isSystemInDarkTheme())
    LaunchedEffect(channel, appearance.theme, dark) {
        appearance.theme?.let { channel.send(BridgeProtocol.encode(ToEditor.Theme(readableTheme(it), if (dark) "dark" else "light"))) }
    }
    DisposableEffect(key) {
        onDispose {
            frames.clear()
            (webView as? WebView)?.destroy()
            webView = null
        }
    }
    failed?.let {
        EmptyMessage("${choice.plugin.name} couldn’t show this view: ${it.trimEnd('.')}.", Modifier.testTag("baseLayoutProblem"))
        return
    }
    Box(Modifier.fillMaxSize()) {
        androidx.compose.runtime.key(key) {
            AndroidView(
                factory = { context ->
                    graph.device.pluginPages.create(
                        context,
                        channel,
                        frames,
                        onMessage = { raw ->
                            when (val own = PluginProtocol.decodeFromPlugin(raw)) {
                                is FromPlugin.Shown -> if (!own.shown) failed = own.why ?: "it didn’t start"
                                is FromPlugin.OpenNote -> onOpenNote(own.id)
                                is FromPlugin.Toast -> say(Said(own.text, if (own.error) SnackbarTone.Error else SnackbarTone.Done))
                                is FromPlugin.OpenLink -> if (link == null) link = own.url
                                is FromPlugin.BaseViewSettings -> state.setLayoutSettings(viewId, own.settings)
                                // Frames are taken by the page's listener as it registers each one; the rest are an item's.
                                else -> Unit
                            }
                        },
                        onRendererGone = { failed = "the page stopped" },
                        // A base's layout shows no attachments.
                        attachment = { _, _ -> null },
                        chooseFiles = { it.onReceiveValue(null) },
                    ).also { webView = it }
                },
                modifier = Modifier.fillMaxSize().testTag("baseLayoutFrame"),
            )
        }
    }
    link?.let { url ->
        val context = LocalContext.current
        OpenLinkDialog(choice.plugin.name, url, onOpen = {
            link = null
            EditorWebView.openExternally(context, Uri.parse(url))
        }) { link = null }
    }
}
