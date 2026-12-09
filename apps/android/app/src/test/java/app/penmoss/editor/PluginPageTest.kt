package app.penmoss.editor

import android.net.Uri
import android.webkit.WebResourceResponse
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.engine.bridge.FromPlugin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayInputStream
import java.io.File

/**
 * What the plug-in page's WebView may reach (PEN-296 T4, P6): its own assets, the runner frames
 * the page registered (each under the CSP the page made), the item's attachments as data, and the
 * hosts a registered frame was granted. Everything else is refused without the network, and the
 * window never leaves the page.
 */
@RunWith(AndroidJUnit4::class)
class PluginPageTest {
    private val asset = WebResourceResponse("text/javascript", "utf-8", ByteArrayInputStream(ByteArray(1)))
    private val frames = PluginPage.PluginFrames()
    private val external = mutableListOf<Uri>()
    private val file = File.createTempFile("attachment", ".woff2").apply { writeBytes(byteArrayOf(1, 2, 3)) }
    private val client = PluginPage.Client(
        serve = { asset },
        frames = frames,
        attachment = { sha, _ -> file.takeIf { sha != MISSING } },
        openExternally = { external += it },
        onRendererGone = {},
    )

    private fun uri(text: String) = Uri.parse(text)

    private fun body(response: WebResourceResponse) = response.data.readBytes().toString(Charsets.UTF_8)

    @Test
    fun servesARegisteredFrameUnderItsOwnCspAndRefusesAnyOther() {
        frames.register(FromPlugin.Frame(ID, "default-src 'none'; sandbox allow-scripts", "<!doctype html><p>Runner</p>", emptyList()))
        val served = client.intercept(uri("https://penmoss-frame.invalid/frame?n=$ID"))!!
        assertEquals(200, served.statusCode)
        assertEquals("default-src 'none'; sandbox allow-scripts", served.responseHeaders["Content-Security-Policy"])
        assertEquals("nosniff", served.responseHeaders["X-Content-Type-Options"])
        assertEquals("<!doctype html><p>Runner</p>", body(served))
        for (url in listOf(
            "https://penmoss-frame.invalid/frame?n=NotRegisteredFrameId",
            "https://penmoss-frame.invalid/frame?n=$ID&g=extra",
            "https://penmoss-frame.invalid/other?n=$ID",
            "https://penmoss-frame.invalid/frame",
        )) {
            val refused = client.intercept(uri(url))!!
            assertEquals(url, 403, refused.statusCode)
            assertEquals(url, "default-src 'none'; sandbox", refused.responseHeaders["Content-Security-Policy"])
        }
        // A frame the page ended is gone with the page.
        frames.clear()
        assertEquals(403, client.intercept(uri("https://penmoss-frame.invalid/frame?n=$ID"))!!.statusCode)
    }

    @Test
    fun servesThePagesAssetsAndTheItemsAttachmentsAsData() {
        assertSame(asset, client.intercept(uri(EditorWebView.urlOf(PluginPage.PAGE))))
        val font = client.intercept(uri("https://appassets.androidplatform.net/attachments/${"a".repeat(64)}.woff2"))!!
        assertEquals(200, font.statusCode)
        assertEquals("application/octet-stream", font.mimeType)
        assertEquals("default-src 'none'; sandbox", font.responseHeaders["Content-Security-Policy"])
        assertEquals(404, client.intercept(uri("https://appassets.androidplatform.net/attachments/$MISSING.png"))!!.statusCode)
    }

    @Test
    fun letsThroughOnlyTheHostsARegisteredFrameWasGranted() {
        for (url in listOf("https://api.example.com/v1", "https://evil.example/x", "http://api.example.com/v1")) {
            assertEquals(url, 403, client.intercept(uri(url))!!.statusCode)
        }
        frames.register(FromPlugin.Frame(ID, "csp", "<p></p>", listOf("api.example.com", "*.tiles.example.org")))
        assertNull(client.intercept(uri("https://api.example.com/v1")))
        assertNull(client.intercept(uri("https://a.tiles.example.org/1.png")))
        for (url in listOf(
            "http://api.example.com/v1",
            "https://api.example.com:8443/v1",
            "https://tiles.example.org/1.png",
            "https://evil.example/x",
            "https://api.example.com.evil.example/x",
        )) {
            assertEquals(url, 403, client.intercept(uri(url))!!.statusCode)
        }
    }

    @Test
    fun theWindowStaysOnThePageAndAFrameLoadsOnlyTheRunner() {
        assertTrue(client.allowNavigation(uri(EditorWebView.urlOf(PluginPage.PAGE)), mainFrame = true))
        assertFalse(client.allowNavigation(uri("https://example.com/"), mainFrame = true))
        assertEquals(listOf(uri("https://example.com/")), external)
        assertFalse(client.allowNavigation(uri("https://penmoss-frame.invalid/frame?n=$ID"), mainFrame = true))
        assertTrue(client.allowNavigation(uri("https://penmoss-frame.invalid/frame?n=$ID"), mainFrame = false))
        assertTrue(client.allowNavigation(uri("about:blank"), mainFrame = false))
        for (url in listOf("https://example.com/", "file:///etc/hosts", "javascript:alert(1)", "https://appassets.androidplatform.net/assets/editor/index.html")) {
            assertFalse(url, client.allowNavigation(uri(url), mainFrame = false))
        }
    }

    private companion object {
        const val ID = "AbCdEfGhIjKlMnOpQrSt"
        val MISSING = "b".repeat(64)
    }
}
