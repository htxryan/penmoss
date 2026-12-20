package app.penmoss.editor

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.browser.customtabs.CustomTabsIntent
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.penmoss.BuildConfig
import app.penmoss.data.Attachments
import app.penmoss.engine.bridge.FromPlugin
import app.penmoss.engine.bridge.PluginProtocol
import app.penmoss.engine.bridge.ToPlugin
import app.penmoss.engine.notes.DeepLinks
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The WebView that hosts the shared editor (T32, A282, A293): the page comes
 * from the APK through WebViewAssetLoader at a fixed https origin, talks to the
 * app only through the `penmossNative` WebMessageListener (restricted to that
 * origin; no addJavascriptInterface), and reaches nothing else: every request
 * for anything but the editor's own assets and the note's pictures (A304) is
 * refused here, the page's CSP refuses them too, and links open in a Custom
 * Tab. It has no token: the app fetches a picture the phone lacks itself.
 */
object EditorWebView {
    const val ASSET_HOST = "appassets.androidplatform.net"
    const val ORIGIN = "https://$ASSET_HOST"
    const val ASSET_PATH = "/assets/editor/"
    const val PAGE_URL = "$ORIGIN${ASSET_PATH}index.html"

    /** The graph page (T40 P7, A478), beside the editor's: the same origin, CSP and blocking. */
    const val GRAPH_PAGE = "graph.html"

    /**
     * Whether a key with [focus] is the page's to dispatch (A493): the note's editor page only
     * (T40 P9 review S1, A555). The graph's and the theme preview's run no key handling, so with
     * either focused the app's shortcuts still run natively.
     */
    fun handsKeysToPage(focus: android.view.View?): Boolean = (focus as? SelectionWebView)?.dispatchesKeys == true

    /**
     * Where the page asks for a note's pictures (A304): `/attachments/<sha256>.<ext>`. A drawing's
     * SVG too (PEN-28), which the note shows as a picture.
     */
    private val PICTURE_PATH = Regex("^/attachments/([0-9a-f]{64})\\.(png|jpg|gif|webp|avif|svg)$")

    /**
     * An SVG answered on the page's own origin is a picture only: shown in an `<img>`, which runs
     * none of its script and loads nothing it links. Were it ever opened as a page, this policy
     * gives it no script, no requests and a unique origin (PEN-28).
     */
    const val SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox"


    /** Where the page asks for a picture from a web address (T40 P8, ED13): `/remote?u=<address>`. */
    const val REMOTE_PATH = "/remote"

    /** A picture from a web address, as the page asks for it. */
    data class RemoteRequest(val address: String, val tapped: Boolean)

    /** The web address the page asks for on its own origin, or null: `?u=`, and `now=1` once tapped. */
    fun remoteOf(url: Uri): RemoteRequest? {
        if (url.scheme != "https" || url.host != ASSET_HOST || url.port != -1 || url.path != REMOTE_PATH) return null
        val names = url.queryParameterNames
        if (!names.contains("u") || !names.all { it == "u" || it == "now" }) return null
        val address = url.getQueryParameters("u").singleOrNull() ?: return null
        val now = url.getQueryParameters("now")
        if (now.size > 1 || (now.isNotEmpty() && now[0] != "1")) return null
        return RemoteRequest(address, tapped = now.isNotEmpty())
    }

    private val alive = MutableStateFlow(0)

    /**
     * How many editor WebViews exist now (T40 P1b, A418). Never two at once: each holds a
     * renderer and the editor, too much memory for a phone, so the theme editor's preview waits
     * until the note's WebView has gone.
     */
    val live: StateFlow<Int> = alive.asStateFlow()

    /** One was made outside [create] (tests); [destroyed] balances it. */
    fun created() = alive.update { it + 1 }

    fun destroyed() = alive.update { (it - 1).coerceAtLeast(0) }

    private val previewing = MutableStateFlow(false)

    /**
     * Whether the theme editor's preview is alive (A418). A note's WebView is not made while it
     * is, as the preview is not made while a note's is: never two, either way round.
     */
    val previewOpen: StateFlow<Boolean> = previewing.asStateFlow()

    fun previewOpened() {
        previewing.value = true
    }

