package app.penmoss.engine.git

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The JGit transport (T50 G7, A824, A870) against local bare repositories (`file://`), as the
 * engine page uses it: fetch, list, read, commit on the remote head, a fast-forward push, a
 * rejected stale push, a directory target with a colleague, shallow history deepened for
 * History, redirects refused, the clone made again past its size, and cancel.
 */
class JGitTransportTest {
    @get:Rule
    val temp = TemporaryFolder()

    init {
        GitTestRepos.ready()
    }

    private val me = GitIdentity("Ryan on the Pixel", "ryan@example.invalid")

    private fun transport(remote: File, root: String = "", branch: String = "main", clone: File = temp.newFolder(), maxStore: Long = 20L * 1024 * 1024) =
        JGitTransport(File(clone, "repo.git"), GitTestRepos.url(remote), branch, root, { me }, { null }, maxStoreBytes = maxStore, clock = { 1_761_700_000_000 })

    private fun bytes(text: String) = text.toByteArray(Charsets.UTF_8)

    @Test
    fun aNewNotebookStartsTheBranchAndEachCommitIsBuiltOnTheRemoteHead() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val git = transport(remote)
        assertNull("no branch yet", git.fetch())
        val first = git.commit(null, mapOf(".penmoss/notebook.json" to bytes("{}\n")), "Penmoss: 0 notes [skip ci]")!!
        assertEquals(PushOutcome.PUSHED, git.push(first))
        assertEquals(first, git.fetch())
        assertEquals(first, GitTestRepos.head(remote, "main"))
        assertEquals("Ryan on the Pixel", GitTestRepos.author(remote, first).name)

