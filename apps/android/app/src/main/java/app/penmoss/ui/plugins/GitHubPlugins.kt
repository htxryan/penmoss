package app.penmoss.ui.plugins

import app.penmoss.engine.api.PenmossJson
import app.penmoss.engine.api.PluginOriginSummary
import app.penmoss.engine.attempt
import app.penmoss.git.firstrun.GitHubBrowse
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

/**
 * Install from GitHub on the phone (PEN-296 T9): the twin of `GitHubBrowse.pluginOffer` and
 * `plugin` in `@penmoss/git-notebook` (as [GitHubBrowse] is of the Mac's browsing). A repository's
 * latest release's `penmoss-plugin.zip`, else its default branch's tarball, at most 20 MB. The
 * token goes only to the API: the download it redirects to is fetched without it. The archive
 * itself is read by the engine page, with the web's own code.
 */
class GitHubPlugins(http: OkHttpClient, api: String = GitHubBrowse.GITHUB_API) {
    private val api = api.trimEnd('/')
    private val http = http.newBuilder().followRedirects(false).followSslRedirects(false).build()

    /** Where a version comes from: what `penmoss-origin.json` says. */
    data class Origin(val repo: String, val release: String?, val branch: String?, val commit: String?) {
        val version: String get() = release ?: "${branch.orEmpty()} @${commit.orEmpty().take(7)}"
        val json: String
            get() = JsonObject(
                mapOf(
                    "repo" to JsonPrimitive(repo),
                    "release" to (release?.let(::JsonPrimitive) ?: JsonNull),
                    "branch" to (branch?.let(::JsonPrimitive) ?: JsonNull),
                    "commit" to (commit?.let(::JsonPrimitive) ?: JsonNull),
                ),
            ).toString()
    }

    /** What a repository offers now: its archive's API address, which redirects to the download. */
    data class Offer(val origin: Origin, val kind: String, val url: String, val size: Long?, val anonymous: Boolean = false)

    /** A downloaded archive: `zip` (a release's) or `tar.gz` (a branch's). */
    class Archive(val origin: Origin, val kind: String, val bytes: ByteArray)

    sealed interface Answer<out T> {
        data class Ok<T>(val value: T) : Answer<T>
        data class Failed(val message: String) : Answer<Nothing>
    }

