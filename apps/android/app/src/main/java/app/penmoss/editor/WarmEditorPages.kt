package app.penmoss.editor

import android.content.Context
import android.content.MutableContextWrapper
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import app.penmoss.engine.bridge.BridgeProtocol
import app.penmoss.engine.bridge.FromEditor

/**
 * The note's editor page, kept warm between notes (PEN-294, A1807). Opening a note made a new
 * WebView and booted the editor in it each time; now the page a note screen leaves, once its note
 * is closed, waits for the next note, which it opens with only that note's own load.
 *
 * The page itself starts each note afresh (`open` builds a new document, undo history and
 * selection, from the top), so nothing of one note carries to the next. Here, everything the page
 * calls into (its messages, pickers, pictures, a crash) goes to the screen it serves now, never to
 * the one before; the screen is told the page is ready, as a new page would say. At most one page
 * waits, and only one whose note closed cleanly and whose renderer lives. The theme preview and
 * the graph drop it before they make their own (A418), and so does a phone short of memory.
 */
class WarmEditorPages internal constructor() : NotePages {
    /** One editor page and the screen it serves now: none while it waits. */
    private class Page(val view: WebView, val context: MutableContextWrapper) {
        var channel: EditorWebView.Channel? = null
        var hooks: NotePages.Hooks? = null
        var reply: JavaScriptReplyProxy? = null
        var ready = false
        var dead = false
    }

    private val pages = mutableMapOf<View, Page>()
    private var waiting: Page? = null
    private val main = Handler(Looper.getMainLooper())

    /** Whether a page waits for the next note (tests). */
    val warm: Boolean get() = waiting != null

    override fun create(context: Context, noteId: String, channel: EditorWebView.Channel, hooks: NotePages.Hooks): View {
        val kept = waiting?.takeIf { !it.dead }
        waiting = null
        if (kept != null) {
            kept.context.baseContext = context
            (kept.view.parent as? ViewGroup)?.removeView(kept.view)
            kept.view.onResume()
            kept.channel = channel
            kept.hooks = hooks
            kept.reply?.let(channel::attach)
            // Ready long ago: told now, so the screen opens its note as on a new page. Posted, so
            // it comes after the screen has the view, never inside its composition.
            if (kept.ready) main.post { if (kept.hooks === hooks) hooks.onMessage(READY) }
            return kept.view
        }
        val wrapper = MutableContextWrapper(context)
        lateinit var page: Page
        val view = EditorWebView.create(
            wrapper,
            channel,
            onMessage = { raw ->
                if (!page.ready && raw.contains(READY_TYPE) && BridgeProtocol.decodeFromEditor(raw) == FromEditor.Ready) page.ready = true
                page.hooks?.onMessage?.invoke(raw)
            },
            onRendererGone = {
                page.dead = true
                if (waiting === page) drop() else page.hooks?.onRendererGone?.invoke()
            },
            onBytes = { page.hooks?.onBytes?.invoke(it) },
            picture = { sha, ext -> page.hooks?.picture?.invoke(sha, ext) },
            onPickImages = { page.hooks?.onPickImages?.invoke() },
            onPickFiles = { page.hooks?.onPickFiles?.invoke() },
            remote = { page.hooks?.remote?.invoke(it) },
            dispatchesKeys = true,
            // A plug-in block's editor over the note (PEN-296 P12).
            blockFrames = true,
            onReply = { reply ->
                page.reply = reply
                page.channel?.attach(reply)
            },
        )
        page = Page(view, wrapper).also {
            it.channel = channel
            it.hooks = hooks
        }
        pages[view] = page
        return view
    }

    override fun release(view: View, closed: Boolean) {
        val page = pages[view] ?: return super.release(view, closed)
        page.hooks = null
        page.channel = null
        (page.view as? SelectionWebView)?.hooks = null
        // Kept only when its note closed cleanly, it lives, no other note's page is about, and the
        // theme preview or the graph is not waiting for none to be: never two (A418).
        if (!closed || page.dead || waiting != null || pages.size > 1 || EditorWebView.ownPageWanted) {
            destroy(page)
            return
        }
        page.view.clearMatches()
        page.view.clearFocus()
        (page.view.parent as? ViewGroup)?.removeView(page.view)
        page.view.onPause()
        // Waiting, it holds no screen's activity.
        page.context.baseContext = page.context.applicationContext
        waiting = page
    }

    /** Destroys the waiting page, if there is one. */
    fun drop() {
        val page = waiting ?: return
        waiting = null
        destroy(page)
    }

    private fun destroy(page: Page) {
        pages.remove(page.view)
        page.hooks = null
        page.channel = null
        EditorWebView.destroy(page.view)
    }

    private companion object {
        val READY: String = BridgeProtocol.encode(FromEditor.Ready)
        const val READY_TYPE = "\"ready\""
    }
}
