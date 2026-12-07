package app.penmoss.git

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.penmoss.engine.git.GitIdentity
import app.penmoss.engine.git.JGitSetup
import app.penmoss.engine.git.JGitTransport
import app.penmoss.engine.git.PushOutcome
import org.eclipse.jgit.api.Git
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.Random

/**
 * A blob over a megabyte read through JGit on the phone (PEN-292). Android's
 * `InflaterInputStream.close()` ends the inflater JGit lends it, so JGit streaming an object
 * failed with "Inflater has been closed": a notebook of 10,000 notes, whose WorkspaceDoc log is
 * 2 MB, never synced. JGitSetup reads every object whole instead.
 */
@RunWith(AndroidJUnit4::class)
class LargeBlobInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun aTwoMegabyteLogIsReadOnThePhone() {
        val root = File(context.cacheDir, "large-blob-${System.nanoTime()}")
        try {
            JGitSetup.install(File(root, "jgit"))
            val remote = File(root, "remote.git")
            Git.init().setBare(true).setDirectory(remote).setInitialBranch("main").call().close()
            val me = GitIdentity("Pixel", "pixel@example.invalid")
            fun transport(dir: String) = JGitTransport(File(root, "$dir/repo.git"), "file://${remote.absolutePath}", "main", "", { me }, { null })
            val big = ByteArray(2 * 1024 * 1024).also { Random(7).nextBytes(it) }
            val path = ".penmoss/workspace/01JWRITER00000000000000000.yjs"
            val writer = transport("writer")
            writer.fetch()
            assertEquals(PushOutcome.PUSHED, writer.push(writer.commit(null, mapOf(path to big), "Penmoss: 0 notes [skip ci]")!!))
            val phone = transport("phone")
            val head = phone.fetch()!!
            assertTrue("the log as it was written", big.contentEquals(phone.read(head, listOf(path)).getValue(path)))
            writer.close()
            phone.close()
        } finally {
            root.deleteRecursively()
        }
    }
}
