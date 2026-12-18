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
import app.penmoss.engine.api.PenmossApi
import app.penmoss.engine.api.TemplateContent
import app.penmoss.engine.bridge.BlockPlugin
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.ComposerFromEditor
import app.penmoss.engine.bridge.LeaveBehind
import app.penmoss.engine.bridge.OutgoingLink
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
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.json.JSONTokener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * PEN-363 and PEN-373's Android proof in the production editor (the app's WebView, page and
 * bridge) on a note from a Room store, as `ShippedPluginsInstrumentedTest` opens it: a template
 * goes in at the caret, filled, after Templater's question is answered; a new note takes a
 * template's title and text; Extract to New Note… moves a section into a stored note and leaves a
 * link; the Links tab's Outgoing Links lists a link to a note not made yet. Run with
 * `task proof:android -- app.penmoss.editor.NoteComposerInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class NoteComposerInstrumentedTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private lateinit var scenario: ActivityScenario<ComponentActivity>
    private lateinit var webView: WebView
    private lateinit var db: PenmossDatabase
    private lateinit var store: NoteStore
    private lateinit var controller: NoteEditorController
    private lateinit var composer: NoteComposer
    private lateinit var channel: EditorWebView.Channel
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val said = CopyOnWriteArrayList<String>()
    private val extracted = CopyOnWriteArrayList<String>()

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
            channel = EditorWebView.Channel()
            controller = NoteEditorController(NOTE, store, NoServer, scope, channel::send, onOpenNote = {})
            scope.launch { controller.notices.collect { said += it } }
            // The template is handed to the composer here, so the notebook's engine is never asked.
            composer = NoteComposer(NOTE, store, NoServer, { error("No engine in this test") as PenmossApi }, scope, channel::send, { said += it })
            webView = EditorWebView.create(
                activity,
                channel,
                // As the note screen fans the page's messages out (NoteScreen.kt).
                onMessage = { raw ->
                    controller.onPageMessage(raw)
                    composer.onPageMessage(raw)
                    (BridgeProtocol.decodeFromEditor(raw) as? ComposerFromEditor.Extracted)?.let { extracted += it.note.id }
                },
                onRendererGone = {},
                onBytes = controller::onPageBytes,
                dispatchesKeys = true,
                blockFrames = true,
            )
            activity.setContentView(webView)
        }
        waitUntil("the note open", 30_000) {
            controller.state.value.phase == EditorUiState.Phase.READY && js("!!window.penmossEditor?.editor") == "true"
        }
        // As the note screen sends them (NoteBlocks.kt): Templater, shipped and on.
        instrumentation.runOnMainSync {
            channel.send(PluginProtocol.encode(ToPlugin.BlockPlugins(listOf(BlockPlugin("app.penmoss.templater", null)), ZONE)))
        }
    }

    @After
    fun close() {
        composer.stop()
        scenario.close()
        runBlocking { scope.coroutineContext.job.cancelAndJoin() }
        db.close()
    }

    @Test
    fun aTemplateGoesInAtTheCaretOnceTemplatersQuestionIsAnswered() {
        js("penmossEditor.editor.editor.commands.setContent('<p>Agenda</p>', { emitUpdate: true }), true")
        // The caret after "Agenda", as a finger puts it: the WebView focused first.
        instrumentation.runOnMainSync { webView.requestFocus() }
        js("penmossEditor.editor.editor.commands.focus('end'), true")
        waitUntil("the caret after Agenda", 10_000) { js("penmossEditor.editor.editor.state.selection.from") == "7" }
        val template = TemplateContent(
            "t1",
            "Meeting",
            "## Attendees\n\n- {{prompt:Who}}\n\nWritten on {{date}} for {{title}}\n",
            emptyList(),
            JsonObject(emptyMap()),
        )
        instrumentation.runOnMainSync { composer.insert(template, fresh = false) }
        waitUntil("Templater's question", 30_000) { composer.questions.value != null }
        val asked = composer.questions.value!!
        assertEquals("Templater", asked.plugin)
        assertEquals(listOf("Who"), asked.questions.map { it.label })
        // Nothing goes in before the answer.
        assertEquals("Agenda", bodyText())

        instrumentation.runOnMainSync { composer.answer(mapOf(asked.questions.single().name to "Ana")) }
        waitUntil("the filled template", 10_000) { bodyText().contains("Ana") }
        val text = bodyText()
        assertTrue(text, text.startsWith("Agenda"))
        assertTrue(text, text.contains("Attendees"))
        assertFalse("a placeholder left: $text", text.contains("{{"))
        assertTrue(text, Regex("Written on \\d{4}-\\d{2}-\\d{2}").containsMatchIn(text))
        assertEquals(1, count("h2"))
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("android-insert-template")
    }

    @Test
    fun aNewNoteTakesItsTitleAndTextFromTheTemplate() {
        val template = TemplateContent("t2", "Meeting {{date}}", "## Notes\n\n- \n", listOf("meeting"), JsonObject(emptyMap()))
        instrumentation.runOnMainSync { composer.insert(template, fresh = true) }
        waitUntil("the template's text", 30_000) { count("h2") == 1 }
        val title = decode(js("document.querySelector('textarea')?.value ?? ''")).orEmpty()
        assertTrue("title: $title", Regex("Meeting \\d{4}-\\d{2}-\\d{2}").matches(title))
        assertTrue(bodyText().contains("Notes"))
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("android-new-from-template")
    }

    @Test
    fun extractMovesASectionToANewNoteAndLeavesALink() {
        js(
            "penmossEditor.editor.editor.commands.setContent(" +
                "'<h2>Beds</h2><p>Tomatoes in May.</p><h2>Pots</h2><p>Herbs on the step.</p>', { emitUpdate: true }), true",
        )
        js(caretIn("Beds"))
        instrumentation.runOnMainSync { composer.askExtract() }
        waitUntil("the Extract dialog's ask", 10_000) { composer.extract.value != null }
        assertEquals("Beds", composer.extract.value!!.title)

        instrumentation.runOnMainSync { composer.extractTo("Garden Beds", null, LeaveBehind.LINK) }
        waitUntil("the new note", 10_000) { extracted.isNotEmpty() }
        waitUntil("the section gone", 10_000) { !bodyText().contains("Tomatoes") }
        val stored = waitFor("the new note stored", 10_000) { runBlocking { store.editor.note(extracted.single()) } }
        assertEquals("Garden Beds", stored.title)
        assertEquals("Garden Beds", decode(js("[...penmossEditor.editor.editor.view.dom.querySelectorAll('.pm-wikilink')].map(a => a.textContent).join('|')")))
        assertTrue(bodyText().contains("Herbs on the step."))
        waitUntil("Extracted said", 10_000) { said.any { it.contains("Garden Beds") } }
        SystemClock.sleep(PROOF_PAUSE_MS)
        ProofShot.capture("android-extract")
    }

    @Test
    fun outgoingLinksListALinkToANoteNotMadeYet() {
        js(
            "penmossEditor.editor.editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [" +
                "{ type: 'text', text: 'Pack the ' }," +
                " { type: 'wikilink', attrs: { noteId: null, target: 'Packing List', heading: null, alias: null } }] }] }," +
                " { emitUpdate: true }), true",
        )
        instrumentation.runOnMainSync { composer.askOutgoing() }
        waitUntil("Outgoing Links", 10_000) { composer.outgoing.value != null }
        assertEquals(listOf(OutgoingLink(null, "Packing List")), composer.outgoing.value!!.links)
        // The page sends them again as the note changes.
        js(
            "penmossEditor.editor.editor.chain().focus('end').insertContent(" +
                "{ type: 'wikilink', attrs: { noteId: null, target: 'Tent', heading: null, alias: null } }).run(), true",
        )
        waitUntil("the new link listed", 10_000) { composer.outgoing.value!!.links.map { it.title } == listOf("Packing List", "Tent") }
        SystemClock.sleep(2_000)
        ProofShot.take()
    }

    private fun count(selector: String): Int =
        js("penmossEditor.editor.editor.view.dom.querySelectorAll('$selector').length")!!.toInt()

    private fun bodyText(): String =
        decode(js("(d => d.textBetween(0, d.content.size, '\\n'))(penmossEditor.editor.editor.state.doc)")).orEmpty()

    /** JS that puts the caret just inside the first text node that is exactly `text`. */
    private fun caretIn(text: String) =
        "(() => { const e = penmossEditor.editor.editor; let at = -1;" +
            " e.state.doc.descendants((n, p) => { if (at < 0 && n.isText && n.text === '$text') at = p + 1; });" +
            " e.chain().focus().setTextSelection(at).run(); return at; })()"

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
        waitFor(what, timeoutMs) { if (condition()) true else null }
    }

    private fun <T : Any> waitFor(what: String, timeoutMs: Long, value: () -> T?): T {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            value()?.let { return it }
            SystemClock.sleep(100)
        }
        throw AssertionError("Timed out after $timeoutMs ms waiting for $what")
    }

    private companion object {
        const val NOTE = "01JD2Z7Q8R4T6Y8W0E2R4T6YC3"

        /** An update with nothing in it: what a note holds before its first edit. */
        const val EMPTY_NOTE = "AAA="

        const val ZONE = "Europe/London"

        /** A pause before each shot, so the proof's video shows each step. */
        const val PROOF_PAUSE_MS = 400L
    }
}
