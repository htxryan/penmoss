package app.penmoss.search

import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.engine.api.CaptureRequest
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.attempt
import app.penmoss.engine.git.AddResult
import app.penmoss.engine.notes.Ulid
import app.penmoss.graph
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.eclipse.jgit.api.Git
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

/**
 * Benchmarks `NotebookApi.searchNotes` over the real WebView engine page (`WebViewFramePort` +
 * `GitNotebookApi`) on a headless Android emulator against `SearchService.TYPING_MS` (60 ms,
 * PEN-414 / T12 AC4).
 */
@RunWith(AndroidJUnit4::class)
class SearchPageBudgetInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun pageSearchRespondsWithinKeystrokeBudget() {
        val dir = File(context.cacheDir, "search-bench-${System.nanoTime()}.git")
        var localId: String? = null
        try {
            localId = runBlocking { makeNotebook(dir, "Search Bench ${System.nanoTime()}") }
            val api = graph.git.graph(localId).api
            val folderIds = runBlocking {
                FOLDERS.map { name -> api.createFolder(Ulid.next(), name, null).id }
            }
            runBlocking { seedRange(api, folderIds, start = 1, end = 200) }

            val result200 = measureWorkload(api, count = 200)
            Log.i(
                TAG,
                "[budget] android: page search (200 notes), p95 of ${result200.samples}: ${fmt(result200.p95)} ms (limit $BUDGET_MS ms); p50=${fmt(result200.p50)} ms, p99=${fmt(result200.p99)} ms, max=${fmt(result200.max)} ms",
            )

            runBlocking { seedRange(api, folderIds, start = 201, end = 500) }
            val result500 = measureWorkload(api, count = 500)
            Log.i(
                TAG,
                "[budget] android: page search (500 notes diagnostic), p95 of ${result500.samples}: ${fmt(result500.p95)} ms; p50=${fmt(result500.p50)} ms, p99=${fmt(result500.p99)} ms, max=${fmt(result500.max)} ms",
            )

            assertTrue("200-note search returned samples", result200.samples == TIMED_QUERIES.size)
            assertTrue("500-note search returned samples", result500.samples == TIMED_QUERIES.size)
            assertTrue(
                "200-note page search p95 ${fmt(result200.p95)} ms >= $BUDGET_MS ms (SearchService.TYPING_MS)",
                result200.p95 < BUDGET_MS,
            )
        } finally {
            localId?.let { id -> runBlocking { attempt { graph.git.remove(id) } } }
            dir.deleteRecursively()
        }
    }

    private data class BenchStats(val samples: Int, val p50: Double, val p95: Double, val p99: Double, val max: Double)

    private fun measureWorkload(api: NotebookApi, count: Int): BenchStats {
        val probe = runBlocking { api.searchNotes("garden", limit = SEARCH_LIMIT) }
        assertTrue("expected garden hits in $count-note corpus, got ${probe.results.size}", probe.results.size >= 10)
        val opProbe = runBlocking { api.searchNotes("tag:garden", limit = SEARCH_LIMIT) }
        assertTrue("expected tag:garden hits in $count-note corpus, got ${opProbe.results.size}", opProbe.results.size >= 10)
        val propProbe = runBlocking { api.searchNotes("[status:done]", limit = SEARCH_LIMIT) }
        assertTrue("expected [status:done] hits in $count-note corpus, got ${propProbe.results.size}", propProbe.results.size >= 5)

        // Warm up WebView JS JIT and RPC channel.
        runBlocking {
            repeat(WARMUP_RUNS) { idx ->
                val q = WARMUP_QUERIES[idx % WARMUP_QUERIES.size]
                api.searchNotes(q.first, matchCase = q.second, limit = SEARCH_LIMIT)
            }
        }

        // Timed keystroke, common-word, and operator workload (60 calls).
        val times = ArrayList<Double>(TIMED_QUERIES.size)
        runBlocking {
            for ((query, matchCase) in TIMED_QUERIES) {
                val start = SystemClock.elapsedRealtimeNanos()
                api.searchNotes(query, matchCase = matchCase, limit = SEARCH_LIMIT)
                times += (SystemClock.elapsedRealtimeNanos() - start) / 1_000_000.0
            }
        }
        val sorted = times.sorted()
        return BenchStats(
            samples = sorted.size,
            p50 = percentile(sorted, 50),
            p95 = percentile(sorted, 95),
            p99 = percentile(sorted, 99),
            max = sorted.last(),
        )
    }

    private suspend fun seedRange(api: NotebookApi, folderIds: List<String>, start: Int, end: Int) {
        val baseTime = System.currentTimeMillis() - (end - start + 1) * 1_000L
        for (i in start..end) {
            val folderIndex = (i - 1) % folderIds.size
            val title = if (i % 10 == 0) "Gardens Plan $i" else "Project Note $i"
            val words = if (i <= 5) 1_000 else 80 + ((i * 37) % 221)
            val tag = TAGS[(i - 1) % TAGS.size]
            val text = buildString {
                append(title)
                append("\n\n## Overview\n\n")
                append(buildBody(i, words))
                append("\n\n## Next Steps\n\n")
                append("Review the garden basil plan for #")
                append(tag)
                append(" in ")
                append(FOLDERS[folderIndex])
                append('.')
            }
            val noteId = api.capture(
                CaptureRequest(UUID.randomUUID().toString(), text, CaptureRequest.INBOX, baseTime + i * 1_000L),
            ).noteId
            if (i % 2 == 0) {
                api.moveNote(noteId, folderIds[folderIndex])
            }
            if (i % 3 == 0) {
                api.setBaseCell(noteId, "status", JsonPrimitive("done"))
            }
            if (i % 5 == 0) {
                api.setBaseCell(noteId, "aliases", JsonArray(listOf(JsonPrimitive("Spring List $i"))))
            }
        }
    }

    private suspend fun makeNotebook(dir: File, name: String): String {
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "notebook was not made: $added" }
        return added.notebook.localId
    }

    private fun buildBody(seed: Int, wordCount: Int): String = buildString(wordCount * 8) {
        for (k in 0 until wordCount) {
            if (k > 0) append(if (k % 14 == 0) ".\n\n" else " ")
            append(VOCAB[(seed * 13 + k * 7) % VOCAB.size])
        }
        append('.')
    }

    private fun percentile(sorted: List<Double>, p: Int): Double =
        sorted[((sorted.size - 1) * p) / 100]

    private fun fmt(value: Double): String = "%.2f".format(value)

    private companion object {
        const val TAG = "SearchPageBudget"
        const val BUDGET_MS = 60.0
        const val SEARCH_LIMIT = 30
        const val WARMUP_RUNS = 10

        val FOLDERS = listOf("Projects", "Garden", "Work", "Recipes", "Travel", "Reading", "Health", "Journal")
        val TAGS = listOf("garden", "work/q4", "recipe", "planning", "notes")
        val VOCAB = listOf(
            "garden", "basil", "tomato", "plan", "project", "note", "the", "spring",
            "harvest", "soil", "compost", "kitchen", "recipe", "schedule", "budget", "review",
            "milestone", "roadmap", "sync", "search", "folder", "tag", "archive", "meeting",
        )

        val WARMUP_QUERIES = listOf(
            "garden" to false,
            "project" to false,
            "tag:garden" to false,
            "path:Projects" to false,
            "[status:done]" to false,
        )

        val PREFIX_BURST = listOf(
            "g", "ga", "gar", "gard", "garde", "garden",
            "garden b", "garden ba", "garden bas", "garden basi", "garden basil",
        ).map { it to false }

        val COMMON_WORDS = listOf("note", "the", "plan", "project").map { it to false }

        val OPERATORS = listOf(
            "tag:garden" to false,
            "path:Projects" to false,
            "[status:done]" to false,
            "garden" to true,
            "title:Gardens" to false,
        )

        // 33 prefix + 12 common + 15 operator/matchCase = 60 timed queries.
        val TIMED_QUERIES: List<Pair<String, Boolean>> =
            List(3) { PREFIX_BURST }.flatten() +
                List(3) { COMMON_WORDS }.flatten() +
                List(3) { OPERATORS }.flatten()
    }
}
