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
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/**
 * The app's side of the plugin page's own messages (PEN-296 T4, P6); the page's side is
 * `apps/android/editor/src/plugin-protocol.ts`, and `apps/android/contract/plugin-v1.json` holds an
 * example of every message for both test suites. The plugin page is a page of the APK in a WebView
 * of its own, on the editor's `penmossNative` listener and origin; it syncs its item through the
 * editor's own messages (so NoteEditorController drives it) and these carry the rest. Kotlin never
 * reads a plugin's files (they pass through as the engine page wrote them) or its frames' pages.
 */
const val PLUGIN_VERSION = 1

sealed interface ToPlugin {
    /** Which plugin shows the item, sent only while it is on here; a notebook plugin's files. */
    data class Plugin(val noteId: String, val kind: String, val pluginId: String, val files: JsonArray?) : ToPlugin

    /** The app serves the frame now: its iframe may load. */
    data class FrameReady(val id: String) : ToPlugin

    /** Show one of the kind's panels under the viewer, or none. */
    data class Panel(val noteId: String, val panel: String?) : ToPlugin

    /** How the viewer shows the item, of its kind's views (PEN-297 T6). */
    data class View(val noteId: String, val view: String) : ToPlugin

    /**
     * The plugins with blocks or a service frame that are on here (PEN-296 T10; API 2, PEN-367),
     * for the note's editor page: a notebook plugin's files as the engine page read them, null
     * for a shipped one's, and each one's settings; and the notebook's time zone, in which a
     * plugin is told today.
     */
    data class BlockPlugins(val plugins: List<BlockPlugin>, val timeZone: String? = null) : ToPlugin

    /**
     * A page's grant on this phone (PEN-297 T7), sent before [Plugin]: the JSON the page wrote
     * ([FromPlugin.SavePageGrant]), unread by Kotlin, or null when it was never answered.
     */
    data class PageGrant(val noteId: String, val grant: String?) : ToPlugin

    /** The prompt's answer: Allow or Don't Allow. */
    data class AccessAnswer(val noteId: String, val allow: Boolean) : ToPlugin

    /** Page Permissions… opens: the page answers [FromPlugin.PagePermissions]. */
    data class PagePermissions(val noteId: String) : ToPlugin

    /** Page Permissions…' Save: the ids left on. */
    data class SetPagePermissions(val noteId: String, val on: List<String>) : ToPlugin

    /** A data call's answer, from the engine page: its result as JSON, or why there is none. */
    data class DataReply(val id: Long, val result: String?, val error: String?) : ToPlugin

    /** The notebook's notes changed: a base a page watches is queried again. */
    data object DataChanged : ToPlugin

    /** Page Data… opened or closed (PEN-342 T5). */
    data class PageData(val noteId: String, val watch: Boolean) : ToPlugin

    /** Page Data… deleted one KV key. */
    data class DeletePageDataKey(val noteId: String, val key: String, val shared: Boolean) : ToPlugin

    /** Page Data… deleted one collection record. */
    data class DeletePageDataRecord(val noteId: String, val collection: String, val id: String) : ToPlugin

    /** Page Data… confirmed Clear Data. */
    data class ClearPageData(val noteId: String) : ToPlugin

    /**
     * A plugin's layout of base [noteId]'s view (PEN-376): [state] is core's `LayoutState` as the
     * engine page made it, passed on as it is; a notebook plugin's [files], null for a shipped one.
     */
    data class BaseView(val noteId: String, val pluginId: String, val layout: String, val files: JsonArray?, val state: JsonObject) : ToPlugin

    /** The view's rows or settings changed. */
    data class BaseViewState(val noteId: String, val state: JsonObject) : ToPlugin
}

/** One thing a page asks (PEN-297 T7): a permission, or `host:<name>` for a site; on or off here. */
data class PageAccessEntry(val id: String, val label: String, val host: Boolean, val on: Boolean)

/**
 * A plugin whose blocks or editor services the note's page offers, a notebook plugin's files,
 * and its settings on this phone (API 2), each a string or a boolean by id.
 */
data class BlockPlugin(val pluginId: String, val files: JsonArray?, val settings: Map<String, JsonPrimitive> = emptyMap())

