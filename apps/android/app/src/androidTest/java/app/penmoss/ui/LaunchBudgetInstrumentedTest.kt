package app.penmoss.ui

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.analytics.ConsentAnswer
import app.penmoss.analytics.OnScreen
import app.penmoss.engine.git.AddResult
import app.penmoss.git.LastPlace
import app.penmoss.graph
import kotlinx.coroutines.runBlocking
import org.eclipse.jgit.api.Git
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * PEN-293's budget on the emulator: a launch from the launcher reaches the notebook's notes list
 * in one activity, the app's own (no second one started on the way), under [BUDGET_MS] at the
 * median of [RUNS] launches. Each launch starts the activity anew in the running app, as the
 * launcher does once the app's process is up. Run with
 * `task proof:android -- app.penmoss.ui.LaunchBudgetInstrumentedTest`.
 */
@RunWith(AndroidJUnit4::class)
class LaunchBudgetInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun aLaunchReachesTheNotesListInOneActivityWithinTheBudget() {
        // Answered already, as on a phone in use: the usage question comes before the notes (PEN-137).
        runBlocking { graph.analytics?.answer(ConsentAnswer.NO, app.penmoss.BuildConfig.VERSION_NAME) }
        val localId = runBlocking { makeNotebook("Launch Proof ${System.nanoTime()}") }
        checkNotNull(runBlocking { graph.git.sampleNotes(localId) }) { "no sample notes" }
        val made = mutableListOf<String>()
        val watch = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
                // The app's own: androidx.test's EmptyActivity, which closing a scenario starts, is not counted.
                if (activity.javaClass.name.startsWith("app.penmoss.")) made += activity.javaClass.name
            }

            override fun onActivityStarted(activity: Activity) = Unit
            override fun onActivityResumed(activity: Activity) = Unit
            override fun onActivityPaused(activity: Activity) = Unit
            override fun onActivityStopped(activity: Activity) = Unit
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
            override fun onActivityDestroyed(activity: Activity) = Unit
        }
        val app = context.applicationContext as Application
        app.registerActivityLifecycleCallbacks(watch)
        val times = mutableListOf<Long>()
        try {
            repeat(WARM_UPS + RUNS) { run ->
                // Left on the notes list: the app opens there (A1624).
                LastPlace.write(context, LastPlace(localId, LastPlace.Kind.NOTES))
                made.clear()
                val launch = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(context, MainActivity::class.java)
                val start = SystemClock.uptimeMillis()
                ActivityScenario.launch<MainActivity>(launch).use {
                    val screen = OnScreen.inFront()
                    screen.waitFor("the notes list") { screen.texts().takeIf { "Garden Plan" in it && "Welcome to Penmoss" in it } }
                    val took = SystemClock.uptimeMillis() - start
                    if (run >= WARM_UPS) times += took
                    Log.i(TAG, "launch $run: ${took}ms through $made")
                    assertEquals("one activity, the app's own", listOf(MainActivity::class.java.name), made.toList())
                }
            }
        } finally {
            app.unregisterActivityLifecycleCallbacks(watch)
        }
        val median = times.sorted()[times.size / 2]
        // The same line every budget prints (scripts/budget.mjs), so CI's step summary lists it.
        Log.i(TAG, "[budget] android: launch to the notes list, median of $RUNS: $median ms (limit $BUDGET_MS ms) of $times")
        assertTrue("the notes list took ${median}ms at the median of $times, over $BUDGET_MS ms", median < BUDGET_MS)
    }

    /** A new notebook in an empty repository on the phone, as Setting Up makes one. */
    private suspend fun makeNotebook(name: String): String {
        val dir = File(context.cacheDir, "launch-proof-${System.nanoTime()}.git")
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "the notebook was not made: $added" }
        return added.notebook.localId
    }

    private companion object {
        const val TAG = "LaunchBudget"
        const val WARM_UPS = 2
        const val RUNS = 7

        /**
         * A ceiling, not a fine budget: about 0.2 s on this Mac's emulator and 1.4 s on CI's,
         * which runs this beside other tests (A1539 keeps fine timings to their own lane). A launch
         * that hangs or waits on something slow shows here; the activity count catches a second
         * activity at once.
         */
        const val BUDGET_MS = 5_000L
    }
}
