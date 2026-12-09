package app.penmoss.ui.plugins

import app.penmoss.engine.api.PluginOriginSummary
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Install from GitHub's downloads on the phone (PEN-296 T9), the twin of `GitHubBrowse.pluginOffer`
 * and `plugin` in `@penmoss/git-notebook`: the latest release's `penmoss-plugin.zip`, else the
 * default branch's tarball; the token to the API only, never to the download it redirects to;
 * at most 20 MB.
 */
class GitHubPluginsTest {
    private val server = MockWebServer()
    private val seen = CopyOnWriteArrayList<Pair<String, String?>>()
    private val zip = byteArrayOf(80, 75, 5, 6, 1, 2, 3)
    private var release: String? = """{"tag_name":"v0.2.0","assets":[{"name":"notes.txt","size":1,"url":"URL/repos/jo/timeline/releases/assets/9"},{"name":"penmoss-plugin.zip","size":7,"url":"URL/repos/jo/timeline/releases/assets/1"}]}"""

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body.replace("URL", server.url("/").toString().trimEnd('/'))).build()

    @Before
    fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath
                seen += path to request.headers["Authorization"]
                // A sign-in GitHub no longer takes: 401 for anything asked with it.
                if (request.headers["Authorization"] == "Bearer expired") return json("""{"message":"Bad credentials"}""", 401)
                return when (path) {
                    "/repos/jo/timeline" -> json("""{"full_name":"jo/timeline","default_branch":"trunk"}""")
                    "/repos/jo/timeline/releases/latest" -> release?.let(::json) ?: json("""{"message":"Not Found"}""", 404)
                    "/repos/jo/timeline/releases/assets/1" ->
                        MockResponse.Builder().code(302).addHeader("Location", server.url("/download/asset").toString()).build()
                    "/repos/jo/timeline/branches/trunk" -> json("""{"name":"trunk","commit":{"sha":"1a2b3c4d5e6f"}}""")
                    "/repos/jo/timeline/tarball/1a2b3c4d5e6f" ->
                        MockResponse.Builder().code(302).addHeader("Location", server.url("/download/tarball").toString()).build()
                    "/download/asset", "/download/tarball" ->
                        if (request.headers["Authorization"] != null) MockResponse.Builder().code(400).build()
                        else MockResponse.Builder().code(200).body(okio.Buffer().write(zip)).build()
                    else -> json("""{"message":"Not Found"}""", 404)
                }
            }
        }
        server.start()
    }

    @After
    fun stop() = server.close()

    private val plugins get() = GitHubPlugins(OkHttpClient(), server.url("/").toString())

    @Test
    fun aReleasesZipIsTakenAndTheTokenNeverGoesToTheDownload() = runBlocking {
        val offer = plugins.offer("tok", "https://github.com/jo/timeline.git")
        assertTrue(offer is GitHubPlugins.Answer.Ok)
        val value = (offer as GitHubPlugins.Answer.Ok).value
        assertEquals(GitHubPlugins.Origin("jo/timeline", "v0.2.0", null, null), value.origin)
        assertEquals("zip", value.kind)
        val got = plugins.download("tok", value) as GitHubPlugins.Answer.Ok
        assertArrayEquals(zip, got.value.bytes)
        assertEquals("v0.2.0", got.value.origin.version)
        assertEquals("""{"repo":"jo/timeline","release":"v0.2.0","branch":null,"commit":null}""", got.value.origin.json)
        // The API calls carried the token; the download didn't.
        assertTrue(seen.filter { !it.first.startsWith("/download/") }.all { it.second == "Bearer tok" })
        assertEquals(listOf<String?>(null), seen.filter { it.first.startsWith("/download/") }.map { it.second })
    }

    @Test
    fun withoutAReleaseTheDefaultBranchAtItsHead() = runBlocking {
        release = null
        val offer = (plugins.offer(null, "jo/timeline") as GitHubPlugins.Answer.Ok).value
        assertEquals(GitHubPlugins.Origin("jo/timeline", null, "trunk", "1a2b3c4d5e6f"), offer.origin)
        assertEquals("trunk @1a2b3c4", offer.origin.version)
        assertEquals("tar.gz", offer.kind)
        val got = plugins.download(null, offer) as GitHubPlugins.Answer.Ok
        assertArrayEquals(zip, got.value.bytes)
        assertTrue(seen.all { it.second == null })
    }

    @Test
    fun saysWhyWhenItCant() = runBlocking {
        assertEquals(
            GitHubPlugins.Answer.Failed("GitHub has no such repository, or it is not shown to this sign-in."),
            plugins.offer(null, "jo/missing"),
        )
        assertEquals(GitHubPlugins.Answer.Failed("Give a repository as owner/name or its address."), plugins.offer(null, "not a repo"))
        release = """{"tag_name":"v9","assets":[{"name":"penmoss-plugin.zip","size":${21L * 1024 * 1024},"url":"URL/repos/jo/timeline/releases/assets/1"}]}"""
        assertEquals(GitHubPlugins.Answer.Failed(GitHubPlugins.TOO_BIG), plugins.offer(null, "jo/timeline"))
    }

    @Test
    fun readsARepositoryAsTypedAndKnowsANewerOne() {
        for (input in listOf("jo/timeline", " github.com/jo/timeline ", "https://github.com/jo/timeline.git", "https://github.com/jo/timeline/releases/tag/v1", "git@github.com:jo/timeline.git")) {
            assertEquals(input, "jo/timeline", GitHubPlugins.parseRepo(input))
        }
        for (input in listOf("", "jo", "https://gitlab.com/jo/timeline", "jo/..", "-jo/x")) assertNull(input, GitHubPlugins.parseRepo(input))
        val installed = PluginOriginSummary("jo/timeline", release = "v0.1.0")
        assertFalse(GitHubPlugins.isNewer(installed, GitHubPlugins.Origin("jo/timeline", "v0.1.0", null, null)))
        assertTrue(GitHubPlugins.isNewer(installed, GitHubPlugins.Origin("jo/timeline", "v0.2.0", null, null)))
        val branch = PluginOriginSummary("jo/b", branch = "main", commit = "a")
        assertFalse(GitHubPlugins.isNewer(branch, GitHubPlugins.Origin("jo/b", null, "main", "a")))
        assertTrue(GitHubPlugins.isNewer(branch, GitHubPlugins.Origin("jo/b", null, "main", "b")))
    }

    @Test
    fun aSignInGitHubRefusesGivesWayToNone() = runBlocking {
        val offer = (plugins.offer("expired", "jo/timeline") as GitHubPlugins.Answer.Ok).value
        assertTrue(offer.anonymous)
        val got = plugins.download("expired", offer) as GitHubPlugins.Answer.Ok
        assertArrayEquals(zip, got.value.bytes)
        // After the refusal, nothing more was asked with it.
        assertEquals(1, seen.count { it.second == "Bearer expired" })
    }
}