    fun previewClosed() {
        previewing.value = false
    }

    private val wanting = MutableStateFlow(0)

    /**
     * The theme preview or the graph is on screen and makes its own WebView once no editor's is
     * left (A418): the note's editor page kept warm between notes (PEN-294) goes now, and none
     * is kept until [ownPageDone].
     */
    fun wantOwnPage() {
        wanting.update { it + 1 }
        NotePages.Warm.drop()
    }

    fun ownPageDone() = wanting.update { (it - 1).coerceAtLeast(0) }

    /** Whether the theme preview or the graph waits to make its own WebView. */
    val ownPageWanted: Boolean get() = wanting.value > 0

    /** Destroys an editor WebView made by [create], so the next may be made. */
    fun destroy(view: WebView) {
        view.destroy()
        destroyed()
    }

    /** One of the APK's pages by file name, with `?debug` on a debug build. */
    fun urlOf(page: String): String = "$ORIGIN$ASSET_PATH$page" + if (BuildConfig.DEBUG) "?debug" else ""

    /** Where the APK keeps the plugins shipped with the app (PEN-296 P11), beside the pages. */
    const val SHIPPED_PLUGINS_PATH = "${ASSET_PATH}plugins/"

    /**
     * An editor asset as answered: a shipped plugin's file is readable from any origin (P11),
     * since its frames, whose origin is opaque, load it by URL; nothing else of the APK's is.
     */
    fun servedAsset(url: Uri, response: WebResourceResponse?): WebResourceResponse? {
        if (response == null || !url.path.orEmpty().startsWith(SHIPPED_PLUGINS_PATH)) return response
        response.responseHeaders = (response.responseHeaders.orEmpty() + ("Access-Control-Allow-Origin" to "*"))
        return response
    }

    /** One of the editor page's own files, served from the APK. */
    fun isEditorAsset(url: Uri): Boolean =
        url.scheme == "https" && url.host == ASSET_HOST && url.port == -1 &&
            url.path.orEmpty().startsWith(ASSET_PATH) && !url.path.orEmpty().contains("..")

    /** One of the note's pictures, as the page asks for it: its hash and extension, or null. */
    fun pictureOf(url: Uri): Pair<String, String>? {
        if (url.scheme != "https" || url.host != ASSET_HOST || url.port != -1 || url.query != null) return null
        val match = PICTURE_PATH.matchEntire(url.path.orEmpty()) ?: return null
        return match.groupValues[1] to match.groupValues[2]
    }

    /** A picture's file as the WebView's answer: its type, never sniffed, cached by the WebView. */
    fun pictureResponse(file: File, ext: String): WebResourceResponse {
        val headers = mutableMapOf("X-Content-Type-Options" to "nosniff", "Cache-Control" to "private, max-age=31536000, immutable")
        if (ext == Attachments.SVG_EXT) headers["Content-Security-Policy"] = SVG_POLICY
        return WebResourceResponse(
            if (ext == Attachments.SVG_EXT) Attachments.SVG_TYPE else "image/" + if (ext == "jpg") "jpeg" else ext,
            null,
            200,
            "OK",
            headers,
            FileInputStream(file),
        )
    }

    /**
     * A picture from a web address as the WebView's answer (ED13): its sniffed type, and never
     * kept by the WebView, so turning the setting off takes effect at once.
     */
    fun remoteResponse(file: File, ext: String): WebResourceResponse = WebResourceResponse(
        "image/" + if (ext == "jpg") "jpeg" else ext,
        null,
        200,
        "OK",
        mapOf("X-Content-Type-Options" to "nosniff", "Cache-Control" to "no-store"),
        FileInputStream(file),
    )

    /** Posts messages to the page once it has said something (the listener's reply proxy). */
    class Channel {
        private var proxy: JavaScriptReplyProxy? = null
        private val queued = mutableListOf<String>()

        /** The page's proxy; a reloaded page brings a new one, which replaces the old. */
        fun attach(reply: JavaScriptReplyProxy) {
            if (proxy === reply) return
            proxy = reply
            queued.forEach(reply::postMessage)
            queued.clear()
        }

        fun send(message: String) {
            proxy?.postMessage(message) ?: queued.add(message)
        }
    }

