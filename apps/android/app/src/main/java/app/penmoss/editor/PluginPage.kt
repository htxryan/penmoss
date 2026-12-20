package app.penmoss.editor

import android.content.Context
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.penmoss.BuildConfig
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.ConcurrentHashMap

/**
 * A plugin's item on the phone (PEN-296 T4, P6): `plugin.html`, a page of the APK in a WebView of
 * its own, never the note's editor page, which stays sealed (A293) and warm (A1807). The page talks
 * to the app on the editor's `penmossNative` listener, for its origin and main frame only, and
 * holds the item; the plugin's code runs in runner frames inside it, sandboxed to scripts.
 *
 * The runner is served here, at [PluginProtocol.RUNNER_ORIGIN], which no network ever answers: the
 * page makes each frame's runner page and CSP with the shared `@penmoss/plugin-runner` code and
 * hands them over ([PluginFrames]); a URL the page never registered is refused. A frame's opaque
 * origin never matches the listener's rule, so no frame gets the app's bridge. The only other
 * requests that leave are to the hosts a frame was granted (its CSP's own), and the item's
 * attachments on the page's origin; everything else is refused here.
 */
/**
 * What a plugin's item screen shows its plugin page in (PEN-296 T4): the real WebView, or under
 * test a stand-in handed the same channel and hooks, as [NotePages] is for notes.
 */
fun interface PluginPages {
    fun create(
        context: Context,
        channel: EditorWebView.Channel,
        frames: PluginPage.PluginFrames,
        onMessage: (String) -> Unit,
        onRendererGone: () -> Unit,
        attachment: (String, String) -> File?,
        /** A frame's file input (Pages' Add Files…, PEN-297 T6): the picker, answering [ValueCallback] once. */
        chooseFiles: (ValueCallback<Array<Uri>>) -> Unit,
    ): android.view.View

    companion object {
        val WebViews = PluginPages(PluginPage::create)
    }
}

object PluginPage {
    const val PAGE = "plugin.html"

    /** The page's pictures, fonts and files (`/attachments/<sha256>.<ext>`): any kind, as data. */
    private val ATTACHMENT_PATH = Regex("^/attachments/([0-9a-f]{64})\\.([a-z0-9]{1,10})$")

    /** What an attachment answered on the page's origin may do if opened as a page: nothing. */
    private const val ATTACHMENT_POLICY = "default-src 'none'; sandbox"

    /**
     * The frames the page registered, by id: each one's runner page and CSP, and the hosts it may
     * reach. Asked from the WebView's own threads, so concurrent.
     */
    class PluginFrames {
        private class Entry(val csp: String, val html: ByteArray, val network: List<String>)

        private val frames = ConcurrentHashMap<String, Entry>()

        fun register(frame: FromPlugin.Frame) {
            frames[frame.id] = Entry(frame.csp, frame.html.toByteArray(Charsets.UTF_8), frame.network)
        }

        fun clear() = frames.clear()

        /** The runner's answer for [url], or null when it isn't the runner's origin at all. */
        fun runner(url: Uri): WebResourceResponse? {
            if (url.scheme != "https" || url.host != PluginProtocol.RUNNER_HOST || url.port != -1) return null
            val id = url.getQueryParameter("n")
            val entry = id?.takeIf { url.path == "/frame" && url.queryParameterNames == setOf("n") }?.let(frames::get)
                ?: return html(403, "Forbidden", REFUSED.toByteArray(), "default-src 'none'; sandbox")
            return html(200, "OK", entry.html, entry.csp)
        }

        /** Whether [url] is on a host one of the registered frames was granted (its CSP lets it through too). */
        fun granted(url: Uri): Boolean {
            if (url.scheme != "https") return false
            val host = (url.host ?: return false) + if (url.port == -1) "" else ":${url.port}"
            return frames.values.any { entry -> entry.network.any { matches(it, host) } }
        }

        private fun matches(pattern: String, host: String): Boolean =
            if (pattern.startsWith("*.")) host.endsWith(pattern.substring(1)) && host.length > pattern.length - 1
            else host == pattern

        private fun html(status: Int, reason: String, body: ByteArray, csp: String) = WebResourceResponse(
            "text/html",
            "utf-8",
            status,
            reason,
            mapOf(
                "Content-Security-Policy" to csp,
                "X-Content-Type-Options" to "nosniff",
                "Referrer-Policy" to "no-referrer",
                "Cache-Control" to "no-store",
            ),
            ByteArrayInputStream(body),
        )

        private companion object {
            const val REFUSED = "<!doctype html><meta charset=\"utf-8\"><title>Not Allowed</title>"
        }
    }

