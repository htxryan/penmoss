package app.penmoss

// Temporary (not committed): adds the recording seed notebook to the debug app, from a git
// bundle pushed to /data/local/tmp/seed.bundle, so the real app can be driven by hand over adb.
import android.os.ParcelFileDescriptor
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.engine.git.AddResult
import kotlinx.coroutines.runBlocking
import org.eclipse.jgit.api.Git
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileOutputStream

@RunWith(AndroidJUnit4::class)
class RecSetupTest {
    @Test
    fun addTheSeedNotebook() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val bundle = File(context.filesDir, "rec-seed.bundle")
        // Copied in beforehand with run-as when the machine is slow: connecting UiAutomation can time out.
        if (!bundle.exists()) {
            val fd = instrumentation.uiAutomation.executeShellCommand("cat /data/local/tmp/seed.bundle")
            ParcelFileDescriptor.AutoCloseInputStream(fd).use { input -> FileOutputStream(bundle).use { input.copyTo(it) } }
        }
        val bare = File(context.filesDir, "rec-seed.git")
        bare.deleteRecursively()
        Git.cloneRepository().setURI(bundle.absolutePath).setDirectory(bare).setBare(true).setBranch("main").call().close()
        val added = runBlocking { context.graph.git.add("file://${bare.absolutePath}", "main", null, null, null) }
        check(added is AddResult.Added) { "not added: $added" }
        println("REC_ADDED ${added.notebook.localId} ${added.notebook.name}")
    }
}
