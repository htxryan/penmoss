package app.penmoss.capture

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.penmoss.FakeApi
import app.penmoss.data.Attachments
import app.penmoss.data.NoteStore
import app.penmoss.data.PenmossDatabase
import app.penmoss.editor.RemotePictures
import app.penmoss.engine.api.CaptureClip
import app.penmoss.engine.api.CaptureRequest
import app.penmoss.engine.api.ClipComposeRequest
import app.penmoss.engine.api.ClipNote
import app.penmoss.engine.api.ClipRead
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Web clips from the capture sheet (PEN-213): the capture is saved at once, offline too; when it
 * is sent, its page is fetched, read and composed by the engine page, its pictures and screenshot
 * stored and uploaded first, then it goes as a new Inbox note with its source. A page that can't
 * be saved waits in Home's list, where Save Link Only sends the capture as typed.
 */
@RunWith(AndroidJUnit4::class)
class CaptureClipsTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val server = MockWebServer()
    private var clock = 1_760_986_000_000L
    private val reads = CopyOnWriteArrayList<String>()
    private val composed = CopyOnWriteArrayList<ClipComposeRequest>()
    private val api = object : FakeApi() {
        override suspend fun clipRead(url: String, contentType: String?, bytes: ByteArray): ClipRead {
            reads += String(bytes)
            return ClipRead(
                JsonObject(
                    mapOf(
                        "title" to JsonPrimitive("Raised Beds"),
                        "html" to JsonPrimitive("<p>Beds</p>"),
                        "pictures" to JsonArray(listOf(JsonPrimitive(server.url("/bed.png").toString()))),
                    ),
                ),
            )
        }

        override suspend fun clipCompose(request: ClipComposeRequest): ClipNote {
            composed += request
            val pictures = request.stored.values.joinToString("\n\n") { "![]($it)" }
            val shot = request.screenshot?.let { "\n\n## Screenshot\n\n![Screenshot of Raised Beds](${it.path})" }.orEmpty()
            return ClipNote("Raised Beds", "<${request.url}>\n\nBeds\n\n$pictures$shot", request.finalUrl)
        }
    }
    private val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7)
    private val jpeg = byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 0xe0.toByte(), 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0)
    private var rendered = 0
    private val renderer = PageRenderer { url, _, screenshot ->
        rendered++
        PageRenderer.Rendered(url, null, if (screenshot) PageRenderer.Shot(jpeg, cut = false) else null)
    }
    private lateinit var db: PenmossDatabase
    private lateinit var pictures: Attachments
    private lateinit var captures: Captures

    @Before
    fun open() {
        server.start()
        db = PenmossDatabase.inMemory(ApplicationProvider.getApplicationContext())
        pictures = Attachments(db.attachments(), folder.newFolder("a"), folder.newFolder("c"), api, now = { clock })
        val fetcher = PageFetcher(allowed = { it.isLoopbackAddress || RemotePictures.isPublic(it) })
        captures = Captures(
            db.captures(),
            NoteStore(db),
            pictures,
            api,
            now = { clock },
            zone = { "Europe/Paris" },
            clipper = Clipper(fetcher, api, pictures, renderer),
        )
    }

    @After
    fun close() {
        db.close()
        server.close()
    }

    private fun page(code: Int = 200, body: String = "<h1>Raised Beds</h1>") =
        MockResponse.Builder().code(code).addHeader("Content-Type", "text/html").body(body).build()

    @Test
    fun aClipSavesItsPageThenGoesAsANewInboxNoteWithItsSource() = runBlocking {
        val link = server.url("/moved").toString()
        val saved = captures.save("c1", "$link\nfor the allotment", emptyList(), CaptureRequest.DAILY, Captures.Clip(link, pageText = true, screenshot = true))!!
        // Saved at once, offline too: the page waits for the send.
        assertEquals(CaptureRequest.INBOX, saved.destination)
        assertEquals(0, server.requestCount)
        server.enqueue(MockResponse.Builder().code(302).addHeader("Location", "/beds").build())
        server.enqueue(page())
        server.enqueue(MockResponse.Builder().code(200).addHeader("Content-Type", "image/png").body(okio.Buffer().write(png)).build())
        // The page, read and composed; its picture and screenshot wait to upload, so nothing is sent yet.
        assertEquals(0, captures.sendDue())
        assertEquals(listOf("<h1>Raised Beds</h1>"), reads.toList())
        val asked = composed.single()
        assertEquals(link, asked.url)
        assertEquals(server.url("/beds").toString(), asked.finalUrl)
        assertEquals(1, asked.stored.size)
        assertFalse(asked.screenshot!!.cut)
        assertEquals(1, rendered)
        val row = db.captures().get("c1")!!
        assertEquals("Raised Beds", row.clipTitle)
        assertEquals(2, row.pictures.split(' ').size)
        // Uploaded, it goes: a new Inbox note, titled by the page, with its source.
        pictures.uploadDue()
        assertEquals(1, captures.sendDue())
        val sent = api.captures.single()
        assertEquals(CaptureRequest.INBOX, sent.destination)
        assertEquals(CaptureClip("Raised Beds", server.url("/beds").toString()), sent.clip)
        assertTrue(sent.text.startsWith("<$link>"))
        assertTrue(sent.text.contains("## Screenshot"))
    }

    @Test
    fun aPageThatCantBeSavedWaitsThenGoesAsTypedWithSaveLinkOnly() = runBlocking {
        val link = server.url("/gone").toString()
        captures.save("c1", "$link later", emptyList(), CaptureRequest.DAILY, Captures.Clip(link, pageText = true, screenshot = false))
        server.enqueue(page(code = 404))
        assertEquals(0, captures.sendDue())
        val listed = captures.observeRefusedList().first().single()
        assertEquals("Couldn’t save the page: the site answered 404.", listed.reason)
        assertTrue(listed.clipFailed)
        assertFalse(listed.missingPictures)
        // Save Link Only: as typed, where the sheet said, no clip.
        captures.linkOnly("c1")
        assertEquals(1, captures.sendDue())
        val sent = api.captures.single()
        assertEquals(CaptureRequest.DAILY, sent.destination)
        assertEquals("$link later", sent.text)
        assertNull(sent.clip)
    }

    @Test
    fun aSiteThatIsDownIsTriedAgainAFewTimesBeforeItWaits() = runBlocking {
        val link = server.url("/down").toString()
        captures.save("c1", link, emptyList(), CaptureRequest.INBOX, Captures.Clip(link, pageText = true, screenshot = false))
        repeat(Captures.CLIP_TRIES) {
            server.enqueue(page(code = 503))
            assertEquals(0, captures.sendDue())
            assertEquals(emptyList<String>(), captures.observeRefusedList().first().map { it.id })
            clock += Captures.MAX_BACKOFF_MS
        }
        server.enqueue(page(code = 503))
        assertEquals(0, captures.sendDue())
        assertEquals("Couldn’t save the page: the site answered 503.", captures.observeRefusedList().first().single().reason)
        // Try Again starts it afresh: this time the site answers.
        captures.retry("c1")
        server.enqueue(page())
        server.enqueue(MockResponse.Builder().code(404).build())
        // Its picture couldn't be had (it becomes its alt text), so nothing waits to upload: it goes.
        assertEquals(1, captures.sendDue())
        assertEquals("Raised Beds", api.captures.single().clip?.title)
    }
}
