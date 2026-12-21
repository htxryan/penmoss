package app.penmoss.capture

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import app.penmoss.engine.attempt
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.util.UUID

/**
 * Asks [ClipRenderService], in its own process, to draw a clip's page (PEN-213): one page at a
 * time, bound only while it draws. Its answer comes back as files in the cache, read and deleted
 * here.
 */
class ClipRenderClient(
    private val context: Context,
    /** Proof specs only: the page may come from this phone's loopback (debug builds). */
    private val loopback: () -> Boolean = { false },
) : PageRenderer {
    private val one = Mutex()

    override suspend fun render(url: String, html: Boolean, screenshot: Boolean): PageRenderer.Rendered = one.withLock {
        val dir = File(context.cacheDir, "clip-render").apply { mkdirs() }
        val out = File(dir, UUID.randomUUID().toString())
        val answer = CompletableDeferred<Bundle>()
        val replies = Messenger(
            Handler(Looper.getMainLooper()) { message ->
                answer.complete(message.data)
                true
            },
        )
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
                val ask = Message.obtain().apply {
                    data = Bundle().apply {
                        putString(ClipRenderService.URL, url)
                        putBoolean(ClipRenderService.HTML, html)
                        putBoolean(ClipRenderService.SCREENSHOT, screenshot)
                        putString(ClipRenderService.OUT, out.path)
                        putBoolean(ClipRenderService.LOOPBACK, loopback())
                    }
                    replyTo = replies
                }
                attempt { Messenger(service).send(ask) }.onFailure { answer.complete(Bundle()) }
            }

            override fun onServiceDisconnected(name: ComponentName?) {
                // Its process ended (out of memory on a huge page): this render failed.
                answer.complete(Bundle().apply { putString(ClipRenderService.REASON, "screenshot") })
            }
        }
        val intent = Intent(context, ClipRenderService::class.java)
        if (!context.bindService(intent, connection, Context.BIND_AUTO_CREATE)) throw ClipFailed("screenshot")
        try {
            val got = withTimeoutOrNull(WebClip.SCREENSHOT_MS + GRACE_MS) { answer.await() } ?: throw ClipFailed("timeout")
            got.getString(ClipRenderService.REASON)?.let { reason ->
                throw ClipFailed(reason, got.getInt(ClipRenderService.STATUS, 0).takeIf { it > 0 })
            }
            withContext(Dispatchers.IO) {
                val page = got.getString(ClipRenderService.PAGE)?.let(::File)?.takeIf { it.isFile }?.readText()
                val shot = got.getString(ClipRenderService.SHOT)?.let(::File)?.takeIf { it.isFile }?.readBytes()
                PageRenderer.Rendered(
                    url = got.getString(ClipRenderService.URL) ?: url,
                    html = page,
                    shot = shot?.let { PageRenderer.Shot(it, got.getBoolean(ClipRenderService.CUT)) },
                )
            }
        } finally {
            attempt { context.unbindService(connection) }
            withContext(Dispatchers.IO) { dir.listFiles()?.filter { it.name.startsWith(out.name) }?.forEach { it.delete() } }
        }
    }

    private companion object {
        /** The service's own deadline is the clip's; this one only catches a process that never answers. */
        const val GRACE_MS = 5_000L
    }
}
