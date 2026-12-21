package app.penmoss.capture

import app.penmoss.editor.HostKind
import app.penmoss.editor.RemotePictures
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.net.InetAddress
import java.net.Proxy
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * Web clips (PEN-213): core's limits, reasons and link rule (`contract/clip-v1.json`, which
 * `ClipContractTest` checks these against), so the phone says what the Mac says.
 */
object WebClip {
    const val PAGE_BYTES = 5 * 1024 * 1024
    const val PAGE_MS = 20_000L
    const val PICTURE_MS = 15_000L
    const val SCREENSHOT_MS = 30_000L
    const val REDIRECTS = 5
    const val PICTURES = 30
    const val SCREENSHOT_WIDTH = 1280
    const val SCREENSHOT_HEIGHT = 16_384
    const val ADDRESS = 4096

    /** Pictures larger than this are left out (the Mac's limit too). */
    const val PICTURE_BYTES = 20 * 1024 * 1024

    /** Why a page couldn't be saved, by core's reason codes. */
    val REASONS: Map<String, String> = linkedMapOf(
        "scheme" to "only http and https links can be saved",
        "address" to "the link points at a private network address",
        "network" to "the site couldn’t be reached",
        "offline" to "you’re offline",
        "timeout" to "the site took too long to answer",
        "status" to "the site answered {status}",
        "redirects" to "the site redirected too many times",
        "type" to "the link isn’t a web page",
        "size" to "the page is larger than 5 MB",
        "screenshot" to "the screenshot couldn’t be taken",
        "busy" to "too many pages were saved this hour",
    )

    /** "Couldn’t save the page: the site answered 404.", as core's `clipProblem` says it. */
    fun problem(reason: String, status: Int? = null): String {
        val text = (REASONS[reason] ?: REASONS.getValue("network")).replace("{status}", status?.toString() ?: "an error")
        return "Couldn’t save the page: $text."
    }

    private val LINK = Regex("https?://[^\\s<>\"]+", RegexOption.IGNORE_CASE)

    /**
     * The first web link in a capture, as core's `linkIn`: trailing punctuation off, a `)` kept when
     * it closes a `(` in the address; null when there is none.
     */
    fun linkIn(text: String): String? {
        var found = LINK.find(text)?.value ?: return null
        while (true) {
            val last = found.lastOrNull() ?: break
            val opens = found.count { it == '(' }
            val closes = found.count { it == ')' }
            if (last in ".,;:!?'’”" || (last == ')' && closes > opens)) found = found.dropLast(1) else break
        }
        return found.takeIf { it.toHttpUrlOrNull() != null }
    }

    /** Whether a page's type is one Penmoss reads (none given counts as one). */
    fun isPageType(contentType: String?): Boolean {
        val type = contentType.orEmpty().substringBefore(';').trim().lowercase()
        return type.isEmpty() || type == "text/html" || type == "application/xhtml+xml"
    }
}

/** A page couldn't be saved: [reason] is one of [WebClip.REASONS]' codes. */
class ClipFailed(val reason: String, val status: Int? = null) : Exception(WebClip.problem(reason, status)) {
    /** Worth trying again later: the site or the network may be back. */
    val passing: Boolean
        get() = reason == "network" || reason == "timeout" || reason == "offline" || (reason == "status" && (status ?: 0) >= 500)
}

/**
 * Fetches a clip's page and pictures (PEN-213) as `RemotePictures` fetches a note's: public
 * addresses only, checked after DNS and at every redirect, no proxy, no cookies, no cache, and
 * the clip's limits. A link to a private address, this phone or the home network is refused.
 */
