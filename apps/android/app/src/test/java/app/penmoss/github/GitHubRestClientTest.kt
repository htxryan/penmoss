package app.penmoss.github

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
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/** Unit tests for the shared Kotlin [GitHubRestClient] (A1738, A1989). */
class GitHubRestClientTest {
    private val server = MockWebServer()
    private val seen = CopyOnWriteArrayList<RecordedRequest>()
    private var handler: (RecordedRequest) -> MockResponse = {
        MockResponse.Builder().code(200).body("""{"ok":true}""").build()
    }

    @Before
    fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                seen += request
                return handler(request)
            }
        }
        server.start()
    }

    @After
    fun stop() = server.close()

    private fun base(): String = server.url("/").toString().trimEnd('/')

    private fun client(userAgent: String = GitHubRestClient.DEFAULT_USER_AGENT) =
        GitHubRestClient(OkHttpGitHubTransport(OkHttpClient()), api = base(), userAgent = userAgent)

    @Test
    fun sendsStandardGitHubHeadersAndRefusesCrossHostTokenRequests() = runBlocking {
        val reply = client("penmoss-test").json("GET", "${base()}/user", token = "secret-tok")
        assertTrue(reply.ok)
        val req = seen.single()
        assertEquals("Bearer secret-tok", req.headers["Authorization"])
        assertEquals(GitHubRestClient.ACCEPT_JSON, req.headers["Accept"])
        assertEquals(GitHubRestClient.API_VERSION, req.headers["X-GitHub-Api-Version"])
        assertEquals("penmoss-test", req.headers["User-Agent"])

        try {
            client().json("GET", "https://evil.example/user", token = "secret-tok")
            fail("Expected WrongHost")
        } catch (_: GitHubRestException.WrongHost) {
            assertEquals("no network call sent to wrong host", 1, seen.size)
        }
    }

    @Test
    fun classifiesPrimaryAndSecondaryRateLimitsAndExtractsErrorDetails() {
        val h429 = mapOf("retry-after" to "42.2")
        assertTrue(GitHubRestClient.isRateLimited(429, h429, ""))
        assertEquals(43L, GitHubRestClient.retryAfterSeconds(h429))

        assertTrue(GitHubRestClient.isRateLimited(403, mapOf("x-ratelimit-remaining" to "0"), "API rate limit"))
        assertTrue(GitHubRestClient.isRateLimited(403, emptyMap(), "You have exceeded a secondary rate limit"))
        assertFalse(GitHubRestClient.isRateLimited(403, emptyMap(), "Resource not accessible by integration"))

        val body = """{"message":"Validation Failed","errors":[{"message":"name already exists"}]}"""
        assertEquals("Validation Failed: name already exists", GitHubRestClient.errorDetail(body))
        assertEquals("name already exists", GitHubRestClient.firstErrorOrMessage(body))
        assertEquals(
            "https://api.github.com/user/repos?page=2",
            GitHubRestClient.nextLink("""<https://api.github.com/user/repos?page=2>; rel="next", <https://api.github.com/user/repos?page=3>; rel="last""""),
        )
        assertNull(GitHubRestClient.nextLink("""<https://api.github.com/user/repos?page=1>; rel="prev""""))
    }

    @Test
    fun downloadRedirectedDropsTokenOnRedirectAndEnforcesMaxBytes() = runBlocking {
        val payload = byteArrayOf(1, 2, 3, 4, 5)
        handler = { req ->
            when (req.url.encodedPath) {
                "/repos/a/b/tarball/sha" -> MockResponse.Builder()
                    .code(302)
                    .addHeader("Location", "${base()}/cdn/archive")
                    .build()
                "/cdn/archive" -> MockResponse.Builder()
                    .code(200)
                    .body(okio.Buffer().write(payload))
                    .build()
                else -> MockResponse.Builder().code(404).build()
            }
        }
        val got = client().downloadRedirected(
            url = "${base()}/repos/a/b/tarball/sha",
            token = "tok",
            accept = GitHubRestClient.ACCEPT_JSON,
            maxBytes = 100,
        )
        assertEquals(200, got.status)
        assertArrayEquals(payload, got.bytes)
        assertEquals("Bearer tok", seen[0].headers["Authorization"])
        assertNull("redirect target must never receive Authorization", seen[1].headers["Authorization"])

        try {
            client().downloadRedirected(
                url = "${base()}/repos/a/b/tarball/sha",
                token = "tok",
                accept = GitHubRestClient.ACCEPT_JSON,
                maxBytes = 3,
            )
            fail("Expected TooBig")
        } catch (_: GitHubRestException.TooBig) {
            // expected
        }
    }
}
