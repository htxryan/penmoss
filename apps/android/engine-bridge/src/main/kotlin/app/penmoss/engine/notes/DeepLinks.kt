package app.penmoss.engine.notes

import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import java.net.URLEncoder

/** Where a `penmoss://` or verified HTTPS App Link leads (T40 P7, PL5, A476, PEN-353). */
sealed interface DeepLink {
    /** Opens the note (optionally at [fragment]): never creates, moves or deletes anything. */
    data class Note(val id: String, val fragment: String? = null) : DeepLink

    /** Opens the capture sheet, empty: what is saved is what Ryan types there. */
    data object Capture : DeepLink
}

/**
 * Deep links & App Links, as the Mac app reads them (`apps/desktop/src/deep-link.ts`, T29, PEN-353):
 * - `penmoss://note/<id>[#<fragment>]`
 * - `https://app.penmoss.app/app/notes/<id>[#<fragment>]`
 * - `https://mcp.penmoss.app/app/notes/<id>[#<fragment>]`
 * - `penmoss://capture`
 * Anything else is ignored, since a link is data from whatever app sent it.
 */
object DeepLinks {
    const val SCHEME = "penmoss"
    private val NOTE_ID = Regex("^[0-9A-HJKMNP-TV-Z]{26}$", RegexOption.IGNORE_CASE)

    /** A short reference (PEN-69): the notebook's 4 characters, then the note's last 8 or its ULID. */
    private val SHORT_REF = Regex("^[0-9A-Z]{4}-([0-9A-Z]{8}|[0-9A-Z]{26})$", RegexOption.IGNORE_CASE)

    private val APP_LINK_HOSTS = setOf("app.penmoss.app", "mcp.penmoss.app")

    private fun cleanFragment(raw: String?): String? {
        if (raw.isNullOrEmpty()) return null
        val cleaned = raw.filter { it.code >= 0x20 && it.code != 0x7f }.trim()
        return cleaned.ifEmpty { null }
    }

    private fun decodeSegment(raw: String): String? = try {
        URLDecoder.decode(raw, "UTF-8")
    } catch (_: IllegalArgumentException) {
        null
    }

    fun parse(link: String?): DeepLink? {
        if (link == null) return null
        val uri = try {
            URI(link)
        } catch (_: URISyntaxException) {
            return null
        }
        if (uri.isOpaque) return null
        val scheme = uri.scheme?.lowercase() ?: return null
        val parts = (uri.rawPath ?: "").split('/').filter { it.isNotEmpty() }
        if (scheme == SCHEME) {
            return when (uri.host?.lowercase()) {
                "capture" -> DeepLink.Capture.takeIf { parts.isEmpty() }
                "note" -> parts.singleOrNull()
                    ?.let(::decodeSegment)
                    ?.takeIf { NOTE_ID.matches(it) || SHORT_REF.matches(it) }
                    ?.let { DeepLink.Note(it.uppercase(), cleanFragment(uri.fragment)) }
                else -> null
            }
        }
        if (scheme == "https" && uri.host?.lowercase() in APP_LINK_HOSTS) {
            if (parts.size == 3 && parts[0] == "app" && parts[1] == "notes") {
                val id = decodeSegment(parts[2]) ?: return null
                if (NOTE_ID.matches(id) || SHORT_REF.matches(id)) {
                    return DeepLink.Note(id.uppercase(), cleanFragment(uri.fragment))
                }
            }
        }
        return null
    }

    /** Normalises a per-notebook Relay URL setting (`https://app.penmoss.app`), or null (PEN-354). */
    fun normalizeRelayUrl(raw: String?): String? {
        val trimmed = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val withScheme = if (Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) {
            trimmed
        } else {
            "https://$trimmed"
        }
        val uri = try {
            URI(withScheme)
        } catch (_: URISyntaxException) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase()?.takeIf { it.isNotEmpty() } ?: return null
        val local = host == "localhost" || host == "127.0.0.1"
        if (scheme != "https" && !(scheme == "http" && local)) return null
        val port = if (uri.port > 0) ":${uri.port}" else ""
        return "$scheme://$host$port"
    }

    /** Builds `<relay>/app/notes/<id>[#<fragment>]` for Open in Browser (PEN-354). */
    fun relayNoteUrl(origin: String, id: String, fragment: String? = null): String {
        val base = "${origin.trimEnd('/')}/app/notes/$id"
        return if (fragment.isNullOrEmpty()) {
            base
        } else {
            "$base#${URLEncoder.encode(fragment, "UTF-8").replace("+", "%20")}"
        }
    }
}
