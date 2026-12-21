package app.penmoss.ui.plugins

import android.net.Uri
import android.webkit.WebView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.Analytics
import app.penmoss.data.throttled
import app.penmoss.editor.EditorWebView
import app.penmoss.editor.NoteEditorController
import app.penmoss.editor.PluginPage
import app.penmoss.engine.api.PluginSummary
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.DraftSource
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PageAccessEntry
import app.penmoss.engine.bridge.PluginPanel
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.readableTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray

/**
 * The plugin page for one item (PEN-296 T4, P6): its WebView, the controller that syncs the item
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

    /** A page's prompt while it asks (PEN-297 T7), and Page Permissions…' list while it shows. */
    var ask by mutableStateOf<FromPlugin.AskAccess?>(null)
    var permissions by mutableStateOf<List<PageAccessEntry>?>(null)

    /** Live Page Data… state while the dialog is open (PEN-342 T5). */
    var pageData by mutableStateOf<FromPlugin.PageData?>(null)

    /** Pre-filled Page Chat draft from `penmoss.chat.send()` when no session was connected (PEN-342 T4). */
    var chatDraft by mutableStateOf<String?>(null)

    /** Page Permissions…: the page answers with what it asks, each on or off here. */
    fun askPermissions() {
        channel.send(PluginProtocol.encode(ToPlugin.PagePermissions(id)))
    }

    /** Page Data…: requests live CRDT data snapshots while open. */
    fun openPageData() {
        channel.send(PluginProtocol.encode(ToPlugin.PageData(id, watch = true)))
    }

    fun closePageData() {
        pageData = null
        channel.send(PluginProtocol.encode(ToPlugin.PageData(id, watch = false)))
    }

    fun showPanel(next: String?) {
        panel = next
        channel.send(PluginProtocol.encode(ToPlugin.Panel(id, next)))
    }

    /** Reads a notebook plugin's bundle files; null for shipped plugins. */
    suspend fun loadPluginBundle(plugin: PluginSummary): JsonArray? =
        if (plugin.shipped) null else plugin.folder?.let { graph.api.pluginBundle(it) }

    /** Answers a page's data call from the notebook engine. */
    suspend fun answerPageData(request: FromPlugin.Data) {
        val reply = attempt {
            ToPlugin.DataReply(request.id, graph.api.pageData(request.method, request.params), null)
        }.getOrElse { error ->
            ToPlugin.DataReply(request.id, null, error.message?.take(500) ?: "This phone couldn’t answer")
        }
        channel.send(PluginProtocol.encode(reply))
    }

    /** Renames this plugin item through the notebook engine. */
    suspend fun rename(name: String): Result<Unit> =
        attempt {
            graph.api.renameItem(id, name)
            graph.sync.requestSync()
        }
}

@Composable
internal fun PluginItemView(
    graph: NotebookGraph,
    page: PluginItemPage,
    title: String,
    plugin: PluginSummary,
    kind: String,
    controller: NoteEditorController,
    onOpenNote: (String) -> Unit,
    say: (Said) -> Unit,
) {
    // Which plugin shows it, with a notebook plugin's files as the engine page read them.
    LaunchedEffect(page, plugin.id, plugin.folder) {
        val files = page.loadPluginBundle(plugin)
        // What a page may reach on this phone (PEN-297 T7), before its frames open.
        page.channel.send(PluginProtocol.encode(ToPlugin.PageGrant(page.id, graph.store.settings.pageGrant(page.id))))
        page.channel.send(PluginProtocol.encode(ToPlugin.Plugin(page.id, kind, plugin.id, files)))
    }
    // The notebook's notes changed: a base a page watches is queried again.
    LaunchedEffect(page) {
        graph.database.throttled("notes") { Unit }.drop(1).collect {
            page.channel.send(PluginProtocol.encode(ToPlugin.DataChanged))
        }
    }
    val scope = rememberCoroutineScope()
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
    val picker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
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
                            // Lines or an element (PEN-297 T8): the page sent that draft already.
                            if (!own.placed) controller.comments.startDraft(DraftSource.NOTE)
                        }
                        is FromPlugin.Reveal -> {
                            page.comments = true
                            controller.comments.setActive(own.thread)
                        }
                        is FromPlugin.ChatSent -> {
                            Analytics.record("click", "page.chat.page-send")
                            graph.sync.requestSync()
                            say(Said("Sent to Chat", SnackbarTone.Done))
                        }
                        is FromPlugin.OpenChat -> {
                            Analytics.record("click", "page.chat.page-send")
                            page.chatDraft = own.draft
                        }
                        // Taken by the page's listener as it registers each frame.
                        is FromPlugin.Frame -> Unit
                        // A base layout's (PEN-376): the base screen takes it, never an item's page.
                        is FromPlugin.BaseViewSettings -> Unit
                        is FromPlugin.AskAccess -> page.ask = own
                        is FromPlugin.PagePermissions -> page.permissions = own.items
                        is FromPlugin.PageData -> page.pageData = own
                        is FromPlugin.SavePageGrant -> scope.launch { graph.store.settings.keepPageGrant(own.noteId, own.grant) }
                        // A data call the page was allowed: the engine page answers it.
                        is FromPlugin.Data -> scope.launch { page.answerPageData(own) }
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
    page.ask?.let { ask ->
        PageAccessDialog(ask.title, ask.items) { allow ->
            page.ask = null
            page.channel.send(PluginProtocol.encode(ToPlugin.AccessAnswer(ask.noteId, allow)))
        }
    }
    page.permissions?.let { items ->
        PagePermissionsDialog(
            items,
            onSave = { on -> page.channel.send(PluginProtocol.encode(ToPlugin.SetPagePermissions(page.id, on))) },
            onDismiss = { page.permissions = null },
        )
    }
    page.pageData?.let { data ->
        PageDataDialog(
            title = title,
            snapshot = data.snapshot,
            bytes = data.bytes,
            onDeleteKey = { key, shared ->
                page.channel.send(PluginProtocol.encode(ToPlugin.DeletePageDataKey(page.id, key, shared)))
            },
            onDeleteRecord = { collection, recordId ->
                page.channel.send(PluginProtocol.encode(ToPlugin.DeletePageDataRecord(page.id, collection, recordId)))
            },
            onClear = {
                page.channel.send(PluginProtocol.encode(ToPlugin.ClearPageData(page.id)))
            },
            onDismiss = { page.closePageData() },
        )
    }
    page.link?.let { url ->
        val context = LocalContext.current
        OpenLinkDialog(plugin.name, url, onOpen = {
            page.link = null
            EditorWebView.openExternally(context, Uri.parse(url))
        }) { page.link = null }
    }
}

/** Open Link? (A1820): a plugin's link opens only once you've seen where it goes, as on the Mac. */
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
