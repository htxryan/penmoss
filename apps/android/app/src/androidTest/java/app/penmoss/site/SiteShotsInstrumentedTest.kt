package app.penmoss.site

import android.os.ParcelFileDescriptor
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.engine.git.AddResult
import app.penmoss.engine.settings.DadJokes
import app.penmoss.graph
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.zip.ZipInputStream

/**
 * penmoss.app's Android screenshots (A1797): puts the demo notebook the Mac's shots use
 * (site/demo, played by site/scripts/screenshots.spec.ts) on the phone, in the real app, for
 * site/scripts/android-shots.mjs, which then takes each shot through the screen. Run by that
 * script on a headless emulator, never by itself: it reads the notebook from [ZIP], which only
 * the script pushes, and runs only when the script passes `-e penmossSiteShots true`. Without
 * it (every other instrumented run, CI's included) it is skipped, as it tests nothing (A1797).
 */
@RunWith(AndroidJUnit4::class)
class SiteShotsInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    @Test
    fun theDemoNotebook() {
        assumeTrue("only for site/scripts/android-shots.mjs", InstrumentationRegistry.getArguments().getString(ARGUMENT) == "true")
        val dir = File(context.filesDir, "site-demo.git")
        dir.deleteRecursively()
        unzip(dir)
        val added = runBlocking { context.graph.git.add("file://${dir.absolutePath}", "main", null, null, null) }
        check(added is AddResult.Added) { "the demo notebook was not added: $added" }
        // Home's line of the day changes every day: none, so every run draws the same Home.
        val deadline = SystemClock.uptimeMillis() + 30_000
        while (DadJokes.on(context.graph.settings.value.settings) && SystemClock.uptimeMillis() < deadline) {
            context.graph.changeSetting(DadJokes.KEY, JsonPrimitive(false))
            SystemClock.sleep(500)
        }
        check(!DadJokes.on(context.graph.settings.value.settings)) { "Home still shows a joke" }
    }

    /** The zip android-shots.mjs pushed, read through the shell (the app can't read /data/local/tmp). */
    private fun unzip(to: File) {
        val pipe = instrumentation.uiAutomation.executeShellCommand("cat $ZIP")
        ZipInputStream(ParcelFileDescriptor.AutoCloseInputStream(pipe)).use { zip ->
            generateSequence { zip.nextEntry }.forEach { entry ->
                val file = File(to, entry.name)
                check(file.canonicalPath.startsWith(to.canonicalPath)) { "outside the notebook: ${entry.name}" }
                if (entry.isDirectory) file.mkdirs() else file.also { it.parentFile?.mkdirs() }.outputStream().use { zip.copyTo(it) }
            }
        }
        check(File(to, "HEAD").exists()) { "no repository in $ZIP" }
    }

    companion object {
        const val ZIP = "/data/local/tmp/penmoss-site-demo.zip"

        /** The instrumentation argument android-shots.mjs runs this with. */
        const val ARGUMENT = "penmossSiteShots"
    }
}
