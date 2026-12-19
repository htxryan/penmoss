package app.penmoss.git

import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.engine.git.AddResult
import app.penmoss.graph
import kotlinx.coroutines.runBlocking
import org.eclipse.jgit.api.Git
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * A call to the git engine's page and its answer (PEN-402): the app asks the engine page in its
 * WebView through the channel (GitChannel, A873), the page answers from the notebook it holds, and
 * the answer comes back decoded. Every engine read on the phone pays this before any work (a
 * base's rows, a note's history, the tags), so the round trip of a small read is timed alone:
 * [RUNS] calls after [WARM_UPS], under [BUDGET_MS] at the median. Run with
 * `task proof:android -- app.penmoss.git.EngineRoundTripBudgetInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class EngineRoundTripBudgetInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun aSmallReadFromTheEnginePageComesBackWithinTheBudget() {
        val localId = runBlocking { makeNotebook("Round Trip Proof ${System.nanoTime()}") }
        val api = graph.git.graph(localId).api
        checkNotNull(runBlocking { api.sampleNotes() }) { "no sample notes" }
        val times = mutableListOf<Double>()
        runBlocking {
            repeat(WARM_UPS + RUNS) { run ->
                val start = SystemClock.elapsedRealtimeNanos()
                api.tags()
                val took = (SystemClock.elapsedRealtimeNanos() - start) / 1_000_000.0
                if (run >= WARM_UPS) times += took
            }
        }
        val sorted = times.sorted()
        val median = sorted[sorted.size / 2]
        val p95 = sorted[((sorted.size - 1) * 95) / 100]
        // The same line every budget prints (scripts/budget.mjs), so CI's step summary lists it.
        Log.i(TAG, "[budget] android: engine page round trip, median of $RUNS: ${"%.1f".format(median)} ms (limit $BUDGET_MS ms), p95 ${"%.1f".format(p95)} ms")
        assertTrue("the round trip took ${median}ms at the median of $times, over $BUDGET_MS ms", median < BUDGET_MS)
    }

    /** A new notebook in an empty repository on the phone, as Setting Up makes one. */
    private suspend fun makeNotebook(name: String): String {
        val dir = File(context.cacheDir, "round-trip-proof-${System.nanoTime()}.git")
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "the notebook was not made: $added" }
        return added.notebook.localId
    }

    private companion object {
        const val TAG = "EngineRoundTrip"
        const val WARM_UPS = 5
        const val RUNS = 31

        /** A ceiling until CI's emulator has measured it (PEN-402): a hang or a slow page shows here. */
        const val BUDGET_MS = 1_000.0
    }
}
