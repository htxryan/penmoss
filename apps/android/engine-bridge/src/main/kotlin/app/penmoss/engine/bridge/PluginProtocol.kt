package app.penmoss.engine.bridge

import app.penmoss.engine.api.string
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/**
 * The app's side of the plug-in page's own messages (PEN-296 T4, P6); the page's side is
 * `apps/android/editor/src/plugin-protocol.ts`, and `apps/android/contract/plugin-v1.json` holds an
 * example of every message for both test suites. The plug-in page is a page of the APK in a WebView
 * of its own, on the editor's `penmossNative` listener and origin; it syncs its item through the
 * editor's own messages (so NoteEditorController drives it) and these carry the rest. Kotlin never
 * reads a plug-in's files (they pass through as the engine page wrote them) or its frames' pages.
 */
const val PLUGIN_VERSION = 1

sealed interface ToPlugin {
    /** Which plug-in shows the item, sent only while it is on here; a notebook plug-in's files. */
    data class Plugin(val noteId: String, val kind: String, val pluginId: String, val files: JsonArray?) : ToPlugin

    /** The app serves the frame now: its iframe may load. */
    data class FrameReady(val id: String) : ToPlugin

    /** Show one of the kind's panels under the viewer, or none. */
    data class Panel(val noteId: String, val panel: String?) : ToPlugin

    /** How the viewer shows the item, of its kind's views (PEN-297 T6). */
    data class View(val noteId: String, val view: String) : ToPlugin

    /**
     * The plug-ins with blocks that are on here (PEN-296 T10), for the note's editor page: a
     * notebook plug-in's files as the engine page read them, null for a shipped one's.
     */
    data class BlockPlugins(val plugins: List<BlockPlugin>) : ToPlugin
}

/** A plug-in whose blocks the note's editor page offers, and a notebook plug-in's files. */
data class BlockPlugin(val pluginId: String, val files: JsonArray?)

/** A plug-in's panel for its kind, as the page lists it. */
data class PluginPanel(val id: String, val title: String)

sealed interface FromPlugin {
    /** A frame's runner page and CSP, to serve at [PluginProtocol.RUNNER_ORIGIN]`/frame?n=<id>`. */
    data class Frame(val id: String, val csp: String, val html: String, val network: List<String>) : FromPlugin

    /** What a frame asked of the app. */
    sealed interface Ui : FromPlugin {
        val noteId: String
    }

    data class Toast(override val noteId: String, val text: String, val error: Boolean) : Ui

    data class OpenNote(override val noteId: String, val id: String) : Ui

    /** A link to open, once asked; a block editor's names its plug-in ([pluginId]) for the question. */
    data class OpenLink(override val noteId: String, val url: String, val pluginId: String? = null) : Ui

    data class Compose(override val noteId: String) : Ui

    data class Reveal(override val noteId: String, val thread: String) : Ui

    /** The viewer shows, or couldn't; the kind's panels. */
    data class Shown(val noteId: String, val shown: Boolean, val why: String?, val panels: List<PluginPanel>) : FromPlugin
}

object PluginProtocol {
    /** Where the runner is served: intercepted by the app, never the network. */
    const val RUNNER_ORIGIN = "https://penmoss-frame.invalid"
    const val RUNNER_HOST = "penmoss-frame.invalid"

    private val NOTE_ID = Regex("^[A-Za-z0-9_-]{1,80}$")
    private val FRAME_ID = Regex("^[A-Za-z0-9_-]{16,64}$")
    private val PLUGIN_ID = Regex("^[a-z0-9][a-z0-9.-]{0,99}$")
    private val KIND = Regex("^[a-z0-9][a-z0-9.-]{0,99}/[a-z0-9][a-z0-9-]{0,63}$")
    private val PANEL_ID = Regex("^[a-z0-9][a-z0-9-]{0,63}$")
    private val HOST = Regex("^(\\*\\.)?([a-z0-9-]+\\.)+[a-z]{2,63}(:\\d{1,5})?$|^localhost(:\\d{1,5})?$")