    /**
     * What the editor's WebView may load (A293): its own assets, nothing else. A
     * navigation away opens http(s) links in a Custom Tab and drops anything else.
     */
    class Client(
        private val serve: (Uri) -> WebResourceResponse?,
        private val openExternally: (Uri) -> Unit,
        private val onRendererGone: () -> Unit,
        /** A note's picture by hash and extension (A304); null when the phone cannot get it. */
        private val picture: (String, String) -> WebResourceResponse? = { _, _ -> null },
        /** A picture from a web address (ED13); null when it may not or cannot be had. */
        private val remote: (RemoteRequest) -> WebResourceResponse? = { null },
        /** A block editor's frames the page registered (PEN-296 P12); none for the theme preview or the graph. */
        private val frames: PluginPage.PluginFrames? = null,
    ) : WebViewClientCompat() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            // A host a block's frame was granted: the WebView fetches it; the frame's CSP names it too.
            if (frames?.granted(request.url) == true) null else intercept(request.url)

        /**
         * The response for one request: an asset, a picture, or a refusal that never reaches
         * the network. Never throws: an exception here would take the whole app down (A312).
         */
        fun intercept(url: Uri): WebResourceResponse {
            if (isEditorAsset(url)) {
                return try {
                    servedAsset(url, serve(url))
                } catch (error: Exception) {
                    null
                } ?: refused()
            }
            // A block editor's runner page, as the page registered it (P12).
            frames?.runner(url)?.let { return it }
            remoteOf(url)?.let { asked ->
                return try {
                    remote(asked)
                } catch (error: Exception) {
                    null
                } ?: missing()
            }
            val (sha, ext) = pictureOf(url) ?: return refused()
            return try {
                picture(sha, ext)
            } catch (error: Exception) {
                null
            } ?: missing()
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            !allowNavigation(request.url, request.isForMainFrame)

        /**
         * True only for the page's own documents, and in a frame a block editor's runner (P12);
         * anything else goes outside or nowhere.
         */
        fun allowNavigation(url: Uri, mainFrame: Boolean = true): Boolean {
            if (!mainFrame) {
                return frames != null &&
                    (url.scheme == "blob" || url.toString() == "about:blank" ||
                        (url.scheme == "https" && url.host == PluginProtocol.RUNNER_HOST && url.port == -1))
            }
            if (isEditorAsset(url)) return true
            val web = url.host != ASSET_HOST && (url.scheme == "https" || url.scheme == "http")
            // Penmoss deep links and verified relay note links open in-app (PEN-351, PEN-353).
            if (url.scheme == "penmoss" || web || url.scheme == "mailto" || url.scheme == "tel") {
                openExternally(url)
            }
            return false
        }

        /** The renderer crashed or was killed: the app carries on; the note screen says so. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            onRendererGone()
            return true
        }

        private fun refused() =
            WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        private fun missing() =
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    /** Whether a file chooser asks for pictures only (the Image item's), not any file (File's, ED12). */
    fun picturesOnly(acceptTypes: Array<String>?): Boolean {
        val types = acceptTypes.orEmpty().flatMap { it.split(',') }.map(String::trim).filter(String::isNotEmpty)
        return types.isNotEmpty() && types.all { it.startsWith("image/") }
    }

    /**
     * The page's own file picker opens Android's instead (A304; T40 P8, ED12): the slash menu's
     * Image the photo picker, and File the document picker. The app reads what was picked and
     * inserts it, so the page never gets a file.
     */
    class Chrome(
        /** The File item's picker; without it, the photo picker. */
        private val onPickFiles: (() -> Unit)? = null,
        private val onPickImages: () -> Unit,
    ) : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            callback.onReceiveValue(null)
            if (picturesOnly(params.acceptTypes)) onPickImages() else (onPickFiles ?: onPickImages)()
            return true
        }
    }

    fun create(
        context: Context,
        channel: Channel,
        onMessage: (String) -> Unit,
        onRendererGone: () -> Unit,
        /** A picture's bytes, sent right after its `attachment` message (A304). */
        onBytes: (ByteArray) -> Unit = {},
        picture: (String, String) -> WebResourceResponse? = { _, _ -> null },
        onPickImages: () -> Unit = {},
        /** False for the theme preview: a link there goes nowhere, not to the browser. */
        openLinks: Boolean = true,
        /** The File item's picker (ED12): the document picker. */
        onPickFiles: () -> Unit = onPickImages,
        /** A picture from a web address (ED13). */
        remote: (RemoteRequest) -> WebResourceResponse? = { null },
        /** The page to load: the editor's, or [GRAPH_PAGE] (T40 P7). */
        page: String = "index.html",
        /** The note's page, which dispatches its own keys ([handsKeysToPage], A555). */
        dispatchesKeys: Boolean = false,
        /** Where the page's reply proxy goes as it speaks: [channel], or the note it serves now (PEN-294). */
        onReply: (JavaScriptReplyProxy) -> Unit = channel::attach,
        /** The note's page may show a plugin block's editor (PEN-296 P12): its frames, registered here. */
        blockFrames: Boolean = false,
    ): WebView {
        val frames = if (blockFrames) PluginPage.PluginFrames() else null
        val loader = assetLoader(context, ASSET_HOST)
        // Its selection menu gains the copies and Penmoss's Paste as plain text (T40 P8).
        val view = SelectionWebView(context)
        view.dispatchesKeys = dispatchesKeys
        // Fills its slot (T39): a WebView left at Compose's default WRAP_CONTENT reports a
        // viewport of zero height to the page, so CSS `vh` is 0 and the slash and `[[` menus
        // (max-height in vh) open as an empty sliver.
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        view.lockDown()
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        view.webViewClient = Client(
            serve = loader::shouldInterceptRequest,
            openExternally = { if (openLinks) openExternally(view.context, it) },
            onRendererGone = onRendererGone,
            picture = picture,
            remote = remote,
            frames = frames,
        )
        view.webChromeClient = Chrome(onPickFiles, onPickImages)
        refuseWebRtc(view)
        check(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            "This Android System WebView is too old for Penmoss; update it from Google Play."
        }
        val bytes = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)
        WebViewCompat.addWebMessageListener(view, "penmossNative", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            if (!isMainFrame) return@addWebMessageListener
            if (bytes && message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
                onReply(reply)
                onBytes(message.arrayBuffer)
                return@addWebMessageListener
            }
            val data = message.data ?: return@addWebMessageListener
            // A block editor's frame (P12): registered here and answered at once, never the note's.
            if (frames != null && data.contains("\"frame\"")) {
                (PluginProtocol.decodeFromPlugin(data) as? FromPlugin.Frame)?.let { frame ->
                    frames.register(frame)
                    reply.postMessage(PluginProtocol.encode(ToPlugin.FrameReady(frame.id)))
                    return@addWebMessageListener
                }
            }
            onReply(reply)
            onMessage(data)
        }
        view.loadUrl(urlOf(page))
        created()
        return view
    }

    /** A web link from a note: the browser, never the editor's WebView. */
    /**
     * WebRTC's globals, taken out of every frame of [view] before its page's code runs (PEN-296 T5):
     * a plugin's frame could otherwise reach a host its network grant doesn't name, since no
     * CSP governs WebRTC. The runner takes them out too (seal.ts); this holds for any frame.
     */
    const val NO_WEBRTC =
        "(function(){for(const n of Object.getOwnPropertyNames(window))" +
            "if(/^(webkit)?RTC[A-Z]/.test(n))try{delete window[n]}catch(e){}})();"

    fun refuseWebRtc(view: WebView) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(view, NO_WEBRTC, setOf("*"))
        }
    }

    fun openExternally(context: Context, url: Uri, forceBrowser: Boolean = false) {
        if (!forceBrowser && DeepLinks.parse(url.toString()) != null) {
            runCatching {
                context.startActivity(
                    Intent(Intent.ACTION_VIEW, url)
                        .setPackage(context.packageName)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
            return
        }
        when (url.scheme) {
            "https", "http" -> runCatching { CustomTabsIntent.Builder().build().launchUrl(context, url) }
            // No app for it (a phone with no mail app): nothing happens, as on a desktop.
            "mailto", "tel" -> runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }
    }
}
