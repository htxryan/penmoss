package app.penmoss.engine.bridge

import app.penmoss.engine.api.string
import app.penmoss.engine.api.stringOrNull
import app.penmoss.engine.search.SearchNavCore
import app.penmoss.engine.settings.FontSettings
import app.penmoss.engine.settings.LineSymbols
import app.penmoss.engine.settings.SettingKeys
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

// ToEditor to and from JSON (BridgeProtocol.encode and decodeToEditor).
internal fun BridgeProtocol.encodeToEditor(message: ToEditor): String = buildJsonObject {
    put("v", BRIDGE_VERSION)
    when (message) {
        is ToEditor.Open -> {
            type("open", message.noteId)
            putJsonArray("synced") { stored(message.synced) }
            putJsonArray("pending") { stored(message.pending) }
            put("editable", message.editable)
        }
        is ToEditor.Remote -> {
            type("remote", message.noteId)
            put("update", message.update)
        }
        is ToEditor.Flush -> type("flush", message.noteId)
        is ToEditor.Close -> type("close", message.noteId)
        is ToEditor.Compact -> {
            type("compact", message.noteId)
            putJsonArray("updates") { stored(message.updates) }
        }
        is ToEditor.Format -> {
            type("format", message.noteId)
            put("command", message.command.wire)
            message.href?.let { put("href", it) }
        }
        is ToEditor.Dismiss -> type("dismiss", message.noteId)
        is ToEditor.Focus -> type("focus", message.noteId)
        is ToEditor.FocusTitle -> type("focusTitle", message.noteId)
        is ToEditor.InsertImages -> {
            type("insertImages", message.noteId)
            putJsonArray("paths") { message.paths.forEach { add(it) } }
        }
        is ToEditor.CopyConflicts -> {
            type("copyConflicts", message.noteId)
            putJsonArray("base") { stored(message.base) }
            putJsonArray("edits") { stored(message.edits) }
            message.into?.let { into ->
                putJsonObject("into") {
                    put("noteId", into.noteId)
                    putJsonArray("updates") { stored(into.updates) }
                }
            }
        }
        is ToEditor.AttachmentStored -> {
            type("attachmentStored", message.noteId)
            put("path", message.path)
            put("ok", message.ok)
        }
        is ToEditor.Theme -> {
            put("type", "theme")
            put("theme", message.theme)
            put("variant", message.variant)
        }
        is ToEditor.Width -> {
            put("type", "width")
            put("full", message.full)
        }
        is ToEditor.UnderTitle -> {
            put("type", "underTitle")
            put("description", message.description)
        }
        is ToEditor.Fonts -> {
            put("type", "fonts")
            put("interface", message.interfaceFont)
            put("note", message.noteFont)
            put("noteSize", message.noteSize)
        }
        is ToEditor.Ime -> {
            put("type", "ime")
            put("visible", message.visible)
        }
        is ToEditor.Preview -> put("type", "preview")
        is ToEditor.CloseLightbox -> put("type", "closeLightbox")
        is ToEditor.Directory -> {
            put("type", "directory")
            putJsonArray("notes") {
                for (entry in message.notes) {
                    addJsonObject {
                        put("id", entry.id)
                        put("title", entry.title)
                        entry.folder?.let { put("folder", it) }
                        entry.key?.let { put("key", it) }
                        if (entry.aliases.isNotEmpty()) putJsonArray("aliases") { entry.aliases.forEach { add(it) } }
                    }
                }
            }
            if (message.bases.isNotEmpty()) {
                putJsonArray("bases") {
                    for (base in message.bases) {
                        addJsonObject {
                            put("id", base.id)
                            put("title", base.title)
                            base.path?.let { put("path", it) }
                        }
                    }
                }
            }
        }
        is ToEditor.Create -> {
            type("create", message.noteId)
        }
        is ToEditor.CreatePeriodic -> {
            put("type", "createPeriodic")
            put("kind", message.kind.wire)
            put("day", message.day?.let(::JsonPrimitive) ?: JsonNull)
            put("at", message.at)
            put("timeZone", message.timeZone)
            put("template", message.template)
            message.request?.let { put("request", it) }
        }
        is ToEditor.Keys -> {
            put("type", "keys")
            putJsonObject("bindings") {
                message.bindings.forEach { (id, keys) -> putJsonArray(id) { keys.forEach { add(it) } } }
            }
            putJsonArray("app") { message.app.forEach { add(it) } }
        }
        is ToEditor.PeriodicNav -> type("periodicNav", message.noteId)
        is ToEditor.SetTag -> {
            type("setTag", message.noteId)
            put("tag", message.tag)
            put("on", message.on)
        }
        is ToEditor.SetDescription -> {
            type("setDescription", message.noteId)
            put("text", message.text)
        }
        is ToEditor.SetAiDescription -> {
            type("setAiDescription", message.noteId)
            put("value", message.value)
        }
        is ToEditor.AnswerDescription -> {
            type("answerDescription", message.noteId)
            put("answer", message.answer)
        }
        is ToEditor.SetProperty -> {
            type("setProperty", message.noteId)
            put("name", message.name)
            put("propertyType", message.propertyType)
            put("input", message.input)
            putJsonArray("items") { message.items.forEach { add(it) } }
        }
        is ToEditor.RenameProperty -> {
            type("renameProperty", message.noteId)
            put("from", message.from)
            put("to", message.to)
        }
        is ToEditor.RetypeProperty -> {
            type("retypeProperty", message.noteId)
            put("name", message.name)
            put("propertyType", message.propertyType)
        }
        is ToEditor.RemoveProperty -> {
            type("removeProperty", message.noteId)
            put("name", message.name)
        }
        is ToEditor.NoteContent -> {
            type("noteContent", message.noteId)
            put("state", message.state.wire)
            putJsonArray("updates") { stored(message.updates) }
        }
        is ToEditor.NoteChanged -> type("noteChanged", message.noteId)
        is ToEditor.BaseEmbed -> {
            type("baseEmbed", message.noteId)
            put("request", message.request)
            put("embed", message.embed)
        }
        is ToEditor.BasesChanged -> type("basesChanged", message.noteId)
        is ToEditor.BaseLayoutFailed -> {
            type("baseLayoutFailed", message.noteId)
            put("id", message.id)
            put("why", message.why)
        }
        is ToEditor.ShowHeading -> {
            type("showHeading", message.noteId)
            put("heading", message.heading)
        }
        is ToEditor.ShowFootnote -> {
            type("showFootnote", message.noteId)
            put("index", message.index)
        }
        is ToEditor.Symbols -> {
            put("type", "symbols")
            put("symbols", LineSymbols.toJson(message.symbols))
        }
        is ToEditor.Symbol -> {
            type("symbol", message.noteId)
            put("index", message.index)
        }
        is ParityToEditor -> EditorParity.encode(this, message)
        is CommentToEditor -> CommentsBridge.encode(this, message)
        is DrawingToEditor -> DrawingBridge.encode(this, message)
        is ComposerToEditor -> ComposerBridge.encode(this, message)
    }
}.toString()