/** A plugin's panel for its kind, as the page lists it. */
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

    /** A link to open, once asked; a block editor's names its plugin ([pluginId]) for the question. */
    data class OpenLink(override val noteId: String, val url: String, val pluginId: String? = null) : Ui

    /** Comments, to write a thread; [placed]: on lines or an element the page took already (PEN-297 T8). */
    data class Compose(override val noteId: String, val placed: Boolean = false) : Ui

    data class Reveal(override val noteId: String, val thread: String) : Ui

    /** Page posted to active Page Chat thread (PEN-342 T4). */
    data class ChatSent(override val noteId: String, val thread: String) : Ui

    /** Page asked to send to Page Chat with no connected session: open Chat pre-filled. */
    data class OpenChat(override val noteId: String, val draft: String) : Ui

    /** The viewer shows, or couldn't; the kind's panels. */
    data class Shown(val noteId: String, val shown: Boolean, val why: String?, val panels: List<PluginPanel>) : FromPlugin

    /** A page asks for what it was never answered (PEN-297 T7): Allow To…, Allow or Don't. */
    data class AskAccess(val noteId: String, val title: String, val items: List<PageAccessEntry>) : FromPlugin

    /** What the page asks, each on or off here, for Page Permissions…. */
    data class PagePermissions(val noteId: String, val items: List<PageAccessEntry>) : FromPlugin

    /** The page's new grant on this phone, to keep ([ToPlugin.PageGrant] sends it back). */
    data class SavePageGrant(val noteId: String, val grant: String) : FromPlugin

    /** A page's data call it was allowed, for the engine page's `pageData`; params as JSON. */
    data class Data(val id: Long, val method: String, val params: String) : FromPlugin

    /** Live Page Data snapshot for Page Data… on Android (PEN-342 T5). */
    data class PageData(val noteId: String, val snapshot: String, val bytes: Int) : FromPlugin

    /** A base layout's frame writes its own options' keys of the view (PEN-376); null clears one. */
    data class BaseViewSettings(val noteId: String, val settings: JsonObject) : FromPlugin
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
    private val DATA_METHOD = Regex("^(bases\\.query|notes\\.search|notes\\.read|tags\\.list)$")
    private const val MAX_GRANT_CHARS = 8000
    private val HOST = Regex("^(\\*\\.)?([a-z0-9-]+\\.)+[a-z]{2,63}(:\\d{1,5})?$|^localhost(:\\d{1,5})?$")

    /** The most files, and characters of base64, a notebook plugin's bundle may bring (20 MB). */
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
            is ToPlugin.PageGrant -> {
                put("type", "pageGrant")
                put("noteId", message.noteId)
                put("grant", message.grant?.let(::JsonPrimitive) ?: JsonNull)
            }
            is ToPlugin.AccessAnswer -> {
                put("type", "accessAnswer")
                put("noteId", message.noteId)
                put("allow", message.allow)
            }
            is ToPlugin.PagePermissions -> {
                put("type", "pagePermissions")
                put("noteId", message.noteId)
            }
            is ToPlugin.SetPagePermissions -> {
                put("type", "setPagePermissions")
                put("noteId", message.noteId)
                putJsonArray("on") { message.on.forEach { add(it) } }
            }
            is ToPlugin.DataReply -> {
                put("type", "dataReply")
                put("id", message.id)
                put("result", message.result?.let(::JsonPrimitive) ?: JsonNull)
                put("error", message.error?.let(::JsonPrimitive) ?: JsonNull)
            }
            ToPlugin.DataChanged -> put("type", "dataChanged")
            is ToPlugin.PageData -> {
                put("type", "pageData")
                put("noteId", message.noteId)
                put("watch", message.watch)
            }
            is ToPlugin.DeletePageDataKey -> {
                put("type", "deletePageDataKey")
                put("noteId", message.noteId)
                put("key", message.key)
                put("shared", message.shared)
            }
            is ToPlugin.DeletePageDataRecord -> {
                put("type", "deletePageDataRecord")
                put("noteId", message.noteId)
                put("collection", message.collection)
                put("id", message.id)
            }
            is ToPlugin.ClearPageData -> {
                put("type", "clearPageData")
                put("noteId", message.noteId)
            }
            is ToPlugin.BaseView -> {
                put("type", "baseView")
                put("noteId", message.noteId)
                put("pluginId", message.pluginId)
                put("layout", message.layout)
                put("files", message.files ?: JsonNull)
                put("state", message.state)
            }
            is ToPlugin.BaseViewState -> {
                put("type", "baseViewState")
                put("noteId", message.noteId)
                put("state", message.state)
            }
            is ToPlugin.BlockPlugins -> {
                put("type", "blockPlugins")
                putJsonArray("plugins") {
                    for (plugin in message.plugins) {
                        addJsonObject {
                            put("pluginId", plugin.pluginId)
                            put("files", plugin.files ?: JsonNull)
                            if (plugin.settings.isNotEmpty()) put("settings", JsonObject(plugin.settings))
                        }
                    }
                }
                message.timeZone?.let { put("timeZone", it) }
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
                    is FromPlugin.Compose -> {
                        put("action", "compose")
                        if (message.placed) put("placed", true)
                    }
                    is FromPlugin.Reveal -> {
                        put("action", "reveal")
                        put("thread", message.thread)
                    }
                    is FromPlugin.ChatSent -> {
                        put("action", "chatSent")
                        put("thread", message.thread)
                    }
                    is FromPlugin.OpenChat -> {
                        put("action", "openChat")
                        put("draft", message.draft)
                    }
                }
            }
            is FromPlugin.AskAccess -> {
                put("type", "askAccess")
                put("noteId", message.noteId)
                put("title", message.title)
                putEntries(message.items)
            }
            is FromPlugin.PagePermissions -> {
                put("type", "pagePermissions")
                put("noteId", message.noteId)
                putEntries(message.items)
            }
            is FromPlugin.SavePageGrant -> {
                put("type", "savePageGrant")
                put("noteId", message.noteId)
                put("grant", message.grant)
            }
            is FromPlugin.Data -> {
                put("type", "data")
                put("id", message.id)
                put("method", message.method)
                put("params", message.params)
            }
            is FromPlugin.PageData -> {
                put("type", "pageData")
                put("noteId", message.noteId)
                put("snapshot", message.snapshot)
                put("bytes", message.bytes)
            }
            is FromPlugin.BaseViewSettings -> {
                put("type", "baseViewSettings")
                put("noteId", message.noteId)
                put("settings", message.settings)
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
                    "compose" -> FromPlugin.Compose(
                        noteId,
                        when (val raw = value["placed"]) {
                            null -> false
                            is JsonPrimitive -> raw.takeIf { !it.isString && it.content == "true" }?.let { true } ?: return null
                            else -> return null
                        },
                    )
                    "reveal" -> FromPlugin.Reveal(noteId, value.string("thread")?.takeIf { it.length <= 80 } ?: return null)
                    "chatSent" -> FromPlugin.ChatSent(noteId, value.string("thread")?.takeIf { it.length <= 80 } ?: return null)
                    "openChat" -> FromPlugin.OpenChat(noteId, value.string("draft")?.takeIf { it.length <= 4000 } ?: return null)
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
            "askAccess" -> FromPlugin.AskAccess(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.string("title") ?: return null,
                value.entries() ?: return null,
            )
            "pagePermissions" -> FromPlugin.PagePermissions(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.entries() ?: return null,
            )
            "savePageGrant" -> FromPlugin.SavePageGrant(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.string("grant")?.takeIf { it.length <= MAX_GRANT_CHARS } ?: return null,
            )
            "data" -> FromPlugin.Data(
                value.id() ?: return null,
                value.string("method")?.takeIf(DATA_METHOD::matches) ?: return null,
                value.string("params")?.takeIf { it.length <= 2000 } ?: return null,
            )
            "pageData" -> FromPlugin.PageData(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.string("snapshot") ?: return null,
                (value["bytes"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull?.takeIf { it >= 0 } ?: return null,
            )
            "baseViewSettings" -> FromPlugin.BaseViewSettings(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                (value["settings"] as? JsonObject)?.takeIf { it.size <= 50 } ?: return null,
            )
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
                            when (val raw = item["settings"]) {
                                null -> emptyMap()
                                is JsonObject -> pluginSettings(raw) ?: return null
                                else -> return null
                            },
                        )
                    },
                    when (val zone = value["timeZone"]) {
                        null -> null
                        else -> (zone as? JsonPrimitive)?.takeIf { it.isString && it.content.length <= 64 }?.content ?: return null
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
            "view" -> ToPlugin.View(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.string("view")?.takeIf { VIEW.matches(it) } ?: return null,
            )
            "pageGrant" -> ToPlugin.PageGrant(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                when (val raw = value["grant"]) {
                    is JsonNull -> null
                    is JsonPrimitive -> raw.takeIf { it.isString && it.content.length <= MAX_GRANT_CHARS }?.content ?: return null
                    else -> return null
                },
            )
            "accessAnswer" -> ToPlugin.AccessAnswer(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                (value["allow"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null,
            )
            "pagePermissions" -> ToPlugin.PagePermissions(value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null)
            "setPagePermissions" -> ToPlugin.SetPagePermissions(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.strings("on", 40) { it.length <= 300 } ?: return null,
            )
            "dataReply" -> ToPlugin.DataReply(
                value.id() ?: return null,
                when (val raw = value["result"]) {
                    is JsonNull -> null
                    is JsonPrimitive -> raw.takeIf { it.isString }?.content ?: return null
                    else -> return null
                },
                when (val raw = value["error"]) {
                    is JsonNull -> null
                    is JsonPrimitive -> raw.takeIf { it.isString && it.content.length <= 500 }?.content ?: return null
                    else -> return null
                },
            )
            "dataChanged" -> ToPlugin.DataChanged
            "pageData" -> ToPlugin.PageData(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                (value["watch"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null,
            )
            "deletePageDataKey" -> ToPlugin.DeletePageDataKey(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.string("key")?.takeIf { it.isNotEmpty() && it.length <= 200 } ?: return null,
                (value["shared"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null,
            )
            "deletePageDataRecord" -> ToPlugin.DeletePageDataRecord(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.string("collection")?.takeIf { it.isNotEmpty() && it.length <= 64 } ?: return null,
                value.string("id")?.takeIf { it.isNotEmpty() && it.length <= 64 } ?: return null,
            )
            "clearPageData" -> ToPlugin.ClearPageData(value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null)
            "baseView" -> ToPlugin.BaseView(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.string("pluginId")?.takeIf(PLUGIN_ID::matches) ?: return null,
                value.string("layout")?.takeIf(LAYOUT::matches) ?: return null,
                when (val raw = value["files"]) {
                    is JsonNull -> null
                    is JsonArray -> raw.takeIf { files(it) } ?: return null
                    else -> return null
                },
                value.layoutState() ?: return null,
            )
            "baseViewState" -> ToPlugin.BaseViewState(
                value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                value.layoutState() ?: return null,
            )
            else -> null
        }
    }

    /** A bundle as the engine page wrote it: each a path and its bytes as base64, within the limits. */
    /** A plugin's settings as the page reads them (API 2): at most 50, each a string or a boolean. */
    private fun pluginSettings(value: JsonObject): Map<String, JsonPrimitive>? {
        if (value.size > 50) return null
        return value.mapValues { (key, raw) ->
            if (key.length > 64 || !SETTING_ID.matches(key)) return null
            val primitive = raw as? JsonPrimitive ?: return null
            when {
                primitive is JsonNull -> return null
                primitive.isString -> primitive.takeIf { it.content.length <= 200 } ?: return null
                primitive.booleanOrNull != null -> primitive
                else -> return null
            }
        }
    }

    private val SETTING_ID = Regex("^[a-z0-9]+(?:-[a-z0-9]+)*$")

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

    private val VIEW = Regex("^[a-z][a-z0-9-]{0,19}$")

    /** A base layout's type, as a manifest names it (`map`). */
    private val LAYOUT = Regex("^[a-z][a-z0-9-]{0,39}$")

    /** Core's `LayoutState`, as far as the page reads it: a view and its rows. */
    private fun JsonObject.layoutState(): JsonObject? =
        (this["state"] as? JsonObject)?.takeIf { it["view"] is JsonObject && it["rows"] is JsonArray }

    private fun JsonObject.id(): Long? =
        (this["id"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toLongOrNull()

    private fun JsonObject.entries(): List<PageAccessEntry>? =
        (this["items"] as? JsonArray)?.takeIf { it.size <= 40 }?.map { entry ->
            val item = entry as? JsonObject ?: return null
            PageAccessEntry(
                item.string("id") ?: return null,
                item.string("label") ?: return null,
                (item["host"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null,
                (item["on"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null,
            )
        }

    private fun JsonObjectBuilder.putEntries(items: List<PageAccessEntry>) =
        putJsonArray("items") {
            for (item in items) {
                addJsonObject {
                    put("id", item.id)
                    put("label", item.label)
                    put("host", item.host)
                    put("on", item.on)
                }
            }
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
