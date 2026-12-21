package app.penmoss.capture

import android.app.Presentation
import android.app.Service
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import app.penmoss.editor.RemotePictures
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.Executors

/**
 * Draws a web clip's page (PEN-213), in a process of its own (`:clip`, so the whole document can
 * be drawn, which a process must ask for before its first web view, and so nothing of the page
 * shares the app's web views, cookies or storage).
 *
 * The web view sits in a [Presentation] on a private virtual display, 1280 by 900 pixels at 160
 * dpi, so a CSS pixel is a pixel and nothing shows on the phone's screen. Every request the page
 * makes is answered by [PageFetcher] (public addresses only, checked at each redirect); one it may
 * not make gets nothing. A page may not open windows, navigate away, or use storage beyond the
 * render, which is cleared after each one. Its HTML once its scripts ran, and a JPEG of the whole
 * page, cut at [WebClip.SCREENSHOT_HEIGHT], are written to files the app's process reads.
 */
class ClipRenderService : Service() {
    private val fetcher by lazy { PageFetcher() }

    /** Proof specs only, in a debug build: a fixture site on this phone's loopback. */
    private val loopbackFetcher by lazy {
        PageFetcher(allowed = { it.isLoopbackAddress || RemotePictures.isPublic(it) })
    }
    private val requests = Executors.newFixedThreadPool(4)

    private val messenger = Messenger(
        Handler(Looper.getMainLooper()) { message ->
            val reply = message.replyTo
            val asked = message.data
            render(
                url = asked.getString(URL).orEmpty(),
                html = asked.getBoolean(HTML),
                screenshot = asked.getBoolean(SCREENSHOT),
                out = File(asked.getString(OUT).orEmpty()),
                fetcher = if (app.penmoss.BuildConfig.DEBUG && asked.getBoolean(LOOPBACK)) loopbackFetcher else fetcher,
            ) { answer -> runCatching { reply?.send(Message.obtain().apply { data = answer }) } }
            true
        },
    )

    override fun onBind(intent: Intent?): IBinder = messenger.binder

    override fun onDestroy() {
        requests.shutdownNow()
        super.onDestroy()
    }

    private fun render(url: String, html: Boolean, screenshot: Boolean, out: File, fetcher: PageFetcher, done: (Bundle) -> Unit) {
        var finished = false
        // This render's timers alone: cleared when it ends.
        val main = Handler(Looper.getMainLooper())
        val reader = ImageReader.newInstance(WIDTH, HEIGHT, PixelFormat.RGBA_8888, 2)
        // The display's frames are taken and dropped, so drawing never waits for a reader.
        reader.setOnImageAvailableListener({ it.acquireLatestImage()?.close() }, main)
        val display: VirtualDisplay = getSystemService(DisplayManager::class.java)
            .createVirtualDisplay("penmoss-clip", WIDTH, HEIGHT, DPI, reader.surface, 0)
        val presentation = Presentation(this, display.display)
        val view = WebView(presentation.context)
        fun finish(answer: Bundle) {
            if (finished) return
            finished = true
            main.removeCallbacksAndMessages(null)
            runCatching { view.stopLoading() }
            runCatching { presentation.dismiss() }
            runCatching { view.destroy() }
            display.release()
            reader.close()
            // Nothing of the page stays for the next one.
            CookieManager.getInstance().removeAllCookies(null)
            WebStorage.getInstance().deleteAllData()
            done(answer)
        }
        fun failed(reason: String, status: Int? = null) = finish(
            Bundle().apply {
                putString(REASON, reason)
                if (status != null) putInt(STATUS, status)
            },
        )
        main.postDelayed({ failed("timeout") }, WebClip.SCREENSHOT_MS)

        val checked = fetcher.checked(url).first ?: return failed("address")
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
            loadsImagesAutomatically = true
            setGeolocationEnabled(false)
        }
        view.setBackgroundColor(Color.WHITE)
        CookieManager.getInstance().setAcceptCookie(false)
        ServiceWorkerController.getInstance().setServiceWorkerClient(
            object : ServiceWorkerClient() {
                override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse = NOTHING()
            },
        )
        var status = 200
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                if (request.method != "GET") return NOTHING()
                val got = fetcher.resource(request.url.toString(), request.requestHeaders) ?: return NOTHING()
                if (request.isForMainFrame) status = got.status
                val type = got.contentType.orEmpty()
                val mime = type.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
                val charset = Regex("charset=([\\w.:-]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)
                return WebResourceResponse(mime, charset, got.status.coerceIn(200, 599), "OK", emptyMap(), ByteArrayInputStream(got.bytes))
            }

