package app.penmoss.git

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import androidx.compose.ui.semantics.SemanticsNode
import androidx.metrics.performance.JankStats
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DebugStrictMode
import app.penmoss.DeviceGraph
import app.penmoss.analytics.OnScreen
import app.penmoss.engine.git.AddResult
import app.penmoss.graph
import app.penmoss.ui.MainActivity
import kotlinx.coroutines.runBlocking
import org.eclipse.jgit.api.Git
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.Collections
import kotlin.concurrent.thread

/**
 * PEN-292 on the phone, in the real app: syncs run while the note list is flung, and the main
 * thread does none of their disk work. Debug builds' StrictMode (DebugStrictMode) reports every
 * disk read or write on the main thread; the test fails on one whose stack is the sync's (the
 * pass, Room's store, the engine and its channel, the registry). JankStats counts the frames
 * that missed their deadline meanwhile, logged for the evidence (an emulator's software
 * rendering makes a frame budget meaningless, so it is not asserted). Run with
 * `task proof:android -- app.penmoss.git.SyncOffMainInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class SyncOffMainInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun syncsWhileTheListScrollsDoNoDiskWorkOnTheMainThread() {
        val localId = runBlocking { makeNotebook("Sync Proof ${System.nanoTime()}") }
        val notebook = graph.git.graph(localId)
        val guide = checkNotNull(runBlocking { notebook.api.sampleNotes() }) { "no sample notes were written" }
        // Enough notes to fling through, and for a pass to have work.
        runBlocking { repeat(SEEDED) { notebook.api.duplicateNote(guide) } }
        runBlocking { graph.git.syncNow(localId) }

        var lag = ""
        // Other threads add to these (StrictMode's listener, the frame callback): read them only as copies.
        val heard = Collections.synchronizedList(mutableListOf<Throwable>())
        val framed = Collections.synchronizedList(mutableListOf<Boolean>())
        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true)).use {
            instrumentation.runOnMainSync { MainActivity.openNotebook(inFront()!!, localId) }
            val screen = OnScreen.inFront()
            val list = screen.waitFor("the note list with the copies") {
                screen.tagged("noteList").takeIf { screen.texts().count { text -> text.startsWith("Welcome to Penmoss") } > 3 }
            }
            lateinit var stats: JankStats
            instrumentation.runOnMainSync { stats = JankStats.createAndTrack(inFront()!!.window) { frame -> framed += frame.isJank } }
            DebugStrictMode.listen { violation -> heard += violation }.use {
                // The listener hears the main thread: a read of our own, to prove it (left out below).
                instrumentation.runOnMainSync { probe() }
                // How late the main thread runs a beat posted every 10 ms: what a sync holding it costs.
                val beats = MainBeats().also { it.start() }
                // Passes with work in them (new copies each time) while the list is flung.
                val syncing = thread(name = "sync-proof") {
                    runBlocking {
                        repeat(PASSES) {
                            repeat(COPIES_PER_PASS) { notebook.api.duplicateNote(guide) }
                            graph.git.syncNow(localId)
                        }
                    }
                }
                while (syncing.isAlive) {
                    fling(list, up = true)
                    fling(list, up = false)
                }
                syncing.join()
                beats.stop()
                lag = beats.summary()
                // The main thread may still finish a message it began before stop(): a copy, not the list.
                val long = synchronized(beats.long) { beats.long.toList() }
                long.forEach { Log.i(TAG, "long main message: $it") }
                instrumentation.sendStatus(0, Bundle().apply { putString("stream", long.joinToString("\n", postfix = "\n") { "long main message: $it" }) })
                SystemClock.sleep(500)
            }
            instrumentation.runOnMainSync { stats.isTrackingEnabled = false }
        }

        // A violation StrictMode queued before the listener closed can still arrive (PEN-298's CI run): copies.
        val all = synchronized(heard) { heard.toList() }
        val frames = synchronized(framed) { framed.toList() }
        assertTrue("StrictMode heard nothing: is DebugStrictMode installed?", all.any(::isProbe))
        val violations = all.filterNot(::isProbe)
        val janky = frames.count { it }
        // The others are logged: the main thread's disk reads that aren't the sync's (PEN-292's evidence).
        violations.filterNot(::isSyncs).forEach { Log.i(TAG, "not the sync's: ${it.stackTraceToString().lines().take(12).joinToString(" | ")}") }
        val evidence = "PEN-292: ${frames.size} frames during $PASSES syncs, $janky janky (${if (frames.isEmpty()) 0 else janky * 100 / frames.size}%); main thread late by $lag; " +
            "${violations.size} main-thread disk reads or writes in all, ${violations.count(::isSyncs)} of them the sync's"
        Log.i(TAG, evidence)
        instrumentation.sendStatus(0, Bundle().apply { putString("stream", "$evidence\n") })
        val syncs = violations.filter(::isSyncs)
        assertTrue(
            "the sync read or wrote the disk on the main thread:\n" + syncs.joinToString("\n\n") { it.stackTraceToString().lines().take(30).joinToString("\n") },
            syncs.isEmpty(),
        )
        assertTrue("only ${frames.size} frames recorded", frames.size > 30)
    }

    /** A disk read on the main thread that is the test's own. */
    private fun probe() {
        File(context.filesDir, "strict-mode-probe").exists()
    }

    private fun isProbe(violation: Throwable): Boolean = violation.stackTrace.any { it.methodName == "probe" }

    /**
     * A violation whose stack runs through the sync's own code: the pass and its work, the sync
     * store, the engine's API and channel, or the registry read from disk. A screen's own read on
     * the main thread (another test's Settings screen left open, redrawing) is not the sync's.
     */
    private fun isSyncs(violation: Throwable): Boolean = violation.stackTrace.any { frame ->
        SYNC_CODE.any { frame.className.startsWith(it) } ||
            (frame.className == "app.penmoss.engine.git.GitNotebookStore" && frame.methodName == "loadRegistry")
    }

    /** A new notebook in an empty repository on the phone, as Setting Up makes one. */
    private suspend fun makeNotebook(name: String): String {
        val dir = File(context.cacheDir, "sync-proof-${System.nanoTime()}.git")
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "the notebook was not made: $added" }
        return added.notebook.localId
    }

    /** A quick swipe through the middle of [node], as a thumb flings a list. */
    private fun fling(node: SemanticsNode, up: Boolean) {
        val bounds = node.boundsInWindow
        val x = bounds.center.x
        val (from, to) = if (up) bounds.bottom - bounds.height / 5 to bounds.top + bounds.height / 5 else bounds.top + bounds.height / 5 to bounds.bottom - bounds.height / 5
        val down = SystemClock.uptimeMillis()
        instrumentation.sendPointerSync(MotionEvent.obtain(down, down, MotionEvent.ACTION_DOWN, x, from, 0))
        val steps = 6
        for (i in 1..steps) {
            val y = from + (to - from) * i / steps
            instrumentation.sendPointerSync(MotionEvent.obtain(down, down + i * 16L, MotionEvent.ACTION_MOVE, x, y, 0))
        }
        instrumentation.sendPointerSync(MotionEvent.obtain(down, down + (steps + 1) * 16L, MotionEvent.ACTION_UP, x, to, 0))
        SystemClock.sleep(400)
    }

    private fun inFront(): Activity? =
        androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry.getInstance()
            .getActivitiesInStage(androidx.test.runner.lifecycle.Stage.RESUMED).firstOrNull()

    /** A beat on the main thread every 10 ms, and how late each ran. */
    private class MainBeats {
        private val handler = android.os.Handler(android.os.Looper.getMainLooper())
        private val lates = Collections.synchronizedList(mutableListOf<Long>())
        @Volatile private var running = false
        private var due = 0L

        private val beat = object : Runnable {
            override fun run() {
                if (!running) return
                val now = SystemClock.uptimeMillis()
                lates += now - due
                due = now + 10
                handler.postAtTime(this, due)
            }
        }

        /** Main-thread messages that ran over 40 ms, by what they dispatched. */
        val long = Collections.synchronizedList(mutableListOf<String>())
        private var began = 0L
        private var what = ""

        fun start() {
            android.os.Looper.getMainLooper().setMessageLogging { line ->
                if (line.startsWith(">>>>> Dispatching")) {
                    began = SystemClock.uptimeMillis()
                    what = line
                } else if (line.startsWith("<<<<< Finished")) {
                    val took = SystemClock.uptimeMillis() - began
                    if (took > 40) long += "$took ms: $what"
                }
            }
            running = true
            due = SystemClock.uptimeMillis() + 10
            handler.postAtTime(beat, due)
        }

        fun stop() {
            android.os.Looper.getMainLooper().setMessageLogging(null)
            running = false
            handler.removeCallbacks(beat)
        }

        fun summary(): String {
            val sorted = synchronized(lates) { lates.sorted() }
            if (sorted.isEmpty()) return "nothing (no beats)"
            fun at(q: Double) = sorted[((sorted.size - 1) * q).toInt()]
            return "median ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${sorted.last()} ms over ${sorted.size} beats, ${sorted.count { it > 50 }} over 50 ms"
        }
    }

    private companion object {
        const val TAG = "SyncOffMain"
        const val SEEDED = 60
        const val PASSES = 6
        const val COPIES_PER_PASS = 15

        /** The sync's code: the pass and its work, the sync store, the engine's API, channel and source. */
        val SYNC_CODE = listOf(
            "app.penmoss.sync.",
            "app.penmoss.engine.sync.",
            "app.penmoss.data.RoomSyncStore",
            "app.penmoss.engine.git.GitNotebookApi",
            "app.penmoss.engine.git.GitChannel",
            "app.penmoss.engine.git.GitEngine",
            "app.penmoss.git.GitSource",
        )
    }
}
