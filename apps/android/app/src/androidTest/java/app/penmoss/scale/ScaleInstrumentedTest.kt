package app.penmoss.scale

import android.app.Activity
import android.content.Intent
import android.os.Debug
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.analytics.ConsentAnswer
import app.penmoss.analytics.OnScreen
import app.penmoss.engine.git.AddResult
import app.penmoss.git.LastPlace
import app.penmoss.graph
import app.penmoss.ui.MainActivity
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * What a big notebook costs the phone: the Scale workflow (docs/ci.md, section 1) puts a generated
 * notebook, a bare repository, in the app's files as `scale.git`, and this measures its first sync,
 * the syncs after it, the lists and searches, and a launch. It prints numbers and asserts none.
 * Skipped without a notebook, so no other run has it.
 */
@RunWith(AndroidJUnit4::class)
class ScaleInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph
    private val notes = InstrumentationRegistry.getArguments().getString("scaleNotes")?.toInt() ?: 0

    private fun report(what: String, value: Number, unit: String = "ms") =
        Log.i(TAG, "[budget] scale $notes: android, $what: $value $unit")

    /** [run], [times] times: the median. One that throws is said, and the rest go on. */
    private fun step(what: String, times: Int = 3, run: suspend (Int) -> Unit) {
        runCatching {
            val took = (0 until times).map { n ->
                val start = SystemClock.elapsedRealtime()
                runBlocking { run(n) }
                SystemClock.elapsedRealtime() - start
            }
            report(what, took.sorted()[times / 2])
        }.onFailure { Log.i(TAG, "[scale] FAILED $what: $it") }
    }

    /** Samples the app's threads from now, when the run asked for it. */
    private fun sampler() =
        if (InstrumentationRegistry.getArguments().getString("scaleProfile") == "true") Sampler().apply { start() } else null

    /**
     * What the app's own process has used of a core so far, and which threads (alike ones together)
     * used it; the page's renderer is another process. The WebView's own threads run no Java, so
     * the [Sampler] never sees them.
     */
    private fun cpu(): String {
        val byName = HashMap<String, Long>()
        for (task in File("/proc/self/task").listFiles().orEmpty()) {
            val stat = runCatching { File(task, "stat").readText() }.getOrNull() ?: continue
            val name = stat.substringAfter('(').substringBeforeLast(')').replace(Regex("[0-9]+"), "#")
            val fields = stat.substringAfterLast(") ").split(' ')
            byName.merge(name, fields[UTIME].toLong() + fields[UTIME + 1].toLong(), Long::plus)
        }
        val ticks = android.system.Os.sysconf(android.system.OsConstants._SC_CLK_TCK)
        val top = byName.entries.sortedByDescending { it.value }.take(TIMELINE_TOP).joinToString { "${it.key} ${it.value / ticks}" }
        return "app ${android.os.Process.getElapsedCpuTime() / 1000} s of a core ($top)"
    }

    private fun memory(whenIs: String) = report("the app's memory $whenIs", Debug.getPss() / 1000, "MB")

    @Test
    fun measuresABigNotebook() {
        val repo = File(context.filesDir, "scale.git")
        assumeTrue("no generated notebook", repo.isDirectory && notes > 0)
        runBlocking { graph.analytics?.answer(ConsentAnswer.NO, app.penmoss.BuildConfig.VERSION_NAME) }
        lateinit var localId: String
        step("add the notebook", times = 1) {
            val added = graph.git.add("file://${repo.absolutePath}", "main", null, null, null)
            check(added is AddResult.Added) { "not added: $added" }
            localId = added.notebook.localId
        }
        val notebook = graph.git.graph(localId)
        val store = notebook.store
        // On screen, as it is once added: a notebook no screen has opened does not sync by itself.
        val shown = ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true))
        shown.onActivity { MainActivity.openNotebook(it, localId) }
        val opened = SystemClock.elapsedRealtime()
        val sampler = sampler()
        runBlocking {
            var listed = false
            var line = 0L
            while (true) {
                val count = store.editor.noteCount()
                val since = SystemClock.elapsedRealtime() - opened
                if (sampler != null && since - line >= TIMELINE_MS) {
                    line = since
                    val unread = notebook.database.notes().missingIds(notes).size
                    Log.i(TAG, "[scale] at ${since / 1000} s: $count listed, $unread not read, ${cpu()}")
                    sampler.report(TIMELINE_TOP)
                }
                if (!listed && count > 0) {
                    listed = true
                    report("first sync, until the first notes are listed", SystemClock.elapsedRealtime() - opened)
                }
                if (count >= notes && notebook.database.notes().missingIds(1).isEmpty()) break
                check(SystemClock.elapsedRealtime() - opened < FIRST_SYNC_LIMIT_MS) { "the first sync gave up at $count notes" }
                // Counting reads every note: asked often, it slows the sync it times.
                delay(if (listed) 1_000 else 200)
            }
        }
        sampler?.stop(TIMELINE_TOP)
        report("first sync, every note listed and read", SystemClock.elapsedRealtime() - opened)
        memory("after the first sync")
        step("sync, nothing new") { graph.git.syncNow(localId) }

        step("read the note list") { check(store.editor.observeList().first().size >= notes) }
        step("read Recent") { store.editor.observeRecent(50).first() }
        step("read the link directory") { store.periodic.observeDirectory().first() }
        step("read the graph's notes and links") { store.index.observeGraph().first() }
        step("read every note's tags") { store.index.observeNoteTags().first() }
        step("read the notes with a tag") { store.index.observeTagged("t1").first() }

        val api = notebook.api
        step("first search", times = 1) { api.searchNotes("quizzical0", limit = 30) }
        step("search, a rare word", times = 5) { check(api.searchNotes("quizzical0", limit = 30).results.isNotEmpty()) }
        step("search, a common word", times = 5) { api.searchNotes("ba", limit = 30) }
        // No note has the last letter as a word, so the words before it are searched again (A2017).
        step("search, a common word and a letter no note has", times = 5) { api.searchNotes("ba ж", limit = 30) }
        step("open tasks") { api.listTasks(limit = 100) }
        step("properties") { api.listProperties() }
        memory("after search")

        shown.close()
        val held = LongestMessage()
        val launches = (0 until 4).map { launch(localId, held) }.drop(1)
        report("launch to the notes list", launches.map { it.first }.sorted()[1])
        report("launch, longest freeze", launches.maxOf { it.second })
        memory("at the end")
    }

    /** A launch from the launcher to a row of the notes list: how long, and the longest freeze. */
    private fun launch(localId: String, held: LongestMessage): Pair<Long, Long> {
        LastPlace.write(context, LastPlace(localId, LastPlace.Kind.NOTES))
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(context, MainActivity::class.java)
        held.start()
        val sampler = sampler()
        val start = SystemClock.elapsedRealtime()
        return ActivityScenario.launch<MainActivity>(intent).use { scenario: ActivityScenario<out Activity> ->
            val screen = OnScreen.of(scenario)
            screen.waitFor("a row of the notes list", timeoutMs = 120_000) {
                screen.nodes().firstOrNull { it.config.getOrNull(SemanticsProperties.TestTag) == "noteList" && it.children.isNotEmpty() }
            }
            val took = SystemClock.elapsedRealtime() - start
            Log.i(TAG, "[scale] a launch took $took ms")
            sampler?.stop(TIMELINE_TOP * 2)
            SystemClock.sleep(3_000)
            took to held.stop()
        }
    }

    /** The longest time one message held the main thread between [start] and [stop]. */
    private class LongestMessage {
        @Volatile private var longest = 0L
        private var began = 0L

        fun start() {
            longest = 0
            Looper.getMainLooper().setMessageLogging { line ->
                if (line.startsWith(">>>>>")) began = SystemClock.uptimeMillis()
                else if (began > 0) longest = maxOf(longest, SystemClock.uptimeMillis() - began)
            }
        }

        fun stop(): Long {
            Looper.getMainLooper().setMessageLogging(null)
            return longest
        }
    }

    /**
     * Where the app's threads are, asked twenty times a second (`profiles` in the Scale workflow):
     * the innermost frames of the app's own code, the most seen first.
     */
    private class Sampler : Thread("scale-sampler") {
        private val seen = HashMap<String, Int>()
        @Volatile private var going = true

        override fun run() {
            while (going) {
                for ((thread, stack) in getAllStackTraces()) {
                    if (thread === this || thread.state != State.RUNNABLE) continue
                    val own = stack.filter { it.className.startsWith("app.penmoss") && "scale" !in it.className }.take(3)
                    if (own.isEmpty()) continue
                    val at = "${if (thread === Looper.getMainLooper().thread) "main: " else ""}${stack.first().className.substringAfterLast('.')}.${stack.first().methodName} < " +
                        own.joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }
                    synchronized(seen) { seen.merge(at, 1, Int::plus) }
                }
                sleep(50)
            }
        }

        /** What was seen since the last report: a sync's parts differ, and a whole one hides them. */
        fun report(top: Int) {
            val now = synchronized(seen) { seen.toList().also { seen.clear() } }
            for ((at, count) in now.sortedByDescending { it.second }.take(top)) Log.i(TAG, "[scale] sampled $count $at")
        }

        fun stop(top: Int) {
            going = false
            join()
            report(top)
        }
    }

    private companion object {
        const val TAG = "Scale"
        const val FIRST_SYNC_LIMIT_MS = 60 * 60_000L
        const val TIMELINE_MS = 15_000L
        const val TIMELINE_TOP = 12
        /** Where `utime` is in `/proc/<pid>/stat`, after the name; `stime` follows it. */
        const val UTIME = 11
    }
}
