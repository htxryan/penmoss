package app.penmoss.capture

import app.penmoss.editor.RemotePictures
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * Web clips on the phone (PEN-213): core's limits, reasons and link rule, as
 * `contract/clip-v1.json` has them; and the fetcher's public-address guard, redirects and limits.
 * MockWebServer speaks on loopback, so the tests that fetch let loopback through; the refusals use
 * the real rules.
 */
class WebClipsTest {
    private val contract = Json.parseToJsonElement(
        (System.getProperty("penmoss.contract")?.let { File(it).resolveSibling("clip-v1.json") } ?: File("../contract/clip-v1.json")).readText(),
    ).jsonObject

    private val server = MockWebServer()

    @Before
    fun start() = server.start()

    @After
    fun stop() = server.close()

    private val onLoopback = PageFetcher(allowed = { it.isLoopbackAddress || RemotePictures.isPublic(it) })

    private fun page(body: String, type: String = "text/html; charset=utf-8", code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("Content-Type", type).body(body).build()

    private fun reasonOf(block: suspend () -> Unit): String = try {
        runBlocking { block() }
        fail("expected a refusal")
        ""
    } catch (error: ClipFailed) {
        error.reason
    }

    @Test
    fun limitsAndReasonsAreCores() {
        val limits = contract.getValue("limits").jsonObject
        assertEquals(limits.getValue("pageBytes").jsonPrimitive.int, WebClip.PAGE_BYTES)
        assertEquals(limits.getValue("pageMs").jsonPrimitive.int.toLong(), WebClip.PAGE_MS)
        assertEquals(limits.getValue("pictureMs").jsonPrimitive.int.toLong(), WebClip.PICTURE_MS)
        assertEquals(limits.getValue("screenshotMs").jsonPrimitive.int.toLong(), WebClip.SCREENSHOT_MS)
        assertEquals(limits.getValue("redirects").jsonPrimitive.int, WebClip.REDIRECTS)
        assertEquals(limits.getValue("pictures").jsonPrimitive.int, WebClip.PICTURES)
        assertEquals(limits.getValue("screenshotWidth").jsonPrimitive.int, WebClip.SCREENSHOT_WIDTH)
        assertEquals(limits.getValue("screenshotHeight").jsonPrimitive.int, WebClip.SCREENSHOT_HEIGHT)
        assertEquals(limits.getValue("address").jsonPrimitive.int, WebClip.ADDRESS)
        val reasons = contract.getValue("reasons").jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(reasons, WebClip.REASONS)
        assertEquals("Couldn’t save the page: the site answered 404.", WebClip.problem("status", 404))
    }

    @Test
    fun findsTheLinkAsCoreDoes() {
        val cases = contract.getValue("links").jsonArray.map { it.jsonArray }
        assertTrue(cases.size > 10)
        for (case in cases) {
            val want = case[1].takeUnless { it is JsonNull }?.jsonPrimitive?.content
            assertEquals(case[0].jsonPrimitive.content, want, WebClip.linkIn(case[0].jsonPrimitive.content))
        }
    }

    @Test
    fun fetchesAPageThroughRedirectsWithNoCookies() = runBlocking {
        server.enqueue(MockResponse.Builder().code(302).addHeader("Location", "/veg").build())
        server.enqueue(page("<h1>Tomatoes</h1>"))
        val got = onLoopback.page(server.url("/moved").toString())
        assertEquals(server.url("/veg").toString(), got.url)
        assertArrayEquals("<h1>Tomatoes</h1>".toByteArray(), got.bytes)
        server.takeRequest()
        val request = server.takeRequest()
        assertNull(request.headers["Cookie"])
        assertTrue(request.headers["Accept"].orEmpty().startsWith("text/html"))
    }

    @Test
    fun refusesWhatCantBeSaved() {
        server.enqueue(page("gone", code = 404))
        assertEquals("status", reasonOf { onLoopback.page(server.url("/gone").toString()) })
        server.enqueue(page("%PDF", type = "application/pdf"))
        assertEquals("type", reasonOf { onLoopback.page(server.url("/a.pdf").toString()) })
        repeat(WebClip.REDIRECTS + 1) { server.enqueue(MockResponse.Builder().code(302).addHeader("Location", "/again").build()) }
        assertEquals("redirects", reasonOf { onLoopback.page(server.url("/loop").toString()) })
        assertEquals("scheme", reasonOf { onLoopback.page("ftp://example.com/a") })
        assertEquals("scheme", reasonOf { onLoopback.page("https://me:secret@example.com/a") })
    }

    @Test
    fun neverReachesThisPhoneOrTheHomeNetwork() {
        // The real rules: loopback, private and link-local addresses are refused, after DNS too.
        val real = PageFetcher()
        assertEquals("address", reasonOf { real.page(server.url("/a").toString()) })
        assertEquals("address", reasonOf { real.page("http://192.168.1.1/admin") })
        assertEquals("address", reasonOf { real.page("http://169.254.169.254/latest") })
        assertEquals("address", reasonOf { real.page("http://localhost:8080/") })
        assertEquals("address", reasonOf { real.page("http://[::1]/") })
        // A public page that redirects to the home network stops at the redirect.
        server.enqueue(MockResponse.Builder().code(302).addHeader("Location", "http://10.0.0.1/").build())
        assertEquals("address", reasonOf { onLoopback.page(server.url("/out").toString()) })
        assertEquals(0, server.requestCount - 1)
    }

    @Test
    fun aPictureThatCantBeHadIsNull() = runBlocking {
        server.enqueue(MockResponse.Builder().code(500).build())
        assertNull(onLoopback.picture(server.url("/a.png").toString()))
        assertNull(PageFetcher().picture("http://10.0.0.2/a.png"))
    }
}