    /** The most files, and characters of base64, a notebook plug-in's bundle may bring (20 MB). */
    const val MAX_FILES = 2000
    const val MAX_BUNDLE_CHARS = 28 * 1024 * 1024

    fun encode(message: ToPlugin): String = buildJsonObject {
        put("v", PLUGIN_VERSION)
        when (message) {
            is ToPlugin.Plugin -> {
                put("type", "plugin")
                put("noteId", message.noteId)
                put("kind", message.kind)
                put("pluginId", message.pluginId)
                put("files", message.files ?: JsonNull)
            }
            is ToPlugin.FrameReady -> {
                put("type", "frameReady")
                put("id", message.id)
            }
            is ToPlugin.Panel -> {
                put("type", "panel")
                put("noteId", message.noteId)
                put("panel", message.panel?.let(::JsonPrimitive) ?: JsonNull)
            }
            is ToPlugin.View -> {
                put("type", "view")
                put("noteId", message.noteId)
                put("view", message.view)
            }
            is ToPlugin.BlockPlugins -> {
                put("type", "blockPlugins")
                putJsonArray("plugins") {
                    for (plugin in message.plugins) {
                        addJsonObject {
                            put("pluginId", plugin.pluginId)
                            put("files", plugin.files ?: JsonNull)
                        }
                    }
                }
            }
        }
    }.toString()

    fun encode(message: FromPlugin): String = buildJsonObject {
        put("v", PLUGIN_VERSION)
        when (message) {
            is FromPlugin.Frame -> {
                put("type", "frame")
                put("id", message.id)
                put("csp", message.csp)
                put("html", message.html)
                putJsonArray("network") { message.network.forEach { add(it) } }
            }
            is FromPlugin.Ui -> {
                put("type", "ui")
                put("noteId", message.noteId)
                when (message) {
                    is FromPlugin.Toast -> {
                        put("action", "toast")
                        put("text", message.text)
                        put("tone", if (message.error) "error" else "done")
                    }
                    is FromPlugin.OpenNote -> {
                        put("action", "openNote")
                        put("id", message.id)
                    }
                    is FromPlugin.OpenLink -> {
                        put("action", "openLink")
                        put("url", message.url)
                        message.pluginId?.let { put("pluginId", it) }
                    }
                    is FromPlugin.Compose -> put("action", "compose")
                    is FromPlugin.Reveal -> {
                        put("action", "reveal")
                        put("thread", message.thread)
                    }
                }
            }
            is FromPlugin.Shown -> {
                put("type", "shown")
                put("noteId", message.noteId)
                put("state", if (message.shown) "shown" else "failed")
                put("why", message.why?.let(::JsonPrimitive) ?: JsonNull)
                putJsonArray("panels") {
                    for (panel in message.panels) {
                        addJsonObject {
                            put("id", panel.id)
                            put("title", panel.title)
                        }
                    }
                }
            }
        }
    }.toString()

    /** Reads one of the page's own messages; null for anything else (an editor message, say). */
    fun decodeFromPlugin(raw: String): FromPlugin? {
        val value = parse(raw) ?: return null
        return when (value.string("type")) {
            "frame" -> FromPlugin.Frame(
                value.string("id")?.takeIf(FRAME_ID::matches) ?: return null,
                value.string("csp") ?: return null,
                value.string("html") ?: return null,
                value.strings("network", 50) { HOST.matches(it) } ?: return null,
            )
            "ui" -> {
                val noteId = value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null
                when (value.string("action")) {
                    "toast" -> FromPlugin.Toast(
                        noteId,
                        value.string("text")?.takeIf { it.length <= 200 } ?: return null,
                        when (value.string("tone")) {
                            "error" -> true
                            "done" -> false
                            else -> return null
                        },
                    )
                    "openNote" -> FromPlugin.OpenNote(noteId, value.string("id")?.takeIf(NOTE_ID::matches) ?: return null)
                    "openLink" -> FromPlugin.OpenLink(
                        noteId,
                        value.string("url")?.takeIf {
                            it.length <= 4000 && (it.startsWith("https://", ignoreCase = true) || it.startsWith("http://", ignoreCase = true))
                        } ?: return null,
                        when (val raw = value["pluginId"]) {
                            null -> null
                            is JsonPrimitive -> raw.takeIf { it.isString && PLUGIN_ID.matches(it.content) }?.content ?: return null
                            else -> return null
                        },
                    )
                    "compose" -> FromPlugin.Compose(noteId)
                    "reveal" -> FromPlugin.Reveal(noteId, value.string("thread")?.takeIf { it.length <= 80 } ?: return null)
                    else -> null
                }
            }
            "shown" -> {
                val why = when (val raw = value["why"]) {
                    is JsonNull -> null
                    is JsonPrimitive -> raw.takeIf { it.isString && it.content.length <= 500 }?.content ?: return null
                    else -> return null
                }
                val panels = (value["panels"] as? JsonArray)?.takeIf { it.size <= 20 }?.map { entry ->
                    val item = entry as? JsonObject ?: return null
                    PluginPanel(item.string("id") ?: return null, item.string("title") ?: return null)
                } ?: return null
                FromPlugin.Shown(
                    value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                    when (value.string("state")) {
                        "shown" -> true
                        "failed" -> false
                        else -> return null
                    },
                    why,
                    panels,
                )
            }
            else -> null
        }
    }

