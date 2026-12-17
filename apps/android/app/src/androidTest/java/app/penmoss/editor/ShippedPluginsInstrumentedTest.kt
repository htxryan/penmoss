package app.penmoss.editor

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.data.UpdateEntity
import app.penmoss.engine.bridge.BlockPlugin
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.ParityToEditor
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.engine.sync.ExchangeResult
import app.penmoss.proof.ProofShot
import app.penmoss.sync.NoteSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import org.json.JSONTokener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The plugins that come with Penmoss in the phone's note editor (PEN-367, PEN-364, PEN-361): the
 * production editor (the app's WebView, page and bridge) on a note from a Room store, as
 * `SymbolStackInstrumentedTest` opens it, given the shipped plugins as the note screen gives them
 * (their files are the APK's), so each one's service frame runs on the phone. Natural Language
 * Dates' `@` list puts tomorrow's journal link in; with the caret in a table, the Block menu lists
 * Advanced Tables' actions and Sort Column Descending sorts by the caret's column; Outliner's Move
 * Item Up takes an item's children with it. Run with
 * `task proof:android -- app.penmoss.editor.ShippedPluginsInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class ShippedPluginsInstrumentedTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private lateinit var scenario: ActivityScenario<ComponentActivity>
    private lateinit var webView: WebView
    private lateinit var db: PenmossDatabase
    private lateinit var controller: NoteEditorController
    private lateinit var channel: EditorWebView.Channel
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private object NoServer : NoteSync {
        override val exchanges = MutableSharedFlow<ExchangeResult>()

        override val foreground = MutableStateFlow(true)

        override suspend fun syncNote(noteId: String): ExchangeResult? = null

        override suspend fun refreshNote(noteId: String): ExchangeResult? = null

        override fun noteEdited(noteId: String) = Unit
    }

    @Before
    fun launch() {
        db = PenmossDatabase.inMemory(instrumentation.targetContext)
        val store = NoteStore(db)
        runBlocking { db.updates().insert(UpdateEntity(noteId = NOTE, state = UpdateEntity.SYNCED, update = EMPTY_NOTE)) }
        scenario = ActivityScenario.launch(ComponentActivity::class.java)
        scenario.onActivity { activity ->
            channel = EditorWebView.Channel()
            controller = NoteEditorController(NOTE, store, NoServer, scope, channel::send, onOpenNote = {})
            webView = EditorWebView.create(
                activity,
                channel,
                onMessage = controller::onPageMessage,
                onRendererGone = {},
                onBytes = controller::onPageBytes,
                // As the note screen's page (WarmEditorPages): plugins' frames registered here.
                dispatchesKeys = true,
                blockFrames = true,
            )
            activity.setContentView(webView)
        }
        waitUntil("the note open", 30_000) {
            controller.state.value.phase == EditorUiState.Phase.READY && js("!!window.penmossEditor?.editor") == "true"
        }
        // As the note screen sends them (NoteBlocks.kt): the shipped plugins, their files the APK's.
        val shipped = listOf("app.penmoss.dates", "app.penmoss.tables", "app.penmoss.outliner").map { BlockPlugin(it, null) }
        instrumentation.runOnMainSync { channel.send(PluginProtocol.encode(ToPlugin.BlockPlugins(shipped, ZONE))) }
    }

    @After
    fun close() {
        scenario.close()
        runBlocking { scope.coroutineContext.job.cancelAndJoin() }
        db.close()
    }

    @Test
    fun theShippedPluginsAnswerThePhonesEditor() {
        // Natural Language Dates: @tom lists Tomorrow first; Enter puts its journal link in.
        val ic = focusBody()
        onImeThread(ic) { it.commitText("Call the dentist @tom", 1) }
        try {
            waitUntil("Dates' list", 30_000) {
                decode(js("document.querySelector('[data-testid=\"plugin-suggest-menu\"] [role=\"option\"]')?.textContent ?? ''"))
                    ?.contains("Tomorrow") == true
            }
        } catch (e: AssertionError) {
            val seen = js(
                "JSON.stringify({ body: penmossEditor.editor.editor.state.doc.textContent," +
                    " menu: document.querySelector('[data-testid=\"plugin-suggest-menu\"]')?.outerHTML?.slice(0, 400) ?? null," +
                    " frames: [...document.querySelectorAll('iframe')].map(f => f.getAttribute('data-testid') + ' ' + (f.src || '').slice(0, 80))," +
                    " suggesters: (() => { try { return penmossEditor.editorPlugins.services.suggesters().map(x => x.trigger) } catch (e) { return String(e) } })()," +
                    " keys: penmossEditor.editor.editor.state.plugins.map(p => p.key).filter(k => k.includes('Suggest'))," +
                    " active: penmossEditor.editor.editor.state.plugins.filter(p => p.key.startsWith('penmossPluginSuggest0')).map(p => JSON.stringify(p.getState(penmossEditor.editor.editor.state)).slice(0, 200)) })",
            )
            throw AssertionError("${e.message}; the page: $seen", e)
        }
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("dates-android")
        onImeThread(ic) {
            it.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
            it.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
        }
        val tomorrow = LocalDate.now(ZoneId.of(ZONE)).plusDays(1).toString()
        waitUntil("tomorrow's link", 10_000) {
            decode(js("[...penmossEditor.editor.editor.view.dom.querySelectorAll('a.pm-wikilink')].map(a => a.textContent).join('|')")) == tomorrow
        }

        // Advanced Tables: in a table, the Block menu lists its actions; Sort Column Descending
        // sorts by the caret's column.
        js("penmossEditor.editor.editor.chain().focus('end').insertContent($TABLE).run(), true")
        js(caretIn("12"))
        waitUntil("the Block menu's table actions", 10_000) {
            controller.format.value.actions.map { it.id }.containsAll(listOf("sort-asc", "sort-desc", "formulas"))
        }
        assertTrue(controller.format.value.actions.any { it.title == "Sort Column Descending" })
        instrumentation.runOnMainSync {
            channel.send(BridgeProtocol.encode(ParityToEditor.PluginAction(NOTE, "app.penmoss.tables", "sort-desc")))
        }
        waitUntil("the rows sorted by Qty", 30_000) { column(2) == "Qty|12|7|4" }
        assertEquals("Item|Apples|Figs|Pears", column(1))
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("tables-android")

        // Outliner: Move Item Up takes Beta's child with it.
        js("penmossEditor.editor.editor.chain().focus('end').insertContent($OUTLINE).run(), true")
        js(caretIn("Beta"))
        waitUntil("the Block menu's list actions", 10_000) { controller.format.value.actions.any { it.id == "move-up" } }
        instrumentation.runOnMainSync {
            channel.send(BridgeProtocol.encode(ParityToEditor.PluginAction(NOTE, "app.penmoss.outliner", "move-up")))
        }
        waitUntil("Beta above Alpha", 30_000) { items() == "Beta|Beta one|Alpha|Alpha one" }
        // Held before the shot: proof.sh ends the video 0.5 s after ProofShot (A1279).
        SystemClock.sleep(2_000)
        ProofShot.take()
    }

    private fun column(index: Int): String? = decode(
        js(
            "[...penmossEditor.editor.editor.view.dom.querySelectorAll('table tr')]" +
                ".map(r => r.querySelector(':scope > :nth-child($index)')?.textContent.trim()).join('|')",
        ),
    )

    private fun items(): String? = decode(
        js("[...penmossEditor.editor.editor.view.dom.querySelectorAll('li > p')].map(p => p.textContent.trim()).join('|')"),
    )

    /** JS that puts the caret just inside the first text node that is exactly `text`. */
    private fun caretIn(text: String) =
        "(() => { const e = penmossEditor.editor.editor; let at = -1;" +
            " e.state.doc.descendants((n, p) => { if (at < 0 && n.isText && n.text === '$text') at = p + 1; });" +
            " e.chain().focus().setTextSelection(at).run(); return at; })()"

    private fun focusBody(): InputConnection {
        instrumentation.runOnMainSync { webView.requestFocus() }
        js("penmossEditor.editor.editor.commands.focus('end'), true")
        var ic: InputConnection? = null
        waitUntil("the WebView's InputConnection", 10_000) {
            instrumentation.runOnMainSync { ic = webView.onCreateInputConnection(EditorInfo()) }
            ic != null
        }
        return ic!!
    }

    /** IME calls where the framework makes them: on the connection's own handler. */
    private fun onImeThread(ic: InputConnection, block: (InputConnection) -> Unit) {
        val handler = ic.handler ?: Handler(Looper.getMainLooper())
        val done = CountDownLatch(1)
        handler.post {
            try {
                block(ic)
            } finally {
                done.countDown()
            }
        }
        check(done.await(5, TimeUnit.SECONDS)) { "IME call timed out" }
        SystemClock.sleep(30)
    }

    /** evaluateJavascript on the main thread; the result JSON-encoded. */
    private fun js(expression: String): String? {
        val done = CountDownLatch(1)
        var result: String? = null
        instrumentation.runOnMainSync {
            webView.evaluateJavascript(expression) {
                result = it
                done.countDown()
            }
        }
        check(done.await(10, TimeUnit.SECONDS)) { "JS timed out: $expression" }
        return result
    }

    private fun decode(json: String?): String? = json?.let { JSONTokener(it).nextValue() as? String }

    private fun waitUntil(what: String, timeoutMs: Long, condition: () -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            if (condition()) return
            SystemClock.sleep(100)
        }
        throw AssertionError("Timed out after $timeoutMs ms waiting for $what")
    }

    private companion object {
        const val NOTE = "01JD2Z7Q8R4T6Y8W0E2R4T6YB3"

        /** An update with nothing in it: what a note holds before its first edit. */
        const val EMPTY_NOTE = "AAA="

        const val ZONE = "America/Chicago"

        /** A pause before each capture, so the proof's video shows the step. */
        const val PROOF_PAUSE_MS = 600L

        private fun cell(type: String, text: String) = """{"type":"$type","content":[{"type":"text","text":"$text"}]}"""

        private fun row(type: String, a: String, b: String) = """{"type":"tableRow","content":[${cell(type, a)},${cell(type, b)}]}"""

        val TABLE = """{"type":"table","content":[${row("tableHeader", "Item", "Qty")},${row("tableCell", "Pears", "4")},""" +
            """${row("tableCell", "Apples", "12")},${row("tableCell", "Figs", "7")}]}"""

        private fun item(text: String, children: String? = null) =
            """{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"$text"}]}""" +
                (children?.let { ",$it" } ?: "") + "]}"

        private fun list(vararg items: String) = """{"type":"bulletList","content":[${items.joinToString(",")}]}"""

        val OUTLINE = list(item("Alpha", list(item("Alpha one"))), item("Beta", list(item("Beta one"))))
    }
}
