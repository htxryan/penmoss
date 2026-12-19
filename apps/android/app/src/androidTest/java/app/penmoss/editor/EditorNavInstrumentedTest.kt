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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * PEN-360, PEN-361 and PEN-364's Android proof in the production editor (the app's WebView, page
 * and bridge) on a note from a Room store, as `TypingInstrumentedTest` opens it: find marks and
 * counts matches and replaces them through [NoteTools], Fold All and Unfold All run as the note
 * menu's commands, and a table shows its grips and toolbar. Run with
 * `task proof:android -- app.penmoss.editor.EditorNavInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class EditorNavInstrumentedTest {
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
    fun findReplacesFoldsHideAndTablesShowTheirGrips() {
        // A note with two sections, three tomatoes and a table, as the page would hold it.
        js(
            "penmossEditor.editor.editor.commands.setContent(" +
                "'<h2>Beds</h2><p>Plant the tomato in May; tomato soup later.</p>" +
                "<h2>Pots</h2><p>A tomato on the step.</p>" +
                "<table><tr><th>Bed</th><th>Crop</th></tr><tr><td>North</td><td>Beans</td></tr>" +
                "<tr><td>South</td><td>Kale</td></tr></table>', { emitUpdate: true }), true",
        )
        waitUntil("the content", 10_000) { count(".pm-table") == 1 }

        // Find: the page marks every match and says how many there are.
        instrumentation.runOnMainSync { controller.tools.find("tomato", FindOptions()) }
        waitUntil("three matches", 10_000) { controller.tools.found.value.count == 3 }
        assertEquals(3, count(".pm-find-match"))
        assertEquals(1, count(".pm-find-current"))
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("android-find")

        // Replace changes the current match; Replace All the rest.
        instrumentation.runOnMainSync { controller.tools.findReplace("pepper", all = false) }
        waitUntil("two matches", 10_000) { controller.tools.found.value.count == 2 }
        instrumentation.runOnMainSync { controller.tools.findReplace("pepper", all = true) }
        waitUntil("no matches", 10_000) { controller.tools.found.value.count == 0 }
        waitUntil("the replaced text", 10_000) { bodyText().contains("A pepper on the step.") }
        instrumentation.runOnMainSync { controller.tools.findClose() }
        waitUntil("the marks cleared", 10_000) { count(".pm-find-match") == 0 }

        // Fold All hides both sections' text under their headings; Unfold All shows it again.
        instrumentation.runOnMainSync { controller.format(FormatCommand.FOLD_ALL) }
        waitUntil("both sections folded", 10_000) { count(".pm-fold-closed") == 2 }
        assertEquals("false", js("(e => !!e && e.offsetParent !== null)(penmossEditor.editor.editor.view.dom.querySelector('.pm-fold-hidden'))"))
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("android-fold-all")
        instrumentation.runOnMainSync { controller.format(FormatCommand.UNFOLD_ALL) }
        waitUntil("nothing folded", 10_000) { count(".pm-fold-closed") == 0 && count(".pm-fold-hidden") == 0 }

        // A table: a grip for each body row and column once a cell is selected, and its toolbar.
        js("(v => { const p = v.posAtDOM(v.dom.querySelector('td'), 0); penmossEditor.editor.editor.commands.setTextSelection(p + 1); v.focus(); })(penmossEditor.editor.editor.view), true")
        waitUntil("the table's grips", 10_000) { count(".pm-table-grip-row") == 2 && count(".pm-table-grip-column") == 2 }
        // Grips are a finger's width on a touch screen.
        val gripWidth = js("penmossEditor.editor.editor.view.dom.querySelector('.pm-table-grip-row').getBoundingClientRect().width")!!.toDouble()
        assertTrue("grip $gripWidth px wide", gripWidth >= 40.0)
        js("penmossEditor.editor.editor.view.dom.querySelector('.pm-table-toolbar [aria-label=\"Move Row Down\"]').click(), true")
        waitUntil("North moved below South", 10_000) {
            decode(js("[...penmossEditor.editor.editor.view.dom.querySelectorAll('td:first-child')].map(c => c.textContent).join(',')")) == "South,North"
        }
        SystemClock.sleep(2_000)
        ProofShot.take()
    }

    private fun count(selector: String): Int =
        js("penmossEditor.editor.editor.view.dom.querySelectorAll('$selector').length")!!.toInt()

    private fun bodyText(): String =
        decode(js("(d => d.textBetween(0, d.content.size, '\\n'))(penmossEditor.editor.editor.state.doc)")).orEmpty()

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
        const val NOTE = "01JD2Z7Q8R4T6Y8W0E2R4T6YB2"

        /** An update with nothing in it: what a note holds before its first edit. */
        const val EMPTY_NOTE = "AAA="

        /** A pause before each shot, so the proof's video shows each step. */
        const val PROOF_PAUSE_MS = 400L
    }
}