        val second = git.commit(first, mapOf(".penmoss/notes/01JNOTE0000000000000000000/01JWRITER00000000000000000.yjs" to byteArrayOf(1, 2, 3)), "Penmoss: 1 note [skip ci]\n\nPenmoss-Writer: 01JWRITER00000000000000000 (device \"Pixel\")\n")!!
        assertEquals(PushOutcome.PUSHED, git.push(second))
        assertEquals(listOf(1, 0), GitTestRepos.parentCounts(remote, "main"))
        assertTrue(GitTestRepos.message(remote, second).contains("Penmoss-Writer: 01JWRITER00000000000000000"))
        val files = git.list(second)
        assertEquals(setOf(".penmoss/notebook.json", ".penmoss/notes/01JNOTE0000000000000000000/01JWRITER00000000000000000.yjs"), files.keys)
        assertEquals(listOf<Byte>(1, 2, 3), git.read(second, files.keys.toList())[".penmoss/notes/01JNOTE0000000000000000000/01JWRITER00000000000000000.yjs"]!!.toList())
        assertEquals(3L, git.sizes(second, listOf(".penmoss/notes/01JNOTE0000000000000000000/01JWRITER00000000000000000.yjs")).values.single())
        assertEquals(listOf(".penmoss/notes/01JNOTE0000000000000000000/01JWRITER00000000000000000.yjs"), git.changed(first, second))
        assertNull("nothing changes: no commit", git.commit(second, mapOf(".penmoss/notebook.json" to bytes("{}\n")), "x"))
    }

    @Test
    fun historyListsOneNotesDirectoryAtManyCommitsAndReadsItsBlobsById() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val git = transport(remote)
        assertNull(git.fetch())
        val dir = ".penmoss/notes/01JNOTE0000000000000000000/"
        val log = "${dir}01JWRITER00000000000000000.yjs"
        val first = git.commit(null, mapOf(log to byteArrayOf(1), ".penmoss/notes/01JOTHER000000000000000000/w.yjs" to byteArrayOf(9)), "first")!!
        val second = git.commit(first, mapOf(log to byteArrayOf(1, 2)), "second")!!
        val third = git.commit(second, mapOf("unrelated.md" to bytes("x")), "third")!!

        val listed = git.listDir(listOf(first, second, third), dir)
        assertEquals(listOf(first, second, third), listed.keys.toList())
        assertEquals(setOf(log), listed[first]!!.keys)
        assertEquals(1L, listed[first]!![log]!!.size)
        assertEquals(2L, listed[second]!![log]!!.size)
        // The note did not change in the third commit: the same blob.
        assertEquals(listed[second]!![log]!!.blob, listed[third]!![log]!!.blob)

        val ids = listed.values.flatMap { files -> files.values.map { it.blob } }
        val blobs = git.readBlobIds(ids)
        assertEquals(2, blobs.size)
        assertEquals(listOf<Byte>(1, 2), blobs[listed[second]!![log]!!.blob]!!.toList())
        assertEquals("a blob this clone lacks is left out", emptyMap<String, ByteArray>(), git.readBlobIds(listOf("0".repeat(40))))
        assertTrue(git.listDir(listOf(first), ".penmoss/notes/01JNONE0000000000000000000/")[first]!!.isEmpty())
        try {
            git.listDir(listOf(first), "../outside/")
            fail("a directory outside the notebook")
        } catch (expected: GitException) {
            assertTrue(expected.message!!.contains("outside"))
        }
    }

    @Test
    fun aStalePushIsRejectedAndNeverMerged() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val phone = transport(remote)
        assertNull(phone.fetch())
        val base = phone.commit(null, mapOf("a.md" to bytes("a")), "base")!!
        assertEquals(PushOutcome.PUSHED, phone.push(base))
        val other = transport(remote)
        assertEquals(base, other.fetch())
        assertEquals(PushOutcome.PUSHED, other.push(other.commit(base, mapOf("b.md" to bytes("b")), "other")!!))
        // The phone has not fetched: its commit on the old head must be refused.
        val stale = phone.commit(base, mapOf("c.md" to bytes("c")), "stale")!!
        assertEquals(PushOutcome.REJECTED, phone.push(stale))
        val head = phone.fetch()!!
        val rebuilt = phone.commit(head, mapOf("c.md" to bytes("c")), "rebuilt")!!
        assertEquals(PushOutcome.PUSHED, phone.push(rebuilt))
        assertEquals(setOf("a.md", "b.md", "c.md"), GitTestRepos.paths(remote, "main").toSet())
        assertTrue("never a merge", GitTestRepos.parentCounts(remote, "main").all { it <= 1 })
    }

    @Test
    fun aDirectoryTargetTouchesOnlyItsDirectoryAndLeavesTheColleagueAlone() {
        val remote = GitTestRepos.bare(temp.newFolder("code.git"))
        GitTestRepos.colleaguePush(remote, "main", mapOf("README.md" to "# Code\n", "src/app.js" to "x()\n", "docs/notes/README.md" to "hand-made\n"))
        val git = transport(remote, root = "docs/notes/")
        val head = git.fetch()!!
        assertEquals(setOf("docs/notes/README.md"), git.list(head).keys)
        val commit = git.commit(head, mapOf("docs/notes/.penmoss/notebook.json" to bytes("{}")), "Penmoss: 0 notes [skip ci]")!!
        assertEquals(PushOutcome.PUSHED, git.push(commit))
        assertEquals("# Code\n", GitTestRepos.fileAt(remote, "main", "README.md"))
        assertEquals("x()\n", GitTestRepos.fileAt(remote, "main", "src/app.js"))
        assertEquals("hand-made\n", GitTestRepos.fileAt(remote, "main", "docs/notes/README.md"))
        val after = GitTestRepos.colleaguePush(remote, "main", mapOf("src/app.js" to "y()\n"))
        assertEquals(after, git.fetch())
        assertEquals("only the notebook's directory is diffed", emptyList<String>(), git.changed(commit, after))
        for (outside in listOf("README.md", "docs/other.md", "docs/notes/../x.md", "docs/notes/.git/config", "docs/notes//x.md")) {
            try {
                git.commit(after, mapOf(outside to bytes("no")), "x")
                fail("wrote $outside")
            } catch (expected: GitException) {
                assertEquals(GitErrorCode.GIT, expected.code)
            }
        }
    }

    @Test
    fun anUnknownCommitHasNoChangeListAndAMissingFileReadsAsNothing() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val git = transport(remote)
        git.fetch()
        val one = git.commit(null, mapOf("a.md" to bytes("a")), "one")!!
        git.push(one)
        assertNull(git.changed("0123456789abcdef0123456789abcdef01234567", one))
        assertTrue(git.read(one, listOf("nope.md")).isEmpty())
        assertEquals("a", git.read(one, listOf("a.md")).getValue("a.md").toString(Charsets.UTF_8))
    }

    @Test
    fun aRewriteInTheClonesConfigIsRefusedBeforeAnythingIsSent() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val elsewhere = GitTestRepos.bare(temp.newFolder("elsewhere.git"))
        val clone = temp.newFolder()
        val git = transport(remote, clone = clone)
        git.fetch()
        val commit = git.commit(null, mapOf("a.md" to bytes("a")), "one")!!
        git.close()
        for ((section, sub, key) in listOf(Triple("url", GitTestRepos.url(elsewhere), "insteadOf"), Triple("url", GitTestRepos.url(elsewhere), "pushInsteadOf"), Triple("remote", "origin", "pushurl"))) {
            val repo = org.eclipse.jgit.storage.file.FileRepositoryBuilder().setGitDir(File(clone, "repo.git")).setBare().build()
            repo.config.load()
            val value = if (section == "url") GitTestRepos.url(remote) else GitTestRepos.url(elsewhere)
            repo.config.setString(section, sub, key, value)
            repo.config.save()
            repo.close()
            val again = transport(remote, clone = clone)
            for (call in listOf<() -> Unit>({ again.fetch() }, { again.push(commit) })) {
                try {
                    call()
                    fail("$section.$key was not refused")
                } catch (expected: GitException) {
                    assertEquals(GitErrorCode.REDIRECTED, expected.code)
                }
            }
            again.close()
            val clean = org.eclipse.jgit.storage.file.FileRepositoryBuilder().setGitDir(File(clone, "repo.git")).setBare().build()
            clean.config.load()
            clean.config.unsetSection(section, sub)
            if (section == "remote") clean.config.unset("remote", "origin", "pushurl")
            clean.config.save()
            clean.close()
        }
        assertNull("nothing reached the other repository", GitTestRepos.head(elsewhere, "main"))
        assertNull(GitTestRepos.head(remote, "main"))
    }

    @Test
    fun historyDeepensAShallowCloneAndNeverListsTheEdgeAsARoot() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val writer = transport(remote)
        writer.fetch()
        var head: String? = null
        val note = ".penmoss/notes/01JNOTE0000000000000000000/01JWRITER00000000000000000.yjs"
        for (i in 1..6) {
            val changes = if (i % 2 == 0) mapOf("other-$i.md" to bytes("$i")) else mapOf(note to bytes("v$i"))
            head = writer.commit(head, changes, "commit $i")!!
            assertEquals(PushOutcome.PUSHED, writer.push(head))
        }
        val phone = transport(remote)
        assertEquals(head, phone.fetch())
        val versions = phone.log(listOf(".penmoss/notes/01JNOTE0000000000000000000/"), 100)
        assertEquals(listOf("commit 5", "commit 3", "commit 1"), versions.map { it.message })
        assertEquals("v1", phone.read(versions.last().id, listOf(note)).getValue(note).toString(Charsets.UTF_8))
        assertEquals(6, phone.log(null, null).size)
    }

    @Test
    fun historyDeepensAShallowCloneMoreThanOnce() {
        // A note of more versions than one deepening reaches (PEN-292): 50 deep, then 500. The second
        // fetch of a clone that is shallow already failed ("Expected ACK/NAK, got: unshallow").
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val writer = transport(remote)
        writer.fetch()
        var head: String? = null
        val note = ".penmoss/notes/01JNOTE0000000000000000000/01JWRITER00000000000000000.yjs"
        for (i in 1..120) {
            head = writer.commit(head, mapOf(note to bytes("v$i")), "commit $i")!!
            assertEquals(PushOutcome.PUSHED, writer.push(head))
        }
        val clone = temp.newFolder()
        val phone = transport(remote, clone = clone)
        assertEquals(head, phone.fetch())
        val versions = phone.log(listOf(".penmoss/notes/01JNOTE0000000000000000000/"), 100)
        assertEquals((120 downTo 21).map { "commit $it" }, versions.map { it.message })
        // As deep as the 49 versions in 50 commits say 100 need, and a quarter more: not 500 (PEN-298).
        assertEquals(127, org.eclipse.jgit.storage.file.FileRepositoryBuilder().setGitDir(File(clone, "repo.git")).setBare().build().use { it.config.getInt("penmoss", null, "depth", 0) })
        // The next sync fetches as deep as History went, and syncs on: what others pushed, then its own.
        assertEquals(head, phone.fetch())
        for (i in 121..123) {
            head = writer.commit(head, mapOf(note to bytes("v$i")), "commit $i")!!
            assertEquals(PushOutcome.PUSHED, writer.push(head))
        }
        assertEquals(head, phone.fetch())
        head = phone.commit(head, mapOf(note to bytes("phone")), "from the phone")!!
        assertEquals(PushOutcome.PUSHED, phone.push(head))
        assertEquals(124, phone.log(null, null).size)
        // A phone that starts again over the same clone reads more of it.
        assertEquals(124, transport(remote, clone = clone).log(listOf(".penmoss/notes/01JNOTE0000000000000000000/"), 1000).size)
    }

    @Test
    fun theCloneIsMadeAgainPastItsSizeAndSyncsOn() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val clone = temp.newFolder()
        val git = transport(remote, clone = clone, maxStore = 1)
        git.fetch()
        val one = git.commit(null, mapOf("a.md" to bytes("a")), "one")!!
        git.push(one)
        assertTrue(File(clone, "repo.git").exists())
        git.maintain()
        // Made again and fetched at once (A1625): the head's files read before the next sync.
        assertTrue(File(clone, "repo.git").exists())
        assertFalse(File(clone, "repo.git.old").exists())
        assertEquals("a", String(git.read(one, listOf("a.md")).getValue("a.md")))
        assertEquals(one, git.fetch())
        val two = git.commit(one, mapOf("b.md" to bytes("b")), "two")!!
        assertEquals(PushOutcome.PUSHED, git.push(two))
    }

    @Test
    fun offlineTheCloneIsKeptRatherThanMadeAgain() {
        val remoteDir = temp.newFolder("remote.git")
        val remote = GitTestRepos.bare(remoteDir)
        val clone = temp.newFolder()
        val git = transport(remote, clone = clone, maxStore = 1)
        git.fetch()
        val one = git.commit(null, mapOf("attachments/p.png" to bytes("png")), "one")!!
        git.push(one)
        // The host can't be reached: the old clone stays, with the picture in it.
        remoteDir.deleteRecursively()
        git.maintain()
        assertEquals("png", String(git.read(one, listOf("attachments/p.png")).getValue("attachments/p.png")))
        assertFalse(File(clone, "repo.git.old").exists())
    }

    @Test
    fun cancelStopsWhatWaitsAndLaterCallsRun() {
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val git = transport(remote)
        git.fetch()
        val one = git.commit(null, mapOf("a.md" to bytes("a")), "one")!!
        // A call that waits for the lock while another runs, then a cancel: it fails as a timeout.
        val holding = CountDownLatch(1)
        val release = CountDownLatch(1)
        val holder = thread {
            synchronized(lockOf(git)) {
                holding.countDown()
                release.await(5, TimeUnit.SECONDS)
            }
        }
        holding.await()
        var failure: GitException? = null
        val waiter = thread { failure = runCatching { git.push(one) }.exceptionOrNull() as? GitException }
        Thread.sleep(100)
        git.cancel()
        release.countDown()
        holder.join()
        waiter.join()
        assertNotNull(failure)
        assertEquals(GitErrorCode.TIMEOUT, failure!!.code)
        assertEquals(PushOutcome.PUSHED, git.push(one))
    }

    @Test
    fun aBlobOverAMegabyteIsReadWholeNeverStreamed() {
        // Android's InflaterInputStream ends the inflater JGit lends it, so a streamed object failed
        // on a phone (PEN-292): a 10,000-note notebook's 2 MB WorkspaceDoc log never synced.
        val remote = GitTestRepos.bare(temp.newFolder("remote.git"))
        val big = ByteArray(2 * 1024 * 1024).also { java.util.Random(7).nextBytes(it) }
        val path = ".penmoss/workspace/01JWRITER00000000000000000.yjs"
        val writer = transport(remote)
        writer.fetch()
        assertEquals(PushOutcome.PUSHED, writer.push(writer.commit(null, mapOf(path to big), "Penmoss: 0 notes [skip ci]")!!))
        val clone = temp.newFolder()
        val reader = transport(remote, clone = clone)
        val head = reader.fetch()!!
        assertTrue(big.contentEquals(reader.read(head, listOf(path)).getValue(path)))
        org.eclipse.jgit.storage.file.FileRepositoryBuilder().setGitDir(File(clone, "repo.git")).setBare().build().use { repo ->
            repo.newObjectReader().use { objects ->
                val id = org.eclipse.jgit.lib.ObjectId.fromString(reader.list(head).getValue(path))
                assertFalse("streamed, as Android cannot", objects.open(id).isLarge)
            }
        }
    }

    private fun lockOf(git: JGitTransport): Any =
        JGitTransport::class.java.getDeclaredField("lock").apply { isAccessible = true }.get(git)
}
