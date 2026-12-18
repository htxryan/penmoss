package app.penmoss.ui.bases

import android.os.Looper
import android.view.View
import android.widget.AbsoluteLayout
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.webkit.JavaScriptExecutionException
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewOutcomeReceiver
import app.penmoss.DeviceGraph
import app.penmoss.NotebookGraph
import app.penmoss.TestGraphs
import app.penmoss.data.PenmossDatabase
import app.penmoss.editor.EditorWebView
import app.penmoss.engine.api.HttpPenmossApi
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.PluginLayoutSummary
import app.penmoss.engine.api.PluginSummary
import app.penmoss.engine.api.PluginsSummary
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.LayoutBox
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToEditor
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.stopMainScope
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

/**
 * A plugin's layout in a note (PEN-375 B6): its own page, laid over the embed's place inside the
 * note's WebView so it scrolls with the note, moved when the page says the embed moved, given
 * the view's rows as they change, and gone with the embed; a layout of a plugin that's off says so.
 */
@RunWith(AndroidJUnit4::class)
class NoteBaseLayoutsTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val note = "01JD2Z7Q8R4T6Y8W0E2R4T6YB1"
    private val base = "01JD2Z7Q8R4T6Y8W0E2R4T6YB4"

    private val maps = PluginSummary(
        id = "app.penmoss.maps",
        name = "Maps",
        version = "1.0.0",
        author = "Penmoss",
        description = "Maps of notes.",
        shipped = true,
        status = "on",
        adds = "Map layout",
        layouts = listOf(PluginLayoutSummary("map", "Map", options = listOf(JsonObject(mapOf("key" to JsonPrimitive("coordinates"), "type" to JsonPrimitive("property")))))),
    )
    private var plugins = listOf(maps)
    private val api = object : NotebookApi by HttpPenmossApi("http://127.0.0.1:9/", OkHttpClient()) {
        override suspend fun plugins(states: String) = PluginsSummary(plugins)
    }

    /** Each layout page made, as the WebView's page would see its channel. */
    private val pages = mutableListOf<Pair<View, EditorWebView.Channel>>()
    private val device = DeviceGraph(
        context,
        database = PenmossDatabase.inMemory(context),
        box = TestGraphs.box,
        pluginPages = app.penmoss.editor.PluginPages { made, channel, _, _, _, _, _ ->
            View(made).also { pages += it to channel }
        },
    )
    private val graph = NotebookGraph(context, device, PenmossDatabase.inMemory(context), "local-test", "01JBN00000000000000000TEST", "Work", api)

    /** The note's WebView, stood in for by the layout it is. */
    @Suppress("DEPRECATION")
    private val page = AbsoluteLayout(context)
    private val toPage = mutableListOf<ToEditor>()
    private val layouts = NoteBaseLayouts(graph, note, device.scope, { page }, { toPage += BridgeProtocol.decodeToEditor(it)!! }, {}, {})

    @After
    fun close() {
        layouts.stop()
        stopMainScope(device.scope)
        graph.database.close()
        device.database.close()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun say(message: FromEditor) {
        layouts.onPageMessage(BridgeProtocol.encode(message))
        idle()
    }

    /** What the app sent a layout's page, decoded. */
    private fun sentTo(channel: EditorWebView.Channel): List<ToPlugin?> {
        val out = mutableListOf<ToPlugin?>()
        channel.attach(object : JavaScriptReplyProxy() {
            override fun postMessage(message: String) {
                out += runCatching { PluginProtocol.decodeToPlugin(message) }.getOrNull()
            }

            override fun postMessage(arrayBuffer: ByteArray) = Unit

            override fun executeJavaScript(script: String, callback: WebViewOutcomeReceiver<String, JavaScriptExecutionException>?) = Unit
        })
        return out
    }

    /** A layout's state as the page sends it: the plugin's page reads its view and rows. */
    private val rows = JsonObject(
        mapOf(
            "view" to JsonObject(mapOf("id" to JsonPrimitive("v1"), "name" to JsonPrimitive("Map"), "type" to JsonPrimitive("map"), "settings" to JsonObject(emptyMap()))),
            "rows" to JsonArray(emptyList()),
        ),
    )

    @Test
    @Suppress("DEPRECATION")
    fun aLayoutsPageSitsOverItsEmbedMovesWithItAndGoesWithIt() {
        assertEquals(mapOf("map" to maps.layouts.single().options), runBlocking { layouts.layouts() })
        say(FromEditor.BaseLayout(note, 1, "map", base, rows, LayoutBox(16, 420, 360, 400)))
        assertEquals(1, page.childCount)
        val (view, channel) = pages.single()
        val density = context.resources.displayMetrics.density
        fun at() = (view.layoutParams as AbsoluteLayout.LayoutParams).let { listOf(it.x, it.y, it.width, it.height) }
        assertEquals(listOf(16, 420, 360, 400).map { Math.round(it * density) }, at())
        val sent = sentTo(channel)
        val shown = sent.filterIsInstance<ToPlugin.BaseView>().single()
        assertEquals(listOf(base, "app.penmoss.maps", "map"), listOf(shown.noteId, shown.pluginId, shown.layout))

        // Text above it grew: it moves down. The rows changed: its page is told.
        say(FromEditor.BaseLayout(note, 1, "map", base, box = LayoutBox(16, 480, 360, 400)))
        assertEquals(listOf(16, 480, 360, 400).map { Math.round(it * density) }, at())
        say(FromEditor.BaseLayout(note, 1, "map", base, state = rows))
        assertTrue(sent.any { it is ToPlugin.BaseViewState && it.noteId == base })
        assertEquals(1, pages.size)

        // Hidden while a drawing covers the note, and back after.
        layouts.hide(true)
        assertEquals(View.INVISIBLE, view.visibility)
        layouts.hide(false)
        assertEquals(View.VISIBLE, view.visibility)

        say(FromEditor.BaseLayoutGone(note, 1))
        assertEquals(0, page.childCount)
        assertTrue(toPage.isEmpty())
    }

    @Test
    fun aLayoutOfAPluginThatsOffSaysSoInItsPlace() {
        plugins = listOf(maps.copy(status = "off"))
        // A plugin that is off draws nothing, so the engine is given none of its layouts.
        assertEquals(emptyMap<String, List<JsonObject>>(), runBlocking { layouts.layouts() })
        say(FromEditor.BaseLayout(note, 3, "map", null, rows, LayoutBox(0, 0, 300, 400)))
        assertEquals(0, page.childCount)
        assertEquals(listOf(ToEditor.BaseLayoutFailed(note, 3, "This layout shows in the base. Open Base to see it.")), toPage)
    }
}
