package app.penmoss.git

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.analytics.OnScreen
import app.penmoss.engine.git.AddResult
import app.penmoss.graph
import app.penmoss.proof.ProofShot
import app.penmoss.ui.MainActivity
import kotlinx.coroutines.runBlocking
import org.eclipse.jgit.api.Git
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * PEN-211 on the phone, in the real app: a notebook the first run makes starts with the sample
 * notes, as the Mac's does. The hub makes a notebook in an empty repository on the phone (as the
 * first run's Setting Up does), asks its page for the sample notes, and the notebook opens on the
 * guide (as the first run's end does): its checklist, its link to Garden Plan and its comment line
 * in the phone's own words, with no Mac keys. The notebook's notes list has both. Run with
 * `task proof:android -- app.penmoss.git.SampleNotesInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class SampleNotesInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun aNotebookTheFirstRunMakesStartsWithTheSampleNotesAndOpensOnTheGuide() {
        val localId = runBlocking { makeNotebook("Sample Proof ${System.nanoTime()}") }
        val guide = runBlocking { graph.git.sampleNotes(localId) }
        assertNotNull("no sample notes were written", guide)
        // Once only: the notebook has notes now.
        assertEquals(null, runBlocking { graph.git.sampleNotes(localId) })

        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true)).use {
            // Opened as the first run's end opens it: on the guide.
            instrumentation.runOnMainSync { MainActivity.openNotebook(inFront()!!, localId, note = guide) }
            val page = until("the editor page") { editorPage() }
            until("the guide open in the page") {
                text(page).takeIf { it.contains("Your notes live in this notebook") }
            }
            // The link names Garden Plan once the sync's pass lists it: the tree files each note
            // first, untitled, then its changes bring the title, and links follow the list (A303).
            until("the link to Garden Plan named") {
                text(page).takeIf { it.contains("Open Garden Plan, a note with a drawing.") }
            }
            val shown = text(page)
            assertTrue(shown, shown.contains("synced by this phone"))
            assertTrue(shown, shown.contains("Read the comment on this line, then reply to it or resolve it."))
            assertTrue("no Mac keys on the phone: $shown", shown.none { it in "⌘⌥⇧" })
            assertEquals("4", js(page, "String(document.querySelectorAll('li[data-checked=\"false\"]').length)"))
            assertEquals("1", js(page, "String(document.querySelectorAll('.pm-comment').length)"))
            // Held for the recording, then the proof's still while the guide is on screen (A1255).
            SystemClock.sleep(2_500)
            ProofShot.take()

            // Back to the notebook's home, from the guide: both sample notes are listed.
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            val notes = OnScreen.inFront()
            notes.waitFor("the sample notes listed") {
                notes.texts().takeIf { it.contains("Welcome to Penmoss") && it.contains("Garden Plan") }
            }
            SystemClock.sleep(1_500)
        }
    }

    /** A new notebook in an empty repository on the phone, as Setting Up makes one. */
    private suspend fun makeNotebook(name: String): String {
        val dir = File(context.cacheDir, "sample-proof-${System.nanoTime()}.git")
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "the notebook was not made: $added" }
        return added.notebook.localId
    }

    private fun inFront(): Activity? =
        androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry.getInstance()
            .getActivitiesInStage(androidx.test.runner.lifecycle.Stage.RESUMED).firstOrNull()

    /** The note's editor page, the WebView on screen in front. */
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

    /** The page's note text, as shown. */
    private fun text(page: WebView): String =
        js(page, "document.querySelector('.ProseMirror')?.innerText ?? ''")

    /** evaluateJavascript on the main thread; the result as a string. */
    private fun js(page: WebView, expression: String): String {
        val done = CountDownLatch(1)
        var result: String? = null
        instrumentation.runOnMainSync {
            page.evaluateJavascript(expression) {
                result = it
                done.countDown()
            }
        }
        check(done.await(10, TimeUnit.SECONDS)) { "JS timed out: $expression" }
        return (JSONTokener(result ?: "null").nextValue() as? String).orEmpty()
    }

    private fun <T : Any> until(what: String, timeoutMs: Long = 30_000, read: () -> T?): T {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        do {
            read()?.let { return it }
            SystemClock.sleep(250)
        } while (SystemClock.uptimeMillis() < deadline)
        throw AssertionError("no $what")
    }
}