class PageFetcher(
    dns: Dns = Dns.SYSTEM,
    /** Which addresses may be fetched from: public ones (tests let loopback through). */
    private val allowed: (InetAddress) -> Boolean = RemotePictures::isPublic,
    client: OkHttpClient? = null,
) {
    /** A page fetched: where it ended up, its type and its bytes. */
    class Page(val url: String, val contentType: String?, val bytes: ByteArray)

    private val vetted = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val public = dns.lookup(hostname).filter(allowed)
            if (public.isEmpty()) throw PrivateAddress(hostname)
            return public
        }
    }

    private class PrivateAddress(host: String) : UnknownHostException("$host has no public address")

    private val http: OkHttpClient = (client?.newBuilder() ?: OkHttpClient.Builder())
        .dns(vetted)
        .proxy(Proxy.NO_PROXY)
        .cookieJar(CookieJar.NO_COOKIES)
        .cache(null)
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    /** The address as a URL a clip may fetch, or the reason it may not. */
    fun checked(address: String): Pair<HttpUrl?, String?> {
        if (address.length > WebClip.ADDRESS) return null to "scheme"
        val url = address.toHttpUrlOrNull() ?: return null to "scheme"
        if (url.username.isNotEmpty() || url.password.isNotEmpty()) return null to "scheme"
        if (url.host == "localhost" || url.host.endsWith(".localhost")) {
            return if (allowed(InetAddress.getLoopbackAddress())) url to null else null to "address"
        }
        return when (val host = RemotePictures.hostKind(url.host)) {
            HostKind.Name -> url to null
            HostKind.Refused -> null to "address"
            is HostKind.Address -> if (allowed(host.address)) url to null else null to "address"
        }
    }

    /** The page at [address], or [ClipFailed] saying why not. */
    suspend fun page(address: String): Page {
        val got = get(address, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", WebClip.PAGE_BYTES, WebClip.PAGE_MS)
        if (!WebClip.isPageType(got.contentType)) throw ClipFailed("type")
        return Page(got.url, got.contentType, got.bytes ?: throw ClipFailed("size"))
    }

    /** One of the page's pictures, or null when it can't be had (it becomes its alt text). */
    suspend fun picture(address: String): ByteArray? = try {
        get(address, "image/*", WebClip.PICTURE_BYTES, WebClip.PICTURE_MS).bytes
    } catch (error: ClipFailed) {
        null
    }

    /** One of a drawn page's requests, answered here so it reaches only public addresses (PEN-213). */
    class Resource(val url: String, val status: Int, val contentType: String?, val bytes: ByteArray)

    /**
     * A GET for the hidden web view that draws a clip's page: redirects followed here, each
     * checked; null when it may not or can't be had (the web view then gets nothing).
     */
    fun resource(address: String, headers: Map<String, String>): Resource? = try {
        runBlocking { fetch(address, headers["Accept"] ?: "*/*", WebClip.PICTURE_BYTES, WebClip.PAGE_MS, headers) }
            .let { Resource(it.url, it.status, it.contentType, it.bytes ?: return null) }
    } catch (error: ClipFailed) {
        null
    }

    private class Got(val url: String, val contentType: String?, val bytes: ByteArray?, val status: Int = 200)

    private suspend fun get(address: String, accept: String, limit: Int, ms: Long): Got {
        val got = fetch(address, accept, limit, ms, emptyMap())
        if (got.status !in 200..299) throw ClipFailed("status", got.status)
        return got
    }

    /** Redirects to private addresses refused at each hop; any final status answered. */
    private suspend fun fetch(address: String, accept: String, limit: Int, ms: Long, headers: Map<String, String>): Got = withContext(Dispatchers.IO) {
        var url = checked(address).let { (url, reason) -> url ?: throw ClipFailed(reason ?: "scheme") }
        repeat(WebClip.REDIRECTS + 1) {
            val request = Request.Builder().url(url).apply {
                for ((name, value) in headers) if (name.lowercase() in PASSED) header(name, value)
            }.header("Accept", accept).get().build()
            val call = http.newCall(request)
            call.timeout().timeout(ms, TimeUnit.MILLISECONDS)
            try {
                call.execute().use { response ->
                    if (response.isRedirect) {
                        val location = response.header("Location") ?: throw ClipFailed("status", response.code)
                        val next = url.resolve(location)?.toString() ?: throw ClipFailed("scheme")
                        url = checked(next).let { (checked, reason) -> checked ?: throw ClipFailed(reason ?: "scheme") }
                        return@repeat
                    }
                    val type = response.header("Content-Type")
                    if (response.code !in 200..299) return@withContext Got(url.toString(), type, ByteArray(0), response.code)
                    if (response.body.contentLength() > limit) return@withContext Got(url.toString(), type, null)
                    val bytes = readAtMost(response.body.byteStream(), limit)
                    return@withContext Got(url.toString(), type, bytes)
                }
            } catch (error: ClipFailed) {
                throw error
            } catch (error: PrivateAddress) {
                throw ClipFailed("address")
            } catch (error: InterruptedIOException) {
                throw ClipFailed("timeout")
            } catch (error: IOException) {
                throw ClipFailed("network")
            }
        }
        throw ClipFailed("redirects")
    }

    private companion object {
        /** The web view's headers sent on: nothing that names the person (no cookies, no referrer). */
        val PASSED = setOf("accept-language", "user-agent", "range")
    }

    /** At most [limit] bytes; null when there are more. */
    private fun readAtMost(input: InputStream, limit: Int): ByteArray? {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            if (out.size() + read > limit) return null
            out.write(buffer, 0, read)
        }
        return out.toByteArray()
    }
}
