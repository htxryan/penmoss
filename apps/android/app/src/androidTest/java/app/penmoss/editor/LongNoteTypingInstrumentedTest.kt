package app.penmoss.editor

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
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
import app.penmoss.engine.sync.ExchangeResult
import app.penmoss.sync.NoteSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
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
 * Typing on the phone in a long note (PEN-402, S11): a note of 10,000 words in the app's own
 * editor WebView, and [CHARACTERS] characters typed at its end through the WebView's real
 * InputConnection, the object a soft keyboard talks to, on the IME's own thread, with an Enter
 * every [ENTER_EVERY] characters and a Backspace every [BACKSPACE_EVERY]. Each keystroke's latency
 * is timed in the page, from the key or input event to the editor's update and a layout after it
 * (as the web typing budget times it, budgets.spec.ts), and the p95 and median are logged as a
 * budget. What was typed lands exactly. Run with
 * `task proof:android -- app.penmoss.editor.LongNoteTypingInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class LongNoteTypingInstrumentedTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private lateinit var scenario: ActivityScenario<ComponentActivity>
    private lateinit var webView: WebView
    private lateinit var db: PenmossDatabase
    private lateinit var controller: NoteEditorController
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private object NoSync : NoteSync {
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
            val channel = EditorWebView.Channel()
            controller = NoteEditorController(NOTE, store, NoSync, scope, channel::send, onOpenNote = {})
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
    fun typingAtTheEndOfA10000WordNoteStaysQuick() {
        // 100 paragraphs of 100 words: the note, written through the editor as one change.
        val words = "garden river morning window lantern harvest meadow copper thistle orchard"
        val paragraph = (1..10).joinToString(" ") { words }
        js("penmossEditor.editor.editor.commands.setContent(Array.from({length: 100}, () => '<p>$paragraph</p>').join('')), true")
        waitUntil("the 10,000 words", 20_000) { js("(d => d.textBetween(0, d.content.size, ' ').split(/\\s+/).filter(Boolean).length)(penmossEditor.editor.editor.state.doc)")?.toIntOrNull() == 10_000 }

        instrumentation.runOnMainSync { webView.requestFocus() }
        js("penmossEditor.editor.editor.commands.focus('end'), true")
        val ic = inputConnection()
        js(PROBE)

        // Warm-up (discarded): the page's first-use paths.
        val sentence = "The harbour lights came on as we walked home. "
        typeKeys(ic, sentence.take(20), 0)
        js("penmossKeys.reset(), true")

        val expected = typeKeys(ic, (sentence.repeat(CHARACTERS / sentence.length + 1)).take(CHARACTERS), 20)
        waitUntil("every keystroke handled", 10_000) { js("penmossKeys.pending()") == "0" }
        val ms = (JSONTokener(js("JSON.stringify(penmossKeys.keys.map(k => k.end - k.start))")!!.let(::decode)).nextValue() as JSONArray)
            .let { array -> (0 until array.length()).map { array.getDouble(it) } }
        assertTrue("every keystroke reached the probe: ${ms.size}", ms.size >= CHARACTERS)

        // What was typed landed, once: the note's last lines are the typed ones.
        val tail = decode(js("(d => d.textBetween(0, d.content.size, '\\n'))(penmossEditor.editor.editor.state.doc)"))!!
            .replace(' ', ' ')
        assertEquals(sentence.take(20) + expected, tail.substring(tail.length - (sentence.take(20) + expected).length))

        // The slowest keystrokes by kind (a key's name, or the input's type), for the evidence.
        val slowest = decode(js("JSON.stringify(penmossKeys.keys.map((k, i) => [i, k.kind, Math.round(k.end - k.start)]).sort((a, b) => b[2] - a[2]).slice(0, 12))"))
        val sorted = ms.sorted()
        val p95 = sorted[((sorted.size - 1) * 95) / 100]
        val median = sorted[sorted.size / 2]
        // The same line every budget prints (scripts/budget.mjs), so CI's step summary lists it.
        Log.i(TAG, "[budget] android: typing in a 10,000-word note, median of ${ms.size}: ${"%.1f".format(median)} ms (limit $MEDIAN_LIMIT_MS ms), p95 ${"%.1f".format(p95)} ms")
        Log.i(TAG, "[budget] android: typing in a 10,000-word note, p95 of ${ms.size}: ${"%.1f".format(p95)} ms (limit $P95_LIMIT_MS ms); slowest [index, kind, ms]: $slowest")
        // A keystroke stamped before the probe was there was not timed from its press (PEN-419).
        val misstamped = decode(js("JSON.stringify(penmossKeys.keys.filter(k => k.start < penmossKeys.since).map(k => [k.kind, Math.round(k.start), Math.round(k.end)]))"))
        assertEquals("keystrokes stamped before the probe started, as [kind, stamped, done]", "[]", misstamped)
        assertTrue("typing's median was ${median}ms, over $MEDIAN_LIMIT_MS ms", median < MEDIAN_LIMIT_MS)
        assertTrue("typing's p95 was ${p95}ms, over $P95_LIMIT_MS ms; slowest: $slowest", p95 < P95_LIMIT_MS)
    }

    /**
     * Types [text] a character at a time through the IME, an Enter after every [ENTER_EVERY]th and
     * a Backspace after every [BACKSPACE_EVERY]th (counting on from [offset]); returns the text it
     * leaves, newlines for the Enters.
     */
    private fun typeKeys(ic: InputConnection, text: String, offset: Int): String {
        val out = StringBuilder()
        text.forEachIndexed { index, char ->
            val n = offset + index + 1
            onImeThread(ic) { it.commitText(char.toString(), 1) }
            out.append(char)
            if (n % BACKSPACE_EVERY == 0) {
                key(ic, KeyEvent.KEYCODE_DEL)
                out.setLength(out.length - 1)
            } else if (n % ENTER_EVERY == 0) {
                // Keep Backspace and Enter off the same character (e.g. n = 300, LCM(25, 60)) so
                // Chromium's InputConnection never races DEL and ENTER back-to-back during a stall.
                key(ic, KeyEvent.KEYCODE_ENTER)
                out.append('\n')
            }
        }
        return out.toString()
    }

    /**
     * A key press stamped with the time it is made, as a keyboard's is. `KeyEvent(action, code)`
     * is stamped 0, which the page reads as a key pressed when it loaded: each Enter and Backspace
     * then counted the page's whole age as its latency (PEN-419).
     */
    private fun key(ic: InputConnection, code: Int) = onImeThread(ic) {
        val now = SystemClock.uptimeMillis()
        it.sendKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0))
        it.sendKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0))
    }

    /** The WebView's InputConnection, once Chromium reports a focused editable element. */
    private fun inputConnection(): InputConnection {
        var ic: InputConnection? = null
        waitUntil("the WebView's InputConnection", 10_000) {
            instrumentation.runOnMainSync { ic = webView.onCreateInputConnection(EditorInfo()) }
            ic != null
        }
        return ic!!
    }

    /** IME calls where the framework makes them: on the connection's own handler, a keystroke's gap after. */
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
        SystemClock.sleep(KEY_GAP_MS)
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
        check(done.await(20, TimeUnit.SECONDS)) { "JS timed out: ${expression.take(80)}" }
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
        const val TAG = "LongNoteTyping"
        const val NOTE = "01JD2Z7Q8R4T6Y8W0E2R4T6YC2"

        /** An update with nothing in it: what a note holds before its first edit. */
        const val EMPTY_NOTE = "AAA="
        const val CHARACTERS = 500
        const val ENTER_EVERY = 60
        const val BACKSPACE_EVERY = 25

        /** Between keystrokes, as a quick typist's: each is timed alone. */
        const val KEY_GAP_MS = 40L

        /** CI's emulator measured a 22 ms median (PEN-402); its software rendering is slow. */
        const val MEDIAN_LIMIT_MS = 100.0

        /**
         * CI's emulator measured a 50 ms p95 once Enter and Backspace carried their own times
         * (PEN-419, A1998); three times that, for a slower runner.
         */
        const val P95_LIMIT_MS = 150.0

        /**
         * Each keystroke from its key or input event (the capture phase, first in) to the editor's
         * next update and a layout after its microtasks, as the web typing budget times it.
         */
        const val PROBE = """
            (() => {
              const keys = [];
              let current = null;
              const start = (event) => {
                if (current && !current.end) return;
                current = { start: event.timeStamp, end: 0, kind: event.type === 'keydown' ? event.key : event.inputType };
                keys.push(current);
              };
              window.addEventListener('keydown', start, true);
              window.addEventListener('beforeinput', start, true);
              penmossEditor.editor.editor.on('update', () => {
                const key = current;
                if (!key || key.end) return;
                queueMicrotask(() => { void document.body.offsetHeight; key.end = performance.now(); });
              });
              window.penmossKeys = {
                keys,
                since: performance.now(),
                reset: () => { keys.length = 0; current = null; },
                pending: () => keys.filter((key) => !key.end).length,
              };
              return true;
            })()
        """
    }
}
