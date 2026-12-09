package app.penmoss.ui.plugins

import android.net.Uri
import android.webkit.WebView
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Stable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.editor.EditorWebView
import app.penmoss.editor.NoteEditorController
import app.penmoss.editor.PluginPage
import app.penmoss.engine.api.PluginSummary
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.DraftSource
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PluginPanel
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.readableTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking

/**
 * The plug-in page for one item (PEN-296 T4, P6): its WebView, the controller that syncs the item
 * with Room as a note's does, and what the page's frames ask of the app. Held by the item screen,
 * which shows its Comments and panels.
 */
@Stable
internal class PluginItemPage(val graph: NotebookGraph, val id: String) {
    val channel = EditorWebView.Channel()
    val frames = PluginPage.PluginFrames()
    var view: android.view.View? = null

    /** Whether the viewer shows (null until the page says), why not, and the kind's panels. */
    var shown by mutableStateOf<Boolean?>(null)
    var why by mutableStateOf<String?>(null)
    var panels by mutableStateOf<List<PluginPanel>>(emptyList())

    /** The panel shown under the viewer, if any. */
    var panel by mutableStateOf<String?>(null)
        private set

    /** The view picked for the item (PEN-297 T6); null: the kind's first that fits. */
    var itemView by mutableStateOf<String?>(null)

    /** The Comments sheet is open. */
    var comments by mutableStateOf(false)

    /** The link a frame asked to open, while Open Link? asks (A1820); others meanwhile are dropped. */
    var link by mutableStateOf<String?>(null)

    fun showPanel(next: String?) {
        panel = next
        channel.send(PluginProtocol.encode(ToPlugin.Panel(id, next)))
    }
}

@Composable
internal fun PluginItemView(
    graph: NotebookGraph,
    page: PluginItemPage,
    plugin: PluginSummary,
    kind: String,
    controller: NoteEditorController,
    onOpenNote: (String) -> Unit,
    say: (Said) -> Unit,
) {
    // Which plug-in shows it, with a notebook plug-in's files as the engine page read them.
    LaunchedEffect(page, plugin.id, plugin.folder) {
        val files = if (plugin.shipped) null else plugin.folder?.let { graph.api.pluginBundle(it) }
        page.channel.send(PluginProtocol.encode(ToPlugin.Plugin(page.id, kind, plugin.id, files)))
    }
    // The app's theme, as the editor's page gets it (A305): the frames follow it.
    val appearance by graph.device.appearance.collectAsStateWithLifecycle()
    val dark = appearance.isDark(isSystemInDarkTheme())
    LaunchedEffect(page, appearance.theme, dark) {
        appearance.theme?.let {
            page.channel.send(BridgeProtocol.encode(ToEditor.Theme(readableTheme(it), if (dark) "dark" else "light")))
        }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(page, lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) controller.flush()
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            // The item's last edits are stored before the WebView goes.
            graph.device.launchReporting(Dispatchers.Main.immediate) {
                controller.close()
                page.frames.clear()
                (page.view as? WebView)?.destroy()
                page.view = null
            }
        }
    }
    // A page's file input (PEN-297 T6): the document picker, its answer back to the waiting frame.
    var waiting by remember { mutableStateOf<android.webkit.ValueCallback<Array<Uri>>?>(null) }
    val picker = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        waiting?.onReceiveValue(uris.toTypedArray())
        waiting = null
    }
    AndroidView(
        factory = { context ->
            graph.device.pluginPages.create(
                context,
                page.channel,
                page.frames,
                onMessage = { raw ->
                    when (val own = PluginProtocol.decodeFromPlugin(raw)) {
                        null -> controller.onPageMessage(raw)
                        is FromPlugin.Shown -> {
                            page.shown = own.shown
                            page.why = own.why
                            page.panels = own.panels
                        }
                        is FromPlugin.Toast -> say(Said(own.text, if (own.error) SnackbarTone.Error else SnackbarTone.Done))
                        is FromPlugin.OpenNote -> onOpenNote(own.id)
                        is FromPlugin.OpenLink -> if (page.link == null) page.link = own.url
                        is FromPlugin.Compose -> {
                            page.comments = true
                            controller.comments.startDraft(DraftSource.NOTE)
                        }
                        is FromPlugin.Reveal -> {
                            page.comments = true
                            controller.comments.setActive(own.thread)
                        }
                        // Taken by the page's listener as it registers each frame.
                        is FromPlugin.Frame -> Unit
                    }
                },
                onRendererGone = { page.shown = false },
                attachment = { sha, ext ->
                    // On the WebView's own thread, which may wait for the file to arrive.
                    runBlocking { graph.attachments.document("attachments/$sha.$ext") }
                },
                chooseFiles = { callback ->
                    waiting?.onReceiveValue(null)
                    waiting = callback
                    picker.launch(arrayOf("*/*"))
                },
            ).also { page.view = it }
        },
        modifier = Modifier.fillMaxSize().testTag("pluginItemViewer"),
    )
    page.link?.let { url ->
        val context = LocalContext.current
        OpenLinkDialog(plugin.name, url, onOpen = {
            page.link = null
            EditorWebView.openExternally(context, Uri.parse(url))
        }) { page.link = null }
    }
}

/** Open Link? (A1820): a plug-in's link opens only once you've seen where it goes, as on the Mac. */
@Composable
internal fun OpenLinkDialog(name: String, url: String, onOpen: () -> Unit, onCancel: () -> Unit) {
    ConfirmDialog(
        title = "Open Link?",
        body = "$name wants to open this link in your browser:\n$url",
        confirmLabel = "Open",
        confirmEvent = "plugin.open-link.confirm",
        cancelEvent = "plugin.open-link.cancel",
        onConfirm = onOpen,
        onDismiss = onCancel,
        bodyTag = "pluginLinkBody",
        confirmTag = "pluginLinkOpen",
        cancelTag = "pluginLinkCancel",
        dialog = "pluginOpenLink",
    )
}