    /** One of the item's attachments as the page asks for it: its hash and extension, or null. */
    fun attachmentOf(url: Uri): Pair<String, String>? {
        if (url.scheme != "https" || url.host != EditorWebView.ASSET_HOST || url.port != -1 || url.query != null) return null
        val match = ATTACHMENT_PATH.matchEntire(url.path.orEmpty()) ?: return null
        return match.groupValues[1] to match.groupValues[2]
    }

    /** An attachment's file as the page's answer: bytes it reads, never a page that runs. */
    fun attachmentResponse(file: File): WebResourceResponse = WebResourceResponse(
        "application/octet-stream",
        null,
        200,
        "OK",
        mapOf(
            "X-Content-Type-Options" to "nosniff",
            "Content-Security-Policy" to ATTACHMENT_POLICY,
            "Cache-Control" to "private, max-age=31536000, immutable",
        ),
        FileInputStream(file),
    )

    /** What the plugin page's WebView may load (P6): see [PluginPage]. */
    class Client(
        private val serve: (Uri) -> WebResourceResponse?,
        private val frames: PluginFrames,
        private val attachment: (String, String) -> File?,
        private val openExternally: (Uri) -> Unit,
        private val onRendererGone: () -> Unit,
    ) : WebViewClientCompat() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            intercept(request.url)

        /** The answer for one request; null lets it through to the network. Never throws (A312). */
        fun intercept(url: Uri): WebResourceResponse? {
            if (EditorWebView.isEditorAsset(url)) {
                return try {
                    EditorWebView.servedAsset(url, serve(url))
                } catch (error: Exception) {
                    null
                } ?: refused()
            }
            frames.runner(url)?.let { return it }
            attachmentOf(url)?.let { (sha, ext) ->
                return try {
                    attachment(sha, ext)?.let(::attachmentResponse)
                } catch (error: Exception) {
                    null
                } ?: missing()
            }
            // A host a frame was granted (T7): the WebView fetches it; the frame's CSP names it too.
            if (frames.granted(url)) return null
            return refused()
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            !allowNavigation(request.url, request.isForMainFrame)

        /**
         * The window stays on the plugin page; a frame may load only the runner, a blob of its own
         * or a blank page. A web link from the main frame opens in a Custom Tab.
         */
        fun allowNavigation(url: Uri, mainFrame: Boolean): Boolean {
            if (mainFrame) {
                if (EditorWebView.isEditorAsset(url)) return true
                if (url.scheme == "https" || url.scheme == "http") openExternally(url)
                return false
            }
            return url.scheme == "blob" || url.toString() == "about:blank" ||
                (url.scheme == "https" && url.host == PluginProtocol.RUNNER_HOST && url.port == -1)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            onRendererGone()
            return true
        }

        private fun refused() =
            WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        private fun missing() =
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    /**
     * Makes the plugin page's WebView. Every message from the page goes to [onMessage]: the page's
     * own `frame` registrations are taken here first, and answered once served.
     */
    fun create(
        context: Context,
        channel: EditorWebView.Channel,
        frames: PluginFrames,
        onMessage: (String) -> Unit,
        onRendererGone: () -> Unit,
        attachment: (String, String) -> File?,
        chooseFiles: (ValueCallback<Array<Uri>>) -> Unit,
    ): WebView {
        val loader = assetLoader(context, EditorWebView.ASSET_HOST)
        val view = WebView(context)
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        view.lockDown()
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        view.webViewClient = Client(
            serve = loader::shouldInterceptRequest,
            frames = frames,
            attachment = attachment,
            openExternally = { EditorWebView.openExternally(view.context, it) },
            onRendererGone = onRendererGone,
        )
        val fullscreen = FullscreenViews(context)
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(shown: View, callback: CustomViewCallback) =
                fullscreen.show(shown, callback)

            override fun onHideCustomView() = fullscreen.hide()

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                chooseFiles(callback)
                return true
            }
        }
        check(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            "This Android System WebView is too old for Penmoss; update it from Google Play."
        }
        EditorWebView.refuseWebRtc(view)
        WebViewCompat.addWebMessageListener(view, "penmossNative", setOf(EditorWebView.ORIGIN)) { _, message, _, isMainFrame, reply ->
            // Only the page itself: a frame inside it (an opaque origin) never reaches here.
            if (!isMainFrame || message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
            val data = message.data ?: return@addWebMessageListener
            channel.attach(reply)
            if (data.contains("\"frame\"")) {
                (PluginProtocol.decodeFromPlugin(data) as? FromPlugin.Frame)?.let { frame ->
                    frames.register(frame)
                    channel.send(PluginProtocol.encode(ToPlugin.FrameReady(frame.id)))
                    return@addWebMessageListener
                }
            }
            onMessage(data)
        }
        view.loadUrl(EditorWebView.urlOf(PAGE))
        return view
    }
}
