package app.penmoss.editor

import android.content.Context
import android.view.View
import android.webkit.WebResourceResponse

/**
 * What a note screen shows its note in (T40 P7 review S1, S7): the editor's WebView, or under
 * test a stand-in handed the same channel and hooks, so the screen's wiring (what reaches the
 * page, what the page's messages reach) can be driven where no WebView runs.
 */
fun interface NotePages {
    fun create(context: Context, noteId: String, channel: EditorWebView.Channel, hooks: Hooks): View

    /**
     * The note screen is done with [view], whose note the page closed ([closed] false when it did
     * not say so in time): the editor's page is kept for the next note (PEN-294), or destroyed.
     */
    fun release(view: View, closed: Boolean) {
        (view as? android.webkit.WebView)?.let(EditorWebView::destroy)
    }

    /** What the page's side of the bridge calls into, as [EditorWebView.create] takes them. */
    class Hooks(
        val onMessage: (String) -> Unit,
        val onRendererGone: () -> Unit,
        val onBytes: (ByteArray) -> Unit,
        val picture: (String, String) -> WebResourceResponse?,
        val onPickImages: () -> Unit,
        /** The File item's picker (T40 P8, ED12). */
        val onPickFiles: () -> Unit = onPickImages,
        /** A picture from a web address (T40 P8, ED13). */
        val remote: (EditorWebView.RemoteRequest) -> WebResourceResponse? = { null },
    )

    companion object {
        /** The editor's own page (A293), one kept warm between notes (PEN-294). */
        val Editor: NotePages get() = Warm

        /** The editor's page kept between notes: made by [WarmEditorPages], which holds it. */
        val Warm: WarmEditorPages = WarmEditorPages()
    }
}
