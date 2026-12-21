package app.penmoss.github

import app.penmoss.engine.api.string
import app.penmoss.engine.api.stringOrNull
import app.penmoss.engine.attempt
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.URI
import java.net.UnknownHostException
import kotlin.math.ceil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** A request payload for [GitHubTransport]. */
sealed interface GitHubBody {
    data class Text(val text: String, val contentType: String = "application/json; charset=utf-8") : GitHubBody
    data class StreamFile(val file: File, val contentType: String) : GitHubBody
}

/** A raw HTTP response returned by [GitHubTransport] (headers lowercased). */
class GitHubRawResponse(
    val status: Int,
    val headers: Map<String, String>,
    val bytes: ByteArray,
) {
    fun header(name: String): String? = headers[name.lowercase()]
    val text: String by lazy { bytes.decodeToString() }
}

/** Transport abstraction for [GitHubRestClient]; never follows redirects when carrying a token. */
fun interface GitHubTransport {
    suspend fun execute(
        method: String,
        url: String,
        headers: Map<String, String>,
        body: GitHubBody?,
        maxBytes: Long,
    ): GitHubRawResponse
}

/** Typed failure raised by [GitHubRestClient] before a response is parsed. */
sealed class GitHubRestException(message: String, cause: Throwable? = null) : IOException(message, cause) {
    class WrongHost(url: String) : GitHubRestException("Refused GitHub request to unexpected host: $url")
    class TooBig(limit: Long) : GitHubRestException("GitHub response exceeded $limit bytes")
    class BadRedirect(message: String) : GitHubRestException(message)
    class Timeout(cause: InterruptedIOException) : GitHubRestException("GitHub request timed out", cause)
    class Network(val offline: Boolean, cause: IOException) :
        GitHubRestException("GitHub request failed (${cause::class.java.simpleName})", cause)
}

/** Parsed response from [GitHubRestClient], including shared rate-limit and error extraction. */
class GitHubRestReply(
    val status: Int,
    val headers: Map<String, String>,
    val bytes: ByteArray,
) {
    val ok: Boolean get() = status in 200..299
    val text: String by lazy { bytes.decodeToString() }
    val json: JsonElement? by lazy { attempt { Json.parseToJsonElement(text) }.getOrNull() }
    val detail: String by lazy { GitHubRestClient.errorDetail(text) }
    val firstErrorOrMessage: String? by lazy { GitHubRestClient.firstErrorOrMessage(text) }
    val retryAfterSec: Long? by lazy { GitHubRestClient.retryAfterSeconds(headers) }
    val rateLimited: Boolean by lazy { GitHubRestClient.isRateLimited(status, headers, detail) }

    fun header(name: String): String? = headers[name.lowercase()]
}

/**
 * [GitHubTransport] over OkHttp with redirects disabled so an Authorization header never crosses
 * to another host (A1738, A1989).
 */
class OkHttpGitHubTransport(http: OkHttpClient) : GitHubTransport {
    private val client: OkHttpClient = http.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    override suspend fun execute(
        method: String,
        url: String,
        headers: Map<String, String>,
        body: GitHubBody?,
        maxBytes: Long,
    ): GitHubRawResponse = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(url).apply {
            headers.forEach { (key, value) -> header(key, value) }
            val requestBody = when (body) {
                null -> null
                is GitHubBody.Text -> body.text.toRequestBody(body.contentType.toMediaType())
                is GitHubBody.StreamFile -> body.file.asRequestBody(body.contentType.toMediaType())
            }
            method(method, requestBody)
        }.build()
        val response = try {
            client.newCall(request).execute()
        } catch (error: InterruptedIOException) {
            throw GitHubRestException.Timeout(error)
        } catch (error: IOException) {
            val offline = error is ConnectException || error is UnknownHostException || error is NoRouteToHostException
            throw GitHubRestException.Network(offline, error)
        }
        response.use { res ->
            val map = res.headers.names().associate { it.lowercase() to (res.header(it) ?: "") }
            val data = try {
                readBounded(res, maxBytes)
            } catch (error: GitHubRestException.TooBig) {
                throw error
            } catch (error: InterruptedIOException) {
                throw GitHubRestException.Timeout(error)
            } catch (error: IOException) {
                throw GitHubRestException.Network(offline = false, error)
            }
            GitHubRawResponse(res.code, map, data)
        }
    }

    private fun readBounded(response: Response, limit: Long): ByteArray {
        val declared = response.header("Content-Length")?.toLongOrNull()
        if (declared != null && declared > limit) throw GitHubRestException.TooBig(limit)
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        response.body.byteStream().use { input ->
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                out.write(buffer, 0, n)
                if (out.size() > limit) throw GitHubRestException.TooBig(limit)
            }
        }
        return out.toByteArray()
    }
}

/**
 * Shared Kotlin GitHub REST client (A1738, A1989): owns GitHub API headers, allowed-base host
 * checks before sending a token, redirect refusal, anonymous redirect downloads, streaming byte
 * caps, RFC 5988 `Link` pagination, and primary/secondary rate-limit & error parsing for
 * feedback, first-run repository browsing, and plugin installs.
 */
