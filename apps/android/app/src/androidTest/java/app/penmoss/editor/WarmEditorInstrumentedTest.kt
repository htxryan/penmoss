package app.penmoss.editor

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
import app.penmoss.engine.git.AddResult
import app.penmoss.graph
import app.penmoss.proof.ProofShot
import app.penmoss.ui.MainActivity
import kotlinx.coroutines.runBlocking
import org.eclipse.jgit.api.Git
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * PEN-294 on the phone, in the real app: the editor's page is kept warm between notes. A note is
 * opened, written in and left; its page waits; the next note opens in that same page with only
 * its own text, and Undo there undoes only its own edits, never the note before's. The first
 * note, opened again, kept what was written in it. Run with
 * `task proof:android -- app.penmoss.editor.WarmEditorInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class WarmEditorInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun theNextNoteOpensInTheSamePageWithOnlyItsTextAndNoUndoOfTheNoteBefore() {
        val localId = runBlocking { makeNotebook("Warm Proof ${System.nanoTime()}") }
        val guide = checkNotNull(runBlocking { graph.git.sampleNotes(localId) }) { "no sample notes" }
        instrumentation.runOnMainSync { NotePages.Warm.drop() }
        val opening = Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_LOCAL_ID, localId)
        ActivityScenario.launch<MainActivity>(opening).use {
            // The notebook's screens sync it: its notes reach the phone's list.
            val garden = until("Garden Plan listed") {
                runBlocking { graph.git.graph(localId).database.notes().list() }.firstOrNull { it.title == "Garden Plan" }?.id
            }
            // The guide, written in, then left: its page waits for the next note.
            instrumentation.runOnMainSync { MainActivity.openNotebook(inFront()!!, localId, note = guide) }
            val first = until("the guide's page") { editorPage()?.takeIf { text(it).contains(GUIDE_TEXT) } }
            js(first, "penmossEditor.editor.editor.commands.insertContentAt(penmossEditor.editor.editor.state.doc.content.size - 1, '$TYPED'), ''")
            until("the guide written in") { text(first).takeIf { it.contains(TYPED) } }
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            until("the page kept warm") { warm().takeIf { it } }

            // Garden Plan opens in that same page, with only its own text.
            instrumentation.runOnMainSync { MainActivity.openNotebook(inFront()!!, localId, note = garden) }
            val second = until("Garden Plan's page") { editorPage()?.takeIf { text(it).contains(GARDEN_TEXT) } }
            assertSame("a new page was made", first, second)
            assertFalse("the warm page is in use", warm())
            val shown = text(second)
            assertFalse("the guide's text shows in Garden Plan: $shown", shown.contains(GUIDE_TEXT))
            assertFalse("the guide's edit shows in Garden Plan: $shown", shown.contains(TYPED))

            // Undo with nothing written here does nothing: the guide's edit is not this note's to undo.
            // The note's document, not its text as shown, which a drawing's alt text joins as it loads.
            val held = doc(second)
            js(second, "penmossEditor.editor.undo(), ''")
            SystemClock.sleep(300)
            assertEquals(held, doc(second))
            // Its own edit, undone; then nothing more.
            js(second, "penmossEditor.editor.editor.commands.insertContentAt(penmossEditor.editor.editor.state.doc.content.size - 1, '$GARDEN_TYPED'), ''")
            until("Garden Plan written in") { text(second).takeIf { it.contains(GARDEN_TYPED) } }
            js(second, "penmossEditor.editor.undo(), ''")
            until("Garden Plan's edit undone") { text(second).takeIf { !it.contains(GARDEN_TYPED) } }
            js(second, "penmossEditor.editor.undo(), ''")
            SystemClock.sleep(300)
            assertEquals(held, doc(second))
            // Held for the recording, then the proof's still while Garden Plan is on screen (A1255).
            SystemClock.sleep(1_500)
            ProofShot.take()

            // The guide, opened again, kept what was written in it before its page moved on.
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            until("the page kept warm again") { warm().takeIf { it } }
            instrumentation.runOnMainSync { MainActivity.openNotebook(inFront()!!, localId, note = guide) }
            val again = until("the guide again") { editorPage()?.takeIf { text(it).contains(GUIDE_TEXT) } }
            assertSame(first, again)
            until("the guide's edit kept") { text(again).takeIf { it.contains(TYPED) } }
            assertFalse(text(again).contains(GARDEN_TEXT))
        }
    }

    @Test
    fun theThemePreviewOrTheGraphTakesTheWaitingPageAway() {
        instrumentation.runOnMainSync { NotePages.Warm.drop() }
        // Counted from here: WebViews other tests left behind count too.
        val before = EditorWebView.live.value
        // A page made and left as a note screen leaves it.
        var view: View? = null
        instrumentation.runOnMainSync {
            view = NotePages.Warm.create(
                context,
                "note",
                EditorWebView.Channel(),
                NotePages.Hooks(onMessage = {}, onRendererGone = {}, onBytes = {}, picture = { _, _ -> null }, onPickImages = {}),
            )
            NotePages.Warm.release(view!!, closed = true)
        }
        assertTrue(warm())
        assertEquals(before + 1, EditorWebView.live.value)
        // The theme preview (or the graph) comes: the page goes, so it may make its own (A418).
        instrumentation.runOnMainSync { EditorWebView.wantOwnPage() }
        assertFalse(warm())
        assertEquals(before, EditorWebView.live.value)
        // While it is on screen, a page a note leaves is not kept.
        instrumentation.runOnMainSync {
            val another = NotePages.Warm.create(
                context,
                "note",
                EditorWebView.Channel(),
                NotePages.Hooks(onMessage = {}, onRendererGone = {}, onBytes = {}, picture = { _, _ -> null }, onPickImages = {}),
            )
            NotePages.Warm.release(another, closed = true)
        }
        assertFalse(warm())
        assertEquals(before, EditorWebView.live.value)
        instrumentation.runOnMainSync { EditorWebView.ownPageDone() }
        // A page whose note did not close cleanly is never kept.
        instrumentation.runOnMainSync {
            val unclean = NotePages.Warm.create(
                context,
                "note",
                EditorWebView.Channel(),
                NotePages.Hooks(onMessage = {}, onRendererGone = {}, onBytes = {}, picture = { _, _ -> null }, onPickImages = {}),
            )
            NotePages.Warm.release(unclean, closed = false)
        }
        assertFalse(warm())
        assertEquals(before, EditorWebView.live.value)
    }

    private fun warm(): Boolean {
        var warm = false
        instrumentation.runOnMainSync { warm = NotePages.Warm.warm }
        return warm
    }

    /** A new notebook in an empty repository on the phone, as Setting Up makes one. */
    private suspend fun makeNotebook(name: String): String {
        val dir = File(context.cacheDir, "warm-proof-${System.nanoTime()}.git")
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

    /** The open note's document, as the editor holds it. */
    private fun doc(page: WebView): String = js(page, "JSON.stringify(penmossEditor.editor.editor.getJSON())")

    /** The page's note text, as shown. */
    private fun text(page: WebView): String = js(page, "document.querySelector('.ProseMirror')?.innerText ?? ''")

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
            SystemClock.sleep(100)
        } while (SystemClock.uptimeMillis() < deadline)
        throw AssertionError("no $what")
    }

    private companion object {
        const val GUIDE_TEXT = "Your notes live in this notebook"
        const val GARDEN_TEXT = "Beans along the fence"
        const val TYPED = " Written in the guide."
        const val GARDEN_TYPED = " Written in the garden."
    }
}