            // The page stays where it is: no navigation, no other app.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            override fun onPageFinished(view: WebView, address: String) {
                if (finished) return
                if (status >= 400) return failed("status", status)
                // Lazy pictures load as they come into view: down the page and back, then a moment.
                val steps = ((view.contentHeight * view.scale).toInt().coerceAtMost(WebClip.SCREENSHOT_HEIGHT) / HEIGHT) + 1
                view.evaluateJavascript(SCROLL, null)
                main.postDelayed({ capture(view, address, html, screenshot, out, ::finish, ::failed) }, steps * STEP_MS + SETTLE_MS)
            }
        }
        presentation.setContentView(view, ViewGroup.LayoutParams(WIDTH, HEIGHT))
        presentation.show()
        view.loadUrl(checked.toString())
    }

    private fun capture(
        view: WebView,
        address: String,
        html: Boolean,
        screenshot: Boolean,
        out: File,
        finish: (Bundle) -> Unit,
        failed: (String, Int?) -> Unit,
    ) {
        val answer = Bundle().apply { putString(URL, address) }
        val shoot = {
            if (screenshot) {
                val shot = draw(view)
                if (shot == null) {
                    failed("screenshot", null)
                } else {
                    File(out.path + ".jpg").writeBytes(shot.first)
                    answer.putString(SHOT, out.path + ".jpg")
                    answer.putBoolean(CUT, shot.second)
                    finish(answer)
                }
            } else {
                finish(answer)
            }
        }
        if (!html) return shoot()
        view.evaluateJavascript("document.documentElement.outerHTML") { json ->
            val text = runCatching { org.json.JSONArray("[$json]").getString(0) }.getOrNull()
            if (text != null) {
                File(out.path + ".html").writeText(text.take(WebClip.PAGE_BYTES))
                answer.putString(PAGE, out.path + ".html")
            }
            shoot()
        }
    }

    /** The whole page as a JPEG, cut at [WebClip.SCREENSHOT_HEIGHT]; null when it can't be drawn. */
    private fun draw(view: WebView): Pair<ByteArray, Boolean>? = try {
        val tall = (view.contentHeight * view.scale).toInt().coerceAtLeast(1)
        val height = tall.coerceAtMost(WebClip.SCREENSHOT_HEIGHT)
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, WIDTH, height)
        val bitmap = Bitmap.createBitmap(WIDTH, height, Bitmap.Config.RGB_565)
        view.draw(Canvas(bitmap))
        val bytes = ByteArrayOutputStream().use { stream ->
            bitmap.compress(Bitmap.CompressFormat.JPEG, 80, stream)
            stream.toByteArray()
        }
        bitmap.recycle()
        bytes to (tall > WebClip.SCREENSHOT_HEIGHT)
    } catch (error: OutOfMemoryError) {
        null
    } catch (error: RuntimeException) {
        null
    }

    companion object {
        /** The process this runs in (the manifest's `android:process`). */
        const val PROCESS = ":clip"

        const val URL = "url"
        const val HTML = "html"
        const val SCREENSHOT = "screenshot"
        const val OUT = "out"
        const val LOOPBACK = "loopback"
        const val REASON = "reason"
        const val STATUS = "status"
        const val PAGE = "page"
        const val SHOT = "shot"
        const val CUT = "cut"

        private const val WIDTH = WebClip.SCREENSHOT_WIDTH
        private const val HEIGHT = 900

        /** A CSS pixel is a pixel. */
        private const val DPI = 160
        private const val SETTLE_MS = 400L
        private const val STEP_MS = 80L
        private val SCROLL = """
            (async () => {
              const step = innerHeight;
              const end = Math.min(document.documentElement.scrollHeight, ${WebClip.SCREENSHOT_HEIGHT});
              for (let y = 0; y < end; y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
              scrollTo(0, 0);
            })()
        """.trimIndent()

        /** What a request the page may not make gets. */
        @Suppress("FunctionName")
        private fun NOTHING() = WebResourceResponse("text/plain", "utf-8", 403, "Refused", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
}