class GitHubRestClient(
    private val transport: GitHubTransport,
    api: String = GITHUB_API,
    private val userAgent: String = DEFAULT_USER_AGENT,
) {
    val api: String = api.trimEnd('/')

    /** Sends one REST request, verifying [url] stays under [allowedBase] before attaching headers. */
    suspend fun request(
        method: String,
        url: String,
        token: String?,
        body: GitHubBody? = null,
        accept: String = ACCEPT_JSON,
        allowedBase: String = api,
        maxBytes: Long = DEFAULT_MAX_BYTES,
    ): GitHubRestReply {
        val base = allowedBase.trimEnd('/')
        if (!url.startsWith("$base/")) throw GitHubRestException.WrongHost(url)
        val headers = buildMap {
            put("Accept", accept)
            put("X-GitHub-Api-Version", API_VERSION)
            put("User-Agent", userAgent)
            if (token != null) put("Authorization", "Bearer $token")
        }
        val raw = transport.execute(method, url, headers, body, maxBytes)
        return GitHubRestReply(raw.status, raw.headers, raw.bytes)
    }

    /** Convenience helper for JSON requests (`GET`, `POST`, etc.). */
    suspend fun json(
        method: String,
        url: String,
        token: String?,
        body: String? = null,
        allowedBase: String = api,
        maxBytes: Long = DEFAULT_MAX_BYTES,
    ): GitHubRestReply = request(
        method = method,
        url = url,
        token = token,
        body = body?.let { GitHubBody.Text(it) },
        allowedBase = allowedBase,
        maxBytes = maxBytes,
    )

    /** Streams a binary file upload to [allowedBase] with its own Content-Type and Content-Length. */
    suspend fun uploadFile(
        url: String,
        token: String,
        file: File,
        contentType: String,
        allowedBase: String,
        maxBytes: Long = DEFAULT_MAX_BYTES,
    ): GitHubRestReply = request(
        method = "POST",
        url = url,
        token = token,
        body = GitHubBody.StreamFile(file, contentType),
        allowedBase = allowedBase,
        maxBytes = maxBytes,
    )

    /**
     * Fetches an API archive endpoint (with [token]), then follows a single `301..308` redirect
     * WITHOUT sending `Authorization` while enforcing [maxBytes].
     */
    suspend fun downloadRedirected(
        url: String,
        token: String?,
        accept: String,
        maxBytes: Long,
    ): GitHubRestReply {
        val first = request("GET", url, token, accept = accept, maxBytes = maxBytes)
        if (first.status !in 301..308) return first
        val location = first.header("location")
        val target = location?.let { attempt { URI(url).resolve(it) }.getOrNull() }
        val apiScheme = URI(api).scheme
        if (target == null || (target.scheme != "https" && target.scheme != apiScheme)) {
            throw GitHubRestException.BadRedirect("GitHub gave no download.")
        }
        val anon = transport.execute(
            method = "GET",
            url = target.toString(),
            headers = mapOf("User-Agent" to userAgent),
            body = null,
            maxBytes = maxBytes,
        )
        return GitHubRestReply(anon.status, anon.headers, anon.bytes)
    }

    companion object {
        const val GITHUB_API = "https://api.github.com"
        const val API_VERSION = "2022-11-28"
        const val ACCEPT_JSON = "application/vnd.github+json"
        const val DEFAULT_USER_AGENT = "Penmoss"
        const val DEFAULT_MAX_BYTES = 5L * 1024 * 1024

        private val NEXT_LINK = Regex("""<([^>]+)>\s*;\s*rel="next"""")
        private val SECONDARY_RATE_LIMIT = Regex("secondary rate limit|rate limit|abuse", RegexOption.IGNORE_CASE)

        /** Parses `rel="next"` from an RFC 5988 `Link` header, or null. */
        fun nextLink(link: String?): String? {
            if (link == null) return null
            for (part in link.split(',')) {
                NEXT_LINK.find(part)?.let { return it.groupValues[1] }
            }
            return null
        }

        /** Parses `Retry-After` (seconds, rounded up), or null. */
        fun retryAfterSeconds(headers: Map<String, String>): Long? =
            headers["retry-after"]?.trim()?.toDoubleOrNull()?.takeIf { it > 0 }?.let { ceil(it).toLong() }

        /** Primary (429 / remaining 0) or secondary (403 + Retry-After / abuse / rate limit text) rate limit. */
        fun isRateLimited(status: Int, headers: Map<String, String>, detail: String): Boolean =
            status == 429 || (
                status == 403 && (
                    headers["x-ratelimit-remaining"] == "0" ||
                        retryAfterSeconds(headers) != null ||
                        SECONDARY_RATE_LIMIT.containsMatchIn(detail)
                    )
                )

        /** GitHub's `message` and first `errors[0]` message/code joined by `": "`, capped at 200 chars. */
        fun errorDetail(body: String): String = attempt {
            val json = Json.parseToJsonElement(body) as JsonObject
            val first = (json["errors"] as? JsonArray)?.firstOrNull() as? JsonObject
            listOf(
                json["message"].stringOrNull.orEmpty(),
                first?.get("message").stringOrNull ?: first?.get("code").stringOrNull.orEmpty(),
            ).filter { it.isNotEmpty() }.joinToString(": ").take(200)
        }.getOrDefault("")

        /** First `errors[0].message`, else top-level `message`, or null. */
        fun firstErrorOrMessage(body: String): String? = attempt {
            val json = Json.parseToJsonElement(body) as JsonObject
            val first = (json["errors"] as? JsonArray)?.firstNotNullOfOrNull { (it as? JsonObject)?.string("message") }
            first ?: json.string("message")
        }.getOrNull()
    }
}
