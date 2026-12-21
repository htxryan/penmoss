package app.penmoss.capture

import app.penmoss.data.Attachments
import app.penmoss.data.PictureRefused
import app.penmoss.engine.api.ClipComposeRequest
import app.penmoss.engine.api.ClipNote
import app.penmoss.engine.api.ClipRead
import app.penmoss.engine.api.ClipShot
import app.penmoss.engine.api.NotebookApi
import java.io.IOException

/**
 * A page drawn as a browser draws it (PEN-213), in a process of its own on the phone: its HTML
 * once its scripts ran, and a full-length picture of it.
 */
fun interface PageRenderer {
    /** [ClipFailed] when the page can't be drawn. */
    suspend fun render(url: String, html: Boolean, screenshot: Boolean): Rendered

    class Rendered(val url: String, val html: String?, val shot: Shot?)

    /** A JPEG 1280 px wide, and whether it was cut at [WebClip.SCREENSHOT_HEIGHT]. */
    class Shot(val bytes: ByteArray, val cut: Boolean)
}

/**
 * Saves a clip's page (PEN-213) as the Mac does, on the phone: [fetcher] fetches the page and its
 * pictures (public addresses only), the notebook's engine page reads it and puts the note
 * together (`@penmoss/editor/clip`, the Mac's code), the pictures and the screenshot are stored
 * as the capture's attachments, uploaded before it is sent.
 */
class Clipper(
    private val fetcher: PageFetcher,
    private val api: NotebookApi,
    private val pictures: Attachments,
    /** None where the phone can't draw a page: Save Screenshot is then not offered. */
    private val renderer: PageRenderer?,
) {
    /** A clip's note, and the attachments it names (`attachments/…` paths). */
    class Clipped(val note: ClipNote, val paths: List<String>, val pictures: Int)

    /** What the capture asked for: its whole text, the link, and the boxes ticked. */
    class Ask(val text: String, val url: String, val pageText: Boolean, val screenshot: Boolean)

    /** The clip's note; [ClipFailed] says why when the page can't be saved. */
    suspend fun clip(ask: Ask): Clipped {
        var finalUrl = ask.url
        var read: ClipRead? = null
        var drawn: PageRenderer.Shot? = null
        if (ask.pageText) {
            val page = fetcher.page(ask.url)
            finalUrl = page.url
            read = api.clipRead(page.url, page.contentType, page.bytes)
            // A page its scripts draw: read it again as the hidden web view draws it.
            if (!read.hasText && renderer != null) {
                val rendered = try {
                    renderer.render(ask.url, html = true, screenshot = ask.screenshot)
                } catch (error: ClipFailed) {
                    if (ask.screenshot) throw error
                    null
                }
                val again = rendered?.html?.let { html -> api.clipRead(rendered.url, "text/html; charset=utf-8", html.toByteArray()) }
                if (again?.hasText == true) read = again
                drawn = rendered?.shot
            }
        }
        if (ask.screenshot && drawn == null) {
            val rendered = (renderer ?: throw ClipFailed("screenshot")).render(ask.url, html = false, screenshot = true)
            drawn = rendered.shot ?: throw ClipFailed("screenshot")
            if (!ask.pageText) finalUrl = rendered.url
        }
        val paths = mutableListOf<String>()
        val shot = drawn?.let { taken ->
            val path = store(taken.bytes) ?: throw ClipFailed("screenshot")
            paths += path
            ClipShot(path, taken.cut)
        }
        // Each picture the store takes, in order; one it doesn't (or the site won't give) is its alt text.
        val stored = linkedMapOf<String, String>()
        for (address in read?.pictures.orEmpty().take(WebClip.PICTURES)) {
            val bytes = fetcher.picture(address) ?: continue
            val path = store(bytes) ?: continue
            stored[address] = path
            if (path !in paths) paths += path
        }
        val note = api.clipCompose(
            ClipComposeRequest(
                url = ask.url,
                finalUrl = finalUrl,
                text = ask.text,
                page = read?.page,
                stored = stored,
                screenshot = shot,
            ),
        )
        return Clipped(note, paths, stored.size)
    }

    private suspend fun store(bytes: ByteArray): String? = try {
        pictures.add(bytes, null)
    } catch (error: PictureRefused) {
        null
    } catch (error: IOException) {
        null
    }
}
