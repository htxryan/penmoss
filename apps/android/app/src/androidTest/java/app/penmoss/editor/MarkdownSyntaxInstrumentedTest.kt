package app.penmoss.editor

import android.os.SystemClock
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.data.UpdateEntity
import app.penmoss.engine.bridge.FormatCommand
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
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * PEN-362 and PEN-366's Android proof in the production editor (the app's WebView, page and
 * bridge) on a note from a Room store, as `EditorNavInstrumentedTest` opens it: a note's footnotes
 * reach the app in `noteInfo` for the Footnotes tab, a row puts the caret in its definition, and
 * Hidden Comment (the selection menu's format command) wraps the selection in `%%`. Run with
 * `task proof:android -- app.penmoss.editor.MarkdownSyntaxInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class MarkdownSyntaxInstrumentedTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private lateinit var scenario: ActivityScenario<ComponentActivity>
    private lateinit var webView: WebView
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore
    private lateinit var controller: NoteEditorController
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
        store = NoteStore(db)
        runBlocking { db.updates().insert(UpdateEntity(noteId = NOTE, state = UpdateEntity.SYNCED, update = EMPTY_NOTE)) }
        scenario = ActivityScenario.launch(ComponentActivity::class.java)
        scenario.onActivity { activity ->
            val channel = EditorWebView.Channel()
            controller = NoteEditorController(NOTE, store, NoServer, scope, channel::send, onOpenNote = {})
            webView = EditorWebView.create(
                activity,
                channel,
                onMessage = controller::onPageMessage,
                onRendererGone = {},
                onBytes = controller::onPageBytes,
            )
            activity.setContentView(webView)
        }
        waitUntil("the note open", 30_000) {
            controller.state.value.phase == EditorUiState.Phase.READY && js("!!window.penmossEditor?.editor") == "true"
        }
    }

    @After
    fun close() {
        scenario.close()
        runBlocking { scope.coroutineContext.job.cancelAndJoin() }
        db.close()
    }

    @Test
    fun footnotesReachTheTabAndHiddenCommentsWrapTheSelection() {
        // A footnote with its definition, one written in place, and a hidden comment.
        js(
            "penmossEditor.editor.editor.commands.setContent(" +
                "'<p>Beans need sun<sup data-footnote-ref data-label=\"1\"></sup> and water" +
                "<sup data-inline-footnote data-markdown=\"Daily in July.\"></sup>.</p>" +
                "<p>Sow in May <span data-hidden-comment data-text=\"after the frost\"></span> by the fence.</p>" +
                "<p>Keep the seed packets.</p>" +
                "<div data-footnote-def data-label=\"1\"><p>Six hours at least.</p></div>', { emitUpdate: true }), true",
        )
        waitUntil("the content", 10_000) { count(".pm-footnote-def") == 1 && count(".pm-hidden-comment") == 1 }

        // The app hears both footnotes, numbered in reading order, for the Footnotes tab.
        waitUntil("two footnotes in noteInfo", 10_000) { controller.info.value?.footnotes?.size == 2 }
        val footnotes = controller.info.value!!.footnotes
        assertEquals(listOf(1, 2), footnotes.map { it.number })
        assertEquals(listOf("Six hours at least.", "Daily in July."), footnotes.map { it.text })
        assertEquals(listOf("1", null), footnotes.map { it.label })
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("android-footnotes")

        // A row of the tab puts the caret in that footnote's definition.
        instrumentation.runOnMainSync { controller.showFootnote(0) }
        waitUntil("the caret in the definition", 10_000) {
            js(
                "(s => { const f = s.selection.\$from; for (let d = f.depth; d > 0; d--) " +
                    "if (f.node(d).type.name === 'footnoteDefinition') return true; return false; })" +
                    "(penmossEditor.editor.editor.state)",
            ) == "true"
        }

        // Hidden Comment wraps the selected words, and the markdown keeps them between %%.
        js(
            "(e => { let from = -1; e.state.doc.descendants((n, p) => { const i = n.isText ? n.text.indexOf('seed packets') : -1; " +
                "if (i >= 0 && from < 0) from = p + i; }); e.commands.setTextSelection({ from, to: from + 12 }); })" +
                "(penmossEditor.editor.editor), true",
        )
        instrumentation.runOnMainSync { controller.format(FormatCommand.HIDDEN_COMMENT) }
        waitUntil("a second hidden comment", 10_000) { count(".pm-hidden-comment") == 2 }
        assertEquals(
            "seed packets",
            decode(
                js(
                    "(d => { const t = []; d.descendants(n => { if (n.type.name === 'hiddenComment') t.push(n.attrs.text); }); " +
                        "return t[1] ?? null; })(penmossEditor.editor.editor.state.doc)",
                ),
            ),
        )
        SystemClock.sleep(2_000)
        ProofShot.take()
    }

    private fun count(selector: String): Int =
        js("penmossEditor.editor.editor.view.dom.querySelectorAll('$selector').length")!!.toInt()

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

        /** A pause before each shot, so the proof's video shows each step. */
        const val PROOF_PAUSE_MS = 400L
    }
}