/** Reads a message to the page (the page's own parser is in TypeScript; this is for tests and logs). */
internal fun BridgeProtocol.decodeToEditorMessage(raw: String): ToEditor? {
    val value = parse(raw) ?: return null
    when (value.string("type")) {
        "theme" -> {
            val theme = value["theme"] as? JsonObject ?: return null
            val variant = value.string("variant")?.takeIf { it == "light" || it == "dark" } ?: return null
            return ToEditor.Theme(theme, variant)
        }
        "underTitle" -> {
            val description = (value["description"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null
            return ToEditor.UnderTitle(description)
        }
        "width" -> {
            val full = (value["full"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null
            return ToEditor.Width(full)
        }
        "fonts" -> {
            val fonts = listOf(SettingKeys.INTERFACE_FONT to "interface", SettingKeys.NOTE_FONT to "note", SettingKeys.NOTE_FONT_SIZE to "noteSize")
            for ((key, field) in fonts) if (value[field] == null || value[field] is JsonNull || FontSettings.problem(key, value[field]) != null) return null
            return ToEditor.Fonts(value.string("interface")!!, value.string("note")!!, FontSettings.sizeOf(value["noteSize"]))
        }
        "symbols" -> return ToEditor.Symbols(LineSymbols.read(value["symbols"]) ?: return null)
        "ime" -> {
            val visible = (value["visible"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null
            return ToEditor.Ime(visible)
        }
        "preview" -> return ToEditor.Preview
        "closeLightbox" -> return ToEditor.CloseLightbox
        "drawing" -> return DrawingBridge.decodeFinish(value)
        "createPeriodic" -> {
            val kind = PeriodKind.of(value.string("kind")) ?: return null
            val day = when (val raw = value["day"]) {
                null, is JsonNull -> null
                else -> raw.stringOrNull?.takeIf(DAY_PATTERN::matches)
                    ?: return null
            }
            val at = (value["at"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it >= 0 }
                ?: return null
            val timeZone = value.string("timeZone")?.takeIf { it.isNotEmpty() && it.length <= 256 } ?: return null
            val template = value.string("template") ?: return null
            val request = when (value["request"]) {
                null -> null
                else -> value.string("request")?.takeIf(REQUEST_ID::matches) ?: return null
            }
            return ToEditor.CreatePeriodic(kind, day, at, timeZone, template, request)
        }
        "keys" -> {
            val bindings = (value["bindings"] as? JsonObject)?.mapValues { (id, keys) ->
                if (!COMMAND_ID.matches(id)) return null
                (keys as? JsonArray)?.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: return null }
                    ?: return null
            } ?: return null
            val app = value.strings("app")?.takeIf { ids -> ids.all(COMMAND_ID::matches) } ?: return null
            return ToEditor.Keys(bindings, app)
        }
        "directory" -> {
            val notes = (value["notes"] as? JsonArray)?.map { entry ->
                val item = entry as? JsonObject ?: return null
                val folder = item["folder"]
                val key = item["key"]
                val aliases = item["aliases"]
                DirectoryEntry(
                    item.string("id")?.takeIf(NOTE_ID::matches) ?: return null,
                    item.string("title") ?: return null,
                    if (folder == null) null else item.string("folder") ?: return null,
                    if (key == null) null else item.string("key")?.takeIf { it.length <= 32 } ?: return null,
                    if (aliases == null) {
                        emptyList()
                    } else {
                        item.strings("aliases")?.takeIf { it.size <= SearchNavCore.MAX_ALIASES } ?: return null
                    },
                )
            } ?: return null
            val bases = when (val raw = value["bases"]) {
                null -> emptyList()
                else -> (raw as? JsonArray)?.map { entry ->
                    val item = entry as? JsonObject ?: return null
                    val path = item["path"]
                    BaseDirectoryEntry(
                        item.string("id")?.takeIf(NOTE_ID::matches) ?: return null,
                        item.string("title") ?: return null,
                        if (path == null) null else item.string("path") ?: return null,
                    )
                } ?: return null
            }
            return ToEditor.Directory(notes, bases)
        }
    }
    val noteId = value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null
    return when (value.string("type")) {
        "open" -> ToEditor.Open(
            noteId,
            storedOf(value["synced"]) ?: return null,
            storedOf(value["pending"]) ?: return null,
            value.boolean("editable") ?: return null,
        )
        "remote" -> ToEditor.Remote(noteId, value.base64("update") ?: return null)
        "flush" -> ToEditor.Flush(noteId)
        "close" -> ToEditor.Close(noteId)
        "compact" -> ToEditor.Compact(noteId, storedOf(value["updates"]) ?: return null)
        "format" -> {
            val command = FormatCommand.of(value.string("command")) ?: return null
            val href = value["href"]
            when {
                command == FormatCommand.LINK -> ToEditor.Format(noteId, command, value.string("href") ?: return null)
                href != null -> null
                else -> ToEditor.Format(noteId, command)
            }
        }
        "dismiss" -> ToEditor.Dismiss(noteId)
        "focus" -> ToEditor.Focus(noteId)
        "focusTitle" -> ToEditor.FocusTitle(noteId)
        "insertImages" -> ToEditor.InsertImages(
            noteId,
            value.strings("paths")?.takeIf { paths -> paths.isNotEmpty() && paths.all(ATTACHMENT_PATH::matches) }
                ?: return null,
        )
        "copyConflicts" -> ToEditor.CopyConflicts(
            noteId,
            storedOf(value["base"]) ?: return null,
            storedOf(value["edits"])?.takeIf { it.isNotEmpty() } ?: return null,
            when (val into = value["into"]) {
                null -> null
                is JsonObject -> CopyInto(
                    into.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null,
                    storedOf(into["updates"]) ?: return null,
                )
                else -> return null
            },
        )
        "attachmentStored" -> ToEditor.AttachmentStored(
            noteId,
            value.string("path")?.takeIf(ATTACHMENT_PATH::matches) ?: return null,
            value.boolean("ok") ?: return null,
        )
        "create" -> ToEditor.Create(noteId)
        "periodicNav" -> ToEditor.PeriodicNav(noteId)
        "setTag" -> ToEditor.SetTag(
            noteId,
            value.string("tag")?.takeIf { it.isNotBlank() && it.length <= MAX_TAG_CHARS } ?: return null,
            value.boolean("on") ?: return null,
        )
        "setDescription" -> ToEditor.SetDescription(noteId, value.string("text")?.takeIf { it.length <= MAX_DESCRIPTION_CHARS } ?: return null)
        "setAiDescription" -> ToEditor.SetAiDescription(noteId, value.string("value")?.takeIf { it in AI_SETTINGS } ?: return null)
        "answerDescription" -> ToEditor.AnswerDescription(noteId, value.string("answer")?.takeIf { it == "keep" || it == "update" } ?: return null)
        "setProperty" -> {
            val items = value["items"] as? JsonArray ?: return null
            if (items.size > PropertiesCore.COUNT_MAX) return null
            ToEditor.SetProperty(
                noteId,
                value.string("name")?.takeIf(::isPropertyName) ?: return null,
                value.string("propertyType")?.takeIf { it in PropertiesCore.TYPES } ?: return null,
                value.string("input")?.takeIf { it.length <= PropertiesCore.VALUE_MAX } ?: return null,
                items.map { item -> item.stringOrNull?.takeIf { it.length <= PropertiesCore.VALUE_MAX } ?: return null },
            )
        }
        "renameProperty" -> ToEditor.RenameProperty(
            noteId,
            value.string("from")?.takeIf(::isPropertyName) ?: return null,
            value.string("to")?.takeIf(::isPropertyName) ?: return null,
        )
        "retypeProperty" -> ToEditor.RetypeProperty(
            noteId,
            value.string("name")?.takeIf(::isPropertyName) ?: return null,
            value.string("propertyType")?.takeIf { it in PropertiesCore.TYPES } ?: return null,
        )
        "removeProperty" -> ToEditor.RemoveProperty(noteId, value.string("name")?.takeIf(::isPropertyName) ?: return null)
        "noteContent" -> {
            val state = ContentState.of(value.string("state")) ?: return null
            val updates = storedOf(value["updates"]) ?: return null
            if (state != ContentState.OK && updates.isNotEmpty()) return null
            ToEditor.NoteContent(noteId, state, updates)
        }
        "noteChanged" -> ToEditor.NoteChanged(noteId)
        "baseEmbed" -> {
            val request = (value["request"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it >= 0 } ?: return null
            val embed = value["embed"] as? JsonObject ?: return null
            if (embed.string("kind") !in BASE_EMBED_KINDS) return null
            ToEditor.BaseEmbed(noteId, request, embed)
        }
        "basesChanged" -> ToEditor.BasesChanged(noteId)
        "baseLayoutFailed" -> ToEditor.BaseLayoutFailed(
            noteId,
            (value["id"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it >= 0 } ?: return null,
            value.string("why")?.takeIf { it.length <= MAX_HEADING_CHARS } ?: return null,
        )
        "showHeading" -> ToEditor.ShowHeading(
            noteId,
            value.string("heading")?.takeIf { it.isNotBlank() && it.length <= MAX_HEADING_CHARS } ?: return null,
        )
        "showFootnote" -> ToEditor.ShowFootnote(
            noteId,
            (value["index"] as? JsonPrimitive)?.takeIf { !it.isString }?.contentOrNull
                ?.toIntOrNull()?.takeIf { it in 0 until MAX_REPORTED_FOOTNOTES } ?: return null,
        )
        "symbol" -> ToEditor.Symbol(
            noteId,
            (value["index"] as? JsonPrimitive)?.takeIf { !it.isString }?.contentOrNull
                ?.toIntOrNull()?.takeIf { it in 0 until LineSymbols.MAX } ?: return null,
        )
        else -> EditorParity.decodeToEditor(value.string("type"), noteId, value)
            ?: CommentsBridge.decodeToEditor(value.string("type"), noteId, value)
            ?: DrawingBridge.decodeToEditor(value.string("type"), noteId, value)
            ?: ComposerBridge.decodeToEditor(value.string("type"), noteId, value)
    }
}

/** What a base embed can be (core's `BaseEmbed`, PEN-375). */
private val BASE_EMBED_KINDS = setOf("missing", "invalid", "no-view", "ok")
