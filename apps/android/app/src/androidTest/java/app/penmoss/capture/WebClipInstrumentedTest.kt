package app.penmoss.capture

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.analytics.OnScreen
import app.penmoss.engine.git.AddResult
import app.penmoss.git.GitNotebookActivity
import app.penmoss.graph
import app.penmoss.proof.ProofShot
import app.penmoss.ui.MainActivity
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.eclipse.jgit.api.Git
import org.eclipse.jgit.lib.Constants
import org.eclipse.jgit.revwalk.RevWalk
import org.eclipse.jgit.treewalk.TreeWalk
import org.json.JSONTokener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * PEN-213 on the phone, in the real app: a link shared to Penmoss shows Save Page Text (ticked, as
 * Settings starts it) and Save Screenshot, the destination resting on a new note in Inbox. Saved
 * with both, the sheet closes at once; the notebook's next passes fetch the page from a fixture
 * site on the phone, read it on the engine page, store its picture and a screenshot drawn in the
 * `:clip` process, and send it: a new Inbox note titled by the page, its source kept, its file in
 * git. The note opens with the page's heading and the screenshot. Run with
 * `task proof:android -- app.penmoss.capture.WebClipInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class WebClipInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph
    private val server = MockWebServer()

    @After
    fun stop() {
        graph.clipsReachLoopback = false
        server.close()
    }

    @Test
    fun aSharedLinkSavesItsPageAndAScreenshotAsANewInboxNote() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
                "/beds" -> MockResponse.Builder().code(200).addHeader("Content-Type", "text/html; charset=utf-8").body(ARTICLE).build()
                "/bed.png" -> MockResponse.Builder().code(200).addHeader("Content-Type", "image/png").body(okio.Buffer().write(PNG)).build()
                else -> MockResponse.Builder().code(404).build()
            }
        }
        server.start()
        graph.clipsReachLoopback = true
        val name = "Clip Proof ${System.nanoTime()}"
        // Another notebook first, so the sheet always asks which: this proof's is picked.
        runBlocking { makeNotebook("Clip Other ${System.nanoTime()}") }
        val (localId, bare) = runBlocking { makeNotebook(name) }
        val link = server.url("/beds").toString()

        val share = Intent(context, CaptureActivity::class.java)
            .setAction(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, "$link\nFor the allotment")
        ActivityScenario.launch<CaptureActivity>(share).use { scenario ->
            val screen = OnScreen.of(scenario)
            // Several notebooks on the phone: this proof's, from the menu (a popup of its own).
            screen.tap("captureNotebook")
            screen.dialogTap(name)
            screen.text("Into $name")
            assertEquals(ToggleableState.On, screen.tagged("capturePageText").toggled())
            assertEquals(ToggleableState.Off, screen.tagged("captureScreenshot").toggled())
            screen.tap("captureScreenshot")
            screen.waitFor("Save Screenshot ticked") { screen.tagged("captureScreenshot").takeIf { it.toggled() == ToggleableState.On } }
            val inbox = screen.tagged("captureInbox")
            assertEquals(true, inbox.config.getOrNull(SemanticsProperties.Selected))
            assertTrue(SemanticsProperties.Disabled in inbox.config)
            screen.text("Pages always go in a new note in Inbox.")
            SystemClock.sleep(1_500)
            ProofShot.take()
            screen.tap("captureSave")
        }

        // The notebook's passes: the page saved, its picture and screenshot uploaded, then sent and pushed.
        val file = until("the clipped note pushed", timeoutMs = 120_000) {
            runBlocking { graph.git.syncNow(localId) }
            headFile(bare) { it.startsWith("Inbox/") && it.endsWith("Raised Beds.md") }
        }
        assertTrue(file.second, file.second.contains("source: ${server.url("/beds")}"))
        assertTrue(file.second, file.second.contains("For the allotment\n\n"))
        assertTrue(file.second, !file.second.contains("<>"))
        assertTrue(file.second, Regex("^## Building$", RegexOption.MULTILINE).containsMatchIn(file.second))
        assertTrue(file.second, Regex("!\\[A finished bed(\\|\\d+x\\d+)?]\\(\\.\\./attachments/[0-9a-f]{64}\\.png\\)").containsMatchIn(file.second))
        assertTrue(file.second, Regex("!\\[Screenshot of Raised Beds]\\(\\.\\./attachments/[0-9a-f]{64}\\.jpg\\)").containsMatchIn(file.second))
        val noteId = Regex("^id: (\\S+)$", RegexOption.MULTILINE).find(file.second)!!.groupValues[1]

        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true)).use {
            instrumentation.runOnMainSync { GitNotebookActivity.open(inFront()!!, localId, note = noteId) }
            val page = until("the editor page") { editorPage() }
            until("the clipped note open") { text(page).takeIf { it.contains("Building") && it.contains("For the allotment") } }
            SystemClock.sleep(2_500)
            ProofShot.take()
        }
    }

    /** A new notebook in an empty repository on the phone, as Setting Up makes one. */
    private suspend fun makeNotebook(name: String): Pair<String, File> {
        val dir = File(context.cacheDir, "clip-proof-${System.nanoTime()}.git")
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "the notebook was not made: $added" }
        return added.notebook.localId to dir
    }

    /** The first file on `main` whose path [matches], with its text; null when there is none yet. */
    private fun headFile(bare: File, matches: (String) -> Boolean): Pair<String, String>? =
        Git.open(bare).use { git ->
            val head = git.repository.resolve("refs/heads/main") ?: return null
            RevWalk(git.repository).use { walk ->
                TreeWalk(git.repository).use { tree ->
                    tree.addTree(walk.parseCommit(head).tree)
                    tree.isRecursive = true
                    while (tree.next()) {
                        if (matches(tree.pathString)) {
                            val bytes = git.repository.open(tree.getObjectId(0), Constants.OBJ_BLOB).bytes
                            return tree.pathString to String(bytes)
                        }
                    }
                    null
                }
            }
        }

    private fun SemanticsNode.toggled(): ToggleableState? = config.getOrNull(SemanticsProperties.ToggleableState)

    private fun inFront(): Activity? =
        androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry.getInstance()
            .getActivitiesInStage(androidx.test.runner.lifecycle.Stage.RESUMED).firstOrNull()

    private fun editorPage(): WebView? {
        var found: WebView? = null
        instrumentation.runOnMainSync {
            fun walk(view: View) {
                if (found != null) return
                if (view is WebView && view.isShown && view.url?.contains("/editor/") == true) found = view
                if (view is ViewGroup) for (i in 0 until view.childCount) walk(view.getChildAt(i))
            }
            inFront()?.window?.decorView?.let(::walk)
        }
        return found
    }

    private fun text(page: WebView): String {
        val done = CountDownLatch(1)
        var result: String? = null
        instrumentation.runOnMainSync {
            page.evaluateJavascript("document.querySelector('.ProseMirror')?.innerText ?? ''") {
                result = it
                done.countDown()
            }
        }
        check(done.await(10, TimeUnit.SECONDS)) { "JS timed out" }
        return (JSONTokener(result ?: "null").nextValue() as? String).orEmpty()
    }

    private fun <T : Any> until(what: String, timeoutMs: Long = 30_000, read: () -> T?): T {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        do {
            read()?.let { return it }
            SystemClock.sleep(500)
        } while (SystemClock.uptimeMillis() < deadline)
        throw AssertionError("no $what")
    }

    private companion object {
        /** A plain green picture, 400 by 300, drawn here. */
        val PNG: ByteArray by lazy {
            val bitmap = android.graphics.Bitmap.createBitmap(400, 300, android.graphics.Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(0xFF5B8C5A.toInt())
            java.io.ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        }

        val ARTICLE = """
            <!doctype html><html><head><title>Raised Beds</title>
            <meta property="og:site_name" content="Plot Notes"><meta name="author" content="Ada Gardener"></head>
            <body><header><nav>Home · Veg · Fruit</nav></header>
            <article><h1>Raised Beds</h1>
            <p>Raised beds warm up early in spring and drain well after rain, so seedlings can go in weeks sooner than in open ground. They also keep paths tidy and save your back at weeding time.</p>
            <h2>Building</h2>
            <p>Use untreated timber, four boards high, and screw the corners to posts driven well into the soil. Line the base with cardboard to smother the weeds, then fill with a mix of good compost and topsoil.</p>
            <img src="/bed.png" alt="A finished bed" width="400" height="300">
            <h2>Planting</h2>
            <p>Plant closer than you would in rows: a square foot each for lettuce, four to a square for onions, and one courgette to a whole bed. Water at the roots in the morning, and mulch in summer.</p>
            </article><footer>About · Privacy</footer></body></html>
        """.trimIndent()
    }
}