    private fun request(url: String, token: String?, accept: String = "application/vnd.github+json"): Request =
        Request.Builder().url(url)
            .header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "Penmoss")
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .build()

    private class Got(val status: Int, val body: ByteArray, val location: String?, val length: Long?)

    private suspend fun get(request: Request, limit: Long = 1_000_000): Got = withContext(Dispatchers.IO) {
        http.newCall(request).execute().use { response -> Got(response.code, read(response, limit), response.header("Location"), response.header("Content-Length")?.toLongOrNull()) }
    }

    private fun read(response: Response, limit: Long): ByteArray {
        val length = response.header("Content-Length")?.toLongOrNull()
        if (length != null && length > limit) throw TooBig()
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        response.body.byteStream().use { input ->
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                out.write(buffer, 0, n)
                if (out.size() > limit) throw TooBig()
            }
        }
        return out.toByteArray()
    }

    private class TooBig : Exception()

    /** One API call's JSON, or why not, in the Mac's words. */
    private suspend fun json(url: String, token: String?, ok: Set<Int> = setOf(200)): Pair<Int, JsonObject?>? {
        if (!url.startsWith("$api/")) return null
        val got = get(request(url, token))
        if (got.status !in ok) throw Refused(got.status, refusal(got))
        val text = got.body.decodeToString()
        return got.status to attempt { PenmossJson.parseToJsonElement(text).jsonObject }.getOrNull()
    }

    private class Refused(val status: Int, override val message: String) : Exception(message)

    private fun refusal(got: Got): String {
        val said = runCatching {
            PenmossJson.parseToJsonElement(got.body.decodeToString()).jsonObject["message"]?.jsonPrimitive?.contentOrNull
        }.getOrNull()
        return when {
            (got.status == 403 || got.status == 429) && said?.contains("rate limit", ignoreCase = true) == true ->
                "GitHub is limiting requests for now. Try again in a few minutes."
            got.status == 401 -> UNAUTHORIZED
            got.status == 403 -> said?.let { "GitHub refused: $it" } ?: "GitHub refused."
            got.status == 404 -> "GitHub has no such repository, or it is not shown to this sign-in."
            else -> "GitHub answered ${got.status}${said?.let { ": $it" }.orEmpty()}."
        }
    }

    private suspend fun <T> answer(block: suspend () -> Answer<T>): Answer<T> = try {
        block()
    } catch (error: CancellationException) {
        throw error
    } catch (error: Refused) {
        Answer.Failed(error.message)
    } catch (_: TooBig) {
        Answer.Failed(TOO_BIG)
    } catch (_: Exception) {
        Answer.Failed("Can’t reach GitHub. Check the connection.")
    }

    /** What [input] (`owner/name` or a github.com address) offers as a plugin now. */
    suspend fun offer(token: String?, input: String): Answer<Offer> {
        val first = offerWith(token, input)
        // A sign-in GitHub refuses: a public repository is read without one, as on the Mac.
        if (token != null && first is Answer.Failed && first.message == UNAUTHORIZED) {
            return when (val again = offerWith(null, input)) {
                is Answer.Ok -> Answer.Ok(again.value.copy(anonymous = true))
                is Answer.Failed -> again
            }
        }
        return first
    }

    private suspend fun offerWith(token: String?, input: String): Answer<Offer> = answer {
        val name = parseRepo(input) ?: return@answer Answer.Failed("Give a repository as owner/name or its address.")
        val base = "$api/repos/$name"
        val repo = json(base, token)?.second ?: return@answer Answer.Failed("GitHub answered with another host.")
        val fullName = repo["full_name"]?.jsonPrimitive?.contentOrNull ?: name
        val (status, release) = json("$base/releases/latest", token, setOf(200, 404)) ?: (404 to null)
        if (status == 200 && release != null) {
            val tag = release["tag_name"]?.jsonPrimitive?.contentOrNull
            val asset = (release["assets"] as? JsonArray).orEmpty().map { it.jsonObject }
                .firstOrNull { it["name"]?.jsonPrimitive?.contentOrNull == ASSET }
            val url = asset?.get("url")?.jsonPrimitive?.contentOrNull
            if (tag != null && url != null) {
                val size = asset["size"]?.jsonPrimitive?.longOrNull
                if (size != null && size > MAX_BYTES) return@answer Answer.Failed(TOO_BIG)
                return@answer Answer.Ok(Offer(Origin(fullName, tag, null, null), "zip", url, size))
            }
        }
        val branch = repo["default_branch"]?.jsonPrimitive?.contentOrNull ?: "main"
        val head = try {
            json("$base/branches/${java.net.URLEncoder.encode(branch, "UTF-8")}", token)?.second
        } catch (error: Refused) {
            if (error.status == 404) return@answer Answer.Failed("That repository is empty.")
            throw error
        }
        val sha = (head?.get("commit") as? JsonObject)?.get("sha")?.jsonPrimitive?.contentOrNull
            ?: return@answer Answer.Failed("GitHub didn’t name the commit.")
        Answer.Ok(Offer(Origin(fullName, null, branch, sha), "tar.gz", "$base/tarball/$sha", null))
    }

    /** [offer]'s archive, downloaded: the token to the API only, never to the download. */
    suspend fun download(token: String?, offer: Offer): Answer<Archive> = answer {
        if (!offer.url.startsWith("$api/")) return@answer Answer.Failed("GitHub answered with another host.")
        val accept = if (offer.kind == "zip") "application/octet-stream" else "application/vnd.github+json"
        var got = get(request(offer.url, if (offer.anonymous) null else token, accept), MAX_BYTES)
        if (got.status in 301..308) {
            val to = got.location?.let { attempt { java.net.URI(offer.url).resolve(it) }.getOrNull() }
            val scheme = java.net.URI(api).scheme
            if (to == null || (to.scheme != "https" && to.scheme != scheme)) return@answer Answer.Failed("GitHub gave no download.")
            got = get(Request.Builder().url(to.toString()).header("User-Agent", "Penmoss").build(), MAX_BYTES)
        }
        if (got.status != 200) return@answer Answer.Failed("GitHub’s download answered ${got.status}.")
        Answer.Ok(Archive(offer.origin, offer.kind, got.body))
    }

    companion object {
        const val ASSET = "penmoss-plugin.zip"
        const val MAX_BYTES = 20L * 1024 * 1024
        const val TOO_BIG = "It’s bigger than 20 MB, the most a plugin may be."
        private const val UNAUTHORIZED = "GitHub refused the sign-in Penmoss has for it."
        private val REPO = Regex("^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$")

        /** `owner/name` from what was typed or pasted, as `parseRepo` in `@penmoss/plugins`. */
        fun parseRepo(input: String): String? {
            var rest = input.trim()
            rest = rest.replace(Regex("^(?:https?://)?(?:www\\.)?github\\.com/", RegexOption.IGNORE_CASE), "")
            rest = rest.replace(Regex("^git@github\\.com:", RegexOption.IGNORE_CASE), "")
            val parts = rest.split('/', '?', '#')
            val owner = parts.getOrNull(0).orEmpty()
            val name = parts.getOrNull(1).orEmpty().replace(Regex("\\.git$", RegexOption.IGNORE_CASE), "")
            if (owner.isEmpty() || name.isEmpty()) return null
            val repo = "$owner/$name"
            return repo.takeIf { REPO.matches(it) && !it.endsWith("/.") && !it.endsWith("/..") }
        }

        /** Whether [latest] is other than what [installed] took, as `isNewer` in `@penmoss/plugins`. */
        fun isNewer(installed: PluginOriginSummary, latest: Origin): Boolean = when {
            !installed.repo.equals(latest.repo, ignoreCase = true) -> true
            latest.release != null -> latest.release != installed.release
            else -> installed.release != null || latest.commit != installed.commit
        }
    }
}