    /** Reads a message to the page (the page's own parser is in TypeScript; this is for tests). */
    fun decodeToPlugin(raw: String): ToPlugin? {
        val value = parse(raw) ?: return null
        return when (value.string("type")) {
            "plugin" -> {
                val pluginId = value.string("pluginId")?.takeIf(PLUGIN_ID::matches) ?: return null
                val kind = value.string("kind")?.takeIf { KIND.matches(it) && it.startsWith("$pluginId/") } ?: return null
                val files = when (val raw = value["files"]) {
                    is JsonNull -> null
                    is JsonArray -> raw.takeIf { files(it) } ?: return null
                    else -> return null
                }
                ToPlugin.Plugin(value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null, kind, pluginId, files)
            }
            "frameReady" -> ToPlugin.FrameReady(value.string("id")?.takeIf(FRAME_ID::matches) ?: return null)
            "blockPlugins" -> {
                val entries = (value["plugins"] as? JsonArray)?.takeIf { it.size <= 50 } ?: return null
                ToPlugin.BlockPlugins(
                    entries.map { entry ->
                        val item = entry as? JsonObject ?: return null
                        BlockPlugin(
                            item.string("pluginId")?.takeIf(PLUGIN_ID::matches) ?: return null,
                            when (val raw = item["files"]) {
                                is JsonNull -> null
                                is JsonArray -> raw.takeIf { files(it) } ?: return null
                                else -> return null
                            },
                        )
                    },
                )
            }
            "panel" -> {
                val panel = when (val raw = value["panel"]) {
                    is JsonNull -> null
                    is JsonPrimitive -> raw.takeIf { it.isString && PANEL_ID.matches(it.content) }?.content ?: return null
                    else -> return null
                }
                ToPlugin.Panel(value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null, panel)
            }
            else -> null
        }
    }

    /** A bundle as the engine page wrote it: each a path and its bytes as base64, within the limits. */
    fun files(value: JsonArray): Boolean {
        if (value.size > MAX_FILES) return false
        var size = 0L
        for (entry in value) {
            val pair = entry as? JsonArray ?: return false
            if (pair.size != 2) return false
            val path = (pair[0] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return false
            val data = (pair[1] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return false
            if (path.length > 500) return false
            size += data.length
            if (size > MAX_BUNDLE_CHARS) return false
        }
        return true
    }

    private fun parse(raw: String): JsonObject? {
        val value = runCatching { Json.parseToJsonElement(raw) }.getOrNull() as? JsonObject ?: return null
        val version = (value["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        return value.takeIf { version == PLUGIN_VERSION }
    }

    private fun JsonObject.strings(key: String, max: Int, each: (String) -> Boolean): List<String>? =
        (this[key] as? JsonArray)?.takeIf { it.size <= max }?.map {
            (it as? JsonPrimitive)?.takeIf { p -> p.isString && each(p.content) }?.content ?: return null
        }
}
