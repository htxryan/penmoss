package app.penmoss.feedback

import android.app.Activity
import android.content.Intent
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.DeviceGraph
import app.penmoss.analytics.OnScreen
import app.penmoss.engine.git.AddResult
import app.penmoss.graph
import app.penmoss.ui.MainActivity
import java.io.File
import kotlinx.coroutines.runBlocking
import org.eclipse.jgit.api.Git
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Send Feedback from a notebook's menu opens the form, in the real app (PEN-311 item 3: it
 * crashed the app from the menu and from Settings → GitHub). Run with
 * `PENMOSS_EMULATOR_CLASS=app.penmoss.feedback.SendFeedbackInstrumentedTest sh scripts/heavy.sh android-emulator bash .github/scripts/android-emulator.sh test`.
 */
@RunWith(AndroidJUnit4::class)
class SendFeedbackInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val graph: DeviceGraph get() = context.graph

    @Test
    fun sendFeedbackFromTheMenuOpensTheForm() {
        val localId = runBlocking { makeNotebook("Feedback Proof ${System.nanoTime()}") }
        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ALL_NOTEBOOKS, true)).use {
            instrumentation.runOnMainSync { MainActivity.openNotebook(inFront()!!, localId) }
            val screen = OnScreen.inFront()
            screen.tap("homeMenu")
            screen.tap("homeFeedback")
            screen.waitFor("the feedback form") { screen.texts().takeIf { "Description" in it } }
        }
    }

    private suspend fun makeNotebook(name: String): String {
        val dir = File(context.cacheDir, "feedback-proof-${System.nanoTime()}.git")
        Git.init().setBare(true).setDirectory(dir).setInitialBranch("main").call().close()
        val added = graph.git.add("file://${dir.absolutePath}", null, null, name, null)
        check(added is AddResult.Added && added.created) { "the notebook was not made: $added" }
        return added.notebook.localId
    }

    private fun inFront(): Activity? =
        androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry.getInstance()
            .getActivitiesInStage(androidx.test.runner.lifecycle.Stage.RESUMED).firstOrNull()
}
