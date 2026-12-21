package app.penmoss.ui.bases

import android.content.res.Configuration
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.AbsoluteLayout
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.penmoss.NotebookGraph
import app.penmoss.editor.EditorWebView
import app.penmoss.editor.PluginPage
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.LayoutBox
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.ui.common.readableTheme
import app.penmoss.ui.plugins.PluginsModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlin.math.roundToInt

/**
 * A plugin's layout of a base a note shows, such as a Map (PEN-375 B6): the plugin's page in a
 * WebView of its own, as the base's screen shows it, never the note's editor page, laid over the
 * embed's place in the note. It is a child of the note's WebView, placed in the page's own
 * coordinates, so it scrolls with the note with nothing to keep in step; the page says again
 * where the embed is whenever the text above it or the width changes. What it shows is read-only
 * here (B5): a change to the view's options is the base's own screen's.
 */
@Suppress("DEPRECATION") // AbsoluteLayout: what a WebView lays its children out with, in its content's coordinates.
internal class NoteBaseLayouts(
    private val graph: NotebookGraph,
    private val noteId: String,
    private val scope: CoroutineScope,
    /** The note's WebView, once made. */
    private val webView: () -> View?,
    /** Posts one JSON message to the note's page. */
    private val send: (String) -> Unit,
    private val onOpenNote: (String) -> Unit,
    private val notify: (String) -> Unit,
) {
    private class Shown(
        val view: View,
        val channel: EditorWebView.Channel,
        val frames: PluginPage.PluginFrames,
        val pageId: String,
    )

    private var choices: Map<String, PluginLayoutChoice>? = null
    /** The page's latest word on each layout: its box and rows, until its page is made. */
    private val latest = HashMap<Long, FromEditor.BaseLayout>()
    private val shown = HashMap<Long, Shown>()
    private var theme: Job? = null
    private var hidden = false
    private var stopped = false

    /** A link a layout's frame asks to open, and the plugin's name: the note screen asks first. */
    var link by mutableStateOf<Pair<String, String>?>(null)

    /** Each layout type of a plugin that is on here, with the options it reads: what the engine draws embeds with. */
    suspend fun layouts(): Map<String, List<JsonObject>> =
        loaded().filterValues { it.on }.mapValues { (_, choice) -> choice.layout.options }

    private suspend fun loaded(): Map<String, PluginLayoutChoice> =
        // Kept once read; a failed read (the notebook still opening) is tried again next time.
        choices ?: attempt { pluginLayouts(PluginsModel(graph).summary().plugins) }.getOrNull()?.also { choices = it } ?: emptyMap()

    /** A message from the note's page; only `baseLayout` and `baseLayoutGone` are this class's. */
    fun onPageMessage(raw: String) {
        if (stopped || !raw.contains("\"baseLayout")) return
        when (val message = BridgeProtocol.decodeFromEditor(raw)) {
            is FromEditor.BaseLayout -> received(message)
            is FromEditor.BaseLayoutGone -> drop(message.id)
            else -> Unit
        }
    }

    private fun received(message: FromEditor.BaseLayout) {
        val before = latest[message.id]
        latest[message.id] = message.copy(box = message.box ?: before?.box, state = message.state ?: before?.state)
        val own = shown[message.id]
        if (own != null) {
            message.box?.let { place(own.view, it) }
            message.state?.let { own.channel.send(PluginProtocol.encode(ToPlugin.BaseViewState(own.pageId, it))) }
            return
        }
        if (before == null) scope.launch { show(message.id) }
    }

    /** Makes layout [id]'s page, once the plugins are read; the page's latest word is what it shows. */
    private suspend fun show(id: Long) {
        val asked = latest[id] ?: return
        val choice = loaded()[asked.viewType]?.takeIf { it.on }
        if (choice == null) {
            failed(id, "This layout shows in the base. Open Base to see it.")
            return
        }
        val files = if (choice.plugin.shipped) null else choice.plugin.folder?.let { attempt { graph.api.pluginBundle(it) }.getOrNull() }
        val now = latest[id] ?: return
        val parent = webView() as? ViewGroup
        val state = now.state
        val box = now.box
        if (stopped || parent == null || state == null || box == null) return
        val channel = EditorWebView.Channel()
        val frames = PluginPage.PluginFrames()
        val pageId = now.baseId ?: noteId
        val view = graph.device.pluginPages.create(
            parent.context,
            channel,
            frames,
            onMessage = { raw ->
                when (val message = PluginProtocol.decodeFromPlugin(raw)) {
                    is FromPlugin.Shown -> if (!message.shown) failed(id, "${choice.plugin.name} couldn’t show this view: ${(message.why ?: "it didn’t start").trimEnd('.')}.")
                    is FromPlugin.OpenNote -> onOpenNote(message.id)
                    is FromPlugin.Toast -> notify(message.text)
                    is FromPlugin.OpenLink -> if (link == null) link = choice.plugin.name to message.url
                    // Read-only in a note (B5): the view's options change on the base's own screen.
                    else -> Unit
                }
            },
            onRendererGone = { failed(id, "${choice.plugin.name} couldn’t show this view: the page stopped.") },
            attachment = { _, _ -> null },
            chooseFiles = { it.onReceiveValue(null) },
        )
        view.visibility = if (hidden) View.INVISIBLE else View.VISIBLE
        place(view, box, parent)
        shown[id] = Shown(view, channel, frames, pageId)
        channel.send(PluginProtocol.encode(ToPlugin.BaseView(pageId, choice.plugin.id, choice.layout.type, files, state)))
        followTheme()
        sendTheme(channel)
    }

    /** Lays [view] over [box] (CSS pixels of the note's page), in the WebView's content coordinates. */
    private fun place(view: View, box: LayoutBox, parent: ViewGroup? = null) {
        val density = view.resources.displayMetrics.density
        val params = AbsoluteLayout.LayoutParams(
            (box.width * density).roundToInt(),
            (box.height * density).roundToInt(),
            (box.x * density).roundToInt(),
            (box.y * density).roundToInt(),
        )
        if (parent != null) parent.addView(view, params) else view.layoutParams = params
    }

    /** The app's theme, as the base's screen gives its layout's page (A305). */
    private fun followTheme() {
        if (theme != null) return
        theme = scope.launch {
            graph.device.appearance.collect {
                for (own in shown.values) sendTheme(own.channel)
            }
        }
    }

    private fun sendTheme(channel: EditorWebView.Channel) {
        val appearance = graph.device.appearance.value
        val theme = appearance.theme ?: return
        val view = webView() ?: return
        val systemDark = (view.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val dark = appearance.isDark(systemDark)
        channel.send(BridgeProtocol.encode(ToEditor.Theme(readableTheme(theme), if (dark) "dark" else "light")))
    }

    private fun failed(id: Long, why: String) {
        if (stopped || !latest.containsKey(id)) return
        remove(id)
        send(BridgeProtocol.encode(ToEditor.BaseLayoutFailed(noteId, id, why)))
    }

    private fun drop(id: Long) {
        latest.remove(id)
        remove(id)
    }

    private fun remove(id: Long) {
        val own = shown.remove(id) ?: return
        own.frames.clear()
        (own.view.parent as? ViewGroup)?.removeView(own.view)
        (own.view as? WebView)?.destroy()
    }

    /** Hidden while something of the note's page is drawn over its text: a drawing, a picture's lightbox. */
    fun hide(hide: Boolean) {
        hidden = hide
        for (own in shown.values) own.view.visibility = if (hide) View.INVISIBLE else View.VISIBLE
    }

    /** The note's page is gone or closing: every layout's page goes with it. */
    fun stop() {
        stopped = true
        theme?.cancel()
        theme = null
        for (id in shown.keys.toList()) remove(id)
        latest.clear()
    }
}
