package app.penmoss.engine.bridge

import app.penmoss.engine.api.string
import app.penmoss.engine.api.stringOrNull
import app.penmoss.engine.settings.LineSymbols
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

// FromEditor to and from JSON (BridgeProtocol.encode and decodeFromEditor).
internal fun BridgeProtocol.encodeFromEditor(message: FromEditor): String = buildJsonObject {
    put("v", BRIDGE_VERSION)
    when (message) {
        FromEditor.Ready -> put("type", "ready")
        is FromEditor.Lightbox -> {
            put("type", "lightbox")
            put("open", message.open)
        }
        is FromEditor.Opened -> {
            type("opened", message.noteId)
            put("title", message.title)
            put("compacted", compacted(message.compacted))
            put("compactedPending", compacted(message.compactedPending))
        }
        is FromEditor.Update -> {
            type("update", message.noteId)
            put("update", message.update)
        }
        is FromEditor.Title -> {
            type("title", message.noteId)
            put("title", message.title)
        }
        is FromEditor.Unsupported -> {
            type("unsupported", message.noteId)
            putJsonArray("nodeTypes") { message.nodeTypes.forEach { add(it) } }
        }
        is FromEditor.OpenNote -> {
            type("openNote", message.noteId)
            message.heading?.let { put("heading", it) }
        }
        is FromEditor.Closed -> type("closed", message.noteId)
        is FromEditor.Merged -> {
            type("compacted", message.noteId)
            put("compacted", compacted(message.compacted))
        }
        is FromEditor.State -> {
            type("state", message.noteId)
            putJsonArray("active") { message.active.forEach { add(it.wire) } }
            put("canUndo", message.canUndo)
            put("canRedo", message.canRedo)
            put("canIndent", message.canIndent)
            put("canOutdent", message.canOutdent)
            put("href", message.href?.let(::JsonPrimitive) ?: JsonNull)
            put("menu", message.menu)
            put("inTable", message.inTable)
            put("inCode", message.inCode)
            put("canMoveUp", message.canMoveUp)
            put("canMoveDown", message.canMoveDown)
            put("canTurnInto", message.canTurnInto)
            put("inTitle", message.inTitle)
            putJsonArray("symbols") { message.symbols.forEach { add(it) } }
            put("canSymbol", message.canSymbol)
            putJsonArray("actions") {
                message.actions.forEach { action ->
                    addJsonObject {
                        put("plugin", action.plugin)
                        put("id", action.id)
                        put("title", action.title)
                    }
                }
            }
        }
        is FromEditor.Attachment -> {
            type("attachment", message.noteId)
            put("path", message.path)
            put("size", message.size)
        }
        is FromEditor.NewNote -> {
            type("newNote", message.noteId)
            note(message.note)
        }
        is FromEditor.ConflictCopy -> {
            type("conflictCopy", message.noteId)
            note(message.note)
            putJsonArray("replaces") { message.replaces.forEach { add(it.toString()) } }
            if (message.merged) put("merged", true)
        }
        is FromEditor.CopyFailed -> {
            type("copyFailed", message.noteId)
            put("reason", message.reason.wire)
            putJsonArray("replaces") { message.replaces.forEach { add(it.toString()) } }
        }
        is FromEditor.Notice -> {
            type("notice", message.noteId)
            put("message", message.message)
        }
        is FromEditor.Created -> {
            type("created", message.noteId)
            note(message.note)
        }
        is FromEditor.CreatedPeriodic -> {
            put("type", "createdPeriodic")
            note(message.note)
            put("kind", message.kind.wire)
            put("period", message.period)
            put("date", message.date)
        }
        is FromEditor.PeriodicNav -> {
            type("periodicNav", message.noteId)
            when (val nav = message.nav) {
                null -> put("nav", JsonNull)
                else -> putJsonObject("nav") {
                    put("kind", nav.kind.wire)
                    put("period", nav.period)
                    put("label", nav.label)
                    navTarget("prev", nav.prev)
                    navTarget("next", nav.next)
                    nav.week?.let { navTarget("week", it) } ?: put("week", JsonNull)
                    val days = nav.days
                    if (days == null) {
                        put("days", JsonNull)
                    } else {
                        putJsonArray("days") { days.forEach { day -> addJsonObject { navTargetFields(day) } } }
                    }
                }
            }
        }
        is FromEditor.Tags -> {
            type("tags", message.noteId)
            putJsonArray("tags") { message.tags.forEach { add(it) } }
        }
        is FromEditor.NoteContent -> type("noteContent", message.noteId)
        is FromEditor.BaseEmbed -> {
            type("baseEmbed", message.noteId)
            put("request", message.request)
            message.target?.let { put("target", it) }
            message.yaml?.let { put("yaml", it) }
            message.view?.let { put("view", it) }
        }
        is FromEditor.BaseLayout -> {
            type("baseLayout", message.noteId)
            put("id", message.id)
            put("viewType", message.viewType)
            message.baseId?.let { put("baseId", it) }
            message.state?.let { put("state", it) }
            message.box?.let { box ->
                put(
                    "box",
                    buildJsonObject {
                        put("x", box.x)
                        put("y", box.y)
                        put("width", box.width)
                        put("height", box.height)
                    },
                )
            }
        }
        is FromEditor.BaseLayoutGone -> {
            type("baseLayoutGone", message.noteId)
            put("id", message.id)
        }
        is FromEditor.WatchNote -> {
            type("watchNote", message.noteId)
            put("on", message.on)
        }
        is FromEditor.NoteInfo -> {
            type("noteInfo", message.noteId)
            put("created", message.created?.let(::JsonPrimitive) ?: JsonNull)
            put("kind", message.kind)
            put("period", message.period?.let(::JsonPrimitive) ?: JsonNull)
            putJsonArray("fields") {
                message.fields.forEach { field ->
                    addJsonObject {
                        put("key", field.key)
                        put("value", field.value)
                    }
                }
            }
            putJsonArray("links") { message.links.forEach { add(it) } }
            put("description", message.description?.let(::JsonPrimitive) ?: JsonNull)
            put("descriptionBy", message.descriptionBy?.let(::JsonPrimitive) ?: JsonNull)
            put("ai", message.ai)
            put("descriptionAsks", message.descriptionAsks)
            putJsonArray("properties") {
                message.properties.forEach { property ->
                    addJsonObject {
                        put("name", property.name)
                        put("propertyType", property.type)
                        put("text", property.text)
                        putJsonArray("items") { property.items.forEach { add(it) } }
                        putJsonArray("lossy") { property.lossy.forEach { add(it) } }
                    }
                }
            }
            putJsonArray("footnotes") {
                message.footnotes.forEach { footnote ->
                    addJsonObject {
                        put("number", footnote.number?.let(::JsonPrimitive) ?: JsonNull)
                        put("label", footnote.label?.let(::JsonPrimitive) ?: JsonNull)
                        put("text", footnote.text?.let(::JsonPrimitive) ?: JsonNull)
                    }
                }
            }
        }
        is FromEditor.Text -> {
            type("text", message.noteId)
            put("text", message.text)
            put("headings", message.headings)
            putJsonArray("tags") { message.tags.forEach { add(it) } }
        }
        is FromEditor.OpenTag -> {
            type("openTag", message.noteId)
            put("tag", message.tag)
        }
        is FromEditor.OpenDay -> {
            type("openDay", message.noteId)
            put("day", message.day)
        }
        is FromEditor.Scroll -> {
            type("scroll", message.noteId)
            // 0 and 1 as whole numbers, as the page's JSON writes them.
            when (message.position) {
                0.0 -> put("position", 0)
                1.0 -> put("position", 1)
                else -> put("position", message.position)
            }
        }
        is ParityFromEditor -> EditorParity.encode(this, message)
        is CommentFromEditor -> CommentsBridge.encode(this, message)
        is DrawingFromEditor -> DrawingBridge.encode(this, message)
        is ComposerFromEditor -> ComposerBridge.encode(this, message)
        is FromEditor.Error -> {
            put("type", "error")
            put("noteId", message.noteId?.let(::JsonPrimitive) ?: JsonNull)
            put("message", message.message)
            message.request?.let { put("request", it) }
        }
        is FromEditor.Command -> {
            put("type", "command")
            put("noteId", message.noteId?.let(::JsonPrimitive) ?: JsonNull)
            put("id", message.id)
        }
        is FromEditor.Click -> {
            put("type", "click")
            put("id", message.id)
            message.state?.let { put("state", it) }
        }
        is FromEditor.Usage -> {
            type("usage", message.noteId)
            put("name", message.name)
            put("props", message.props)
        }
    }
}.toString()


/** Reads a message from the page; null for anything malformed or of another version. */
internal fun BridgeProtocol.decodeFromEditorMessage(raw: String): FromEditor? {
    val value = parse(raw) ?: return null
    val type = value.string("type")
    if (type == "ready") return FromEditor.Ready
    if (type == "lightbox") {
        val open = (value["open"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null
        return FromEditor.Lightbox(open)
    }
    if (type == "drawing") return DrawingBridge.decodeShown(value)
    if (type == "createdPeriodic") {
        val note = noteOf(value["note"]) ?: return null
        val kind = PeriodKind.of(value.string("kind")) ?: return null
        val period = value.string("period")?.takeIf(BridgeProtocol.PERIOD_PATTERN::matches) ?: return null
        val date = value.string("date")?.takeIf(BridgeProtocol.DAY_PATTERN::matches) ?: return null
        // The note made is the period asked for: a periodic note's title is its period (T40 P5 review N8).
        if (note.title != period) return null
        return FromEditor.CreatedPeriodic(note, kind, period, date)
    }
    if (type == "error") {
        val message = value.string("message") ?: return null
        val noteId = value["noteId"].let { if (it == null || it is JsonNull) null else value.string("noteId") }
        val request = when (value["request"]) {
            null -> null
            else -> value.string("request")?.takeIf(REQUEST_ID::matches) ?: return null
        }
        return FromEditor.Error(noteId, message, request)
    }
    if (type == "click") {
        // A catalogue id's shape only (`editor.callout.fold`), and on or off when it says.
        val id = value.string("id")?.takeIf(CLICK_ID::matches) ?: return null
        val state = when (value["state"]) {
            null -> null
            else -> value.string("state")?.takeIf { it == "on" || it == "off" } ?: return null
        }
        return FromEditor.Click(id, state)
    }
    if (type == "command") {
        // Only a command's id: what runs is the app's own handler for it, or nothing.
        val id = value.string("id")?.takeIf(COMMAND_ID::matches) ?: return null
        val noteId = when (val raw = value["noteId"]) {
            null, is JsonNull -> null
            else -> raw.stringOrNull?.takeIf(NOTE_ID::matches) ?: return null
        }
        return FromEditor.Command(noteId, id)
    }
    val noteId = value.string("noteId")?.takeIf(NOTE_ID::matches) ?: return null
    return when (type) {
        "opened" -> FromEditor.Opened(
            noteId,
            value.string("title") ?: return null,
            (compactedOf(value["compacted"]) ?: return null).value,
            (compactedOf(value["compactedPending"]) ?: return null).value,
        )
        "update" -> FromEditor.Update(noteId, value.base64("update") ?: return null)
        "title" -> FromEditor.Title(noteId, value.string("title") ?: return null)
        "unsupported" -> FromEditor.Unsupported(noteId, value.strings("nodeTypes") ?: return null)
        "openNote" -> FromEditor.OpenNote(
            noteId,
            when (value["heading"]) {
                null -> null
                else -> value.string("heading")?.takeIf { it.isNotBlank() && it.length <= MAX_HEADING_CHARS }
                    ?: return null
            },
        )
        "closed" -> FromEditor.Closed(noteId)
        "compacted" -> FromEditor.Merged(noteId, compactedOf(value["compacted"])?.value ?: return null)
        "state" -> FromEditor.State(
            noteId,
            value.strings("active")?.map { FormatCommand.of(it) ?: return null } ?: return null,
            canUndo = value.boolean("canUndo") ?: return null,
            canRedo = value.boolean("canRedo") ?: return null,
            canIndent = value.boolean("canIndent") ?: return null,
            canOutdent = value.boolean("canOutdent") ?: return null,
            href = when (val href = value["href"]) {
                null, is JsonNull -> null
                else -> href.stringOrNull ?: return null
            },
            menu = value.boolean("menu") ?: return null,
            inTable = value.boolean("inTable") ?: return null,
            inCode = value.boolean("inCode") ?: return null,
            canMoveUp = value.boolean("canMoveUp") ?: return null,
            canMoveDown = value.boolean("canMoveDown") ?: return null,
            canTurnInto = value.boolean("canTurnInto") ?: return null,
            // Absent from a page before T40 P9: not in the title.
            inTitle = value.boolean("inTitle") ?: false,
            // Absent from a page before T44: no symbols, and none to add.
            symbols = when (val slots = value["symbols"]) {
                null -> emptyList()
                else -> (slots as? JsonArray)?.map { slot ->
                    (slot as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull?.takeIf { it in 0 until LineSymbols.MAX }
                        ?: return null
                } ?: return null
            },
            canSymbol = value.boolean("canSymbol") ?: false,
            // Absent from a page before PEN-367: no plugin actions.
            actions = when (val actions = value["actions"]) {
                null -> emptyList()
                else -> (actions as? JsonArray)?.map { pluginActionOffer(it) ?: return null } ?: return null
            },
        )
        "attachment" -> FromEditor.Attachment(
            noteId,
            value.string("path")?.takeIf(ATTACHMENT_PATH::matches) ?: return null,
            (value["size"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it > 0 } ?: return null,
        )
        "newNote" -> FromEditor.NewNote(noteId, noteOf(value["note"]) ?: return null)
        "conflictCopy" -> FromEditor.ConflictCopy(
            noteId,
            noteOf(value["note"]) ?: return null,
            value.strings("replaces")?.map { it.toLongOrNull() ?: return null }?.takeIf { it.isNotEmpty() } ?: return null,
            merged = when (value["merged"]) {
                null -> false
                else -> value.boolean("merged") ?: return null
            },
        )
        "copyFailed" -> FromEditor.CopyFailed(
            noteId,
            CopyFailure.of(value.string("reason")) ?: return null,
            value.strings("replaces")?.map { it.toLongOrNull() ?: return null }?.takeIf { it.isNotEmpty() } ?: return null,
        )
        "notice" -> FromEditor.Notice(noteId, value.string("message") ?: return null)
        // The note made is the one asked for: never another id for the app to store.
        "created" -> FromEditor.Created(noteId, noteOf(value["note"])?.takeIf { it.id == noteId } ?: return null)
        "periodicNav" -> when (val raw = value["nav"]) {
            null, is JsonNull -> FromEditor.PeriodicNav(noteId, null)
            else -> FromEditor.PeriodicNav(noteId, navDataOf(raw) ?: return null)
        }
        "tags" -> FromEditor.Tags(noteId, value.strings("tags") ?: return null)
        "noteContent" -> FromEditor.NoteContent(noteId)
        "baseEmbed" -> {
            val request = (value["request"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it >= 0 } ?: return null
            val target = value.string("target")
            val yaml = value.string("yaml")
            // One of the two: a file embed names its base, a block holds its YAML.
            if ((target == null) == (yaml == null)) return null
            if ((target?.length ?: 0) > MAX_BASE_TARGET_CHARS || (yaml?.length ?: 0) > MAX_BASE_YAML_CHARS) return null
            FromEditor.BaseEmbed(noteId, request, target, yaml, value.string("view")?.takeIf { it.length <= MAX_BASE_TARGET_CHARS })
        }
        "baseLayout" -> {
            val id = layoutId(value) ?: return null
            val viewType = value.string("viewType")?.takeIf { it.isNotEmpty() && it.length <= MAX_BASE_TARGET_CHARS } ?: return null
            val baseId = when (value["baseId"]) {
                null -> null
                else -> value.string("baseId")?.takeIf(NOTE_ID::matches) ?: return null
            }
            val state = when (val raw = value["state"]) {
                null -> null
                else -> raw as? JsonObject ?: return null
            }
            val box = when (val raw = value["box"]) {
                null -> null
                else -> layoutBoxOf(raw) ?: return null
            }
            FromEditor.BaseLayout(noteId, id, viewType, baseId, state, box)
        }
        "baseLayoutGone" -> FromEditor.BaseLayoutGone(noteId, layoutId(value) ?: return null)
        "watchNote" -> FromEditor.WatchNote(noteId, value.boolean("on") ?: return null)
        "noteInfo" -> FromEditor.NoteInfo(
            noteId,
            created = (nullableString(value, "created") ?: return null).value,
            kind = value.string("kind")?.takeIf { it.isNotEmpty() } ?: return null,
            period = (nullableString(value, "period") ?: return null).value,
            fields = (value["fields"] as? JsonArray)?.map { entry ->
                val item = entry as? JsonObject ?: return null
                InfoField(item.string("key") ?: return null, item.string("value") ?: return null)
            } ?: return null,
            links = value.strings("links")
                ?.takeIf { links -> links.size <= MAX_REPORTED_LINKS && links.all(NOTE_ID::matches) }
                ?: return null,
            description = value.string("description")?.take(MAX_DESCRIPTION_CHARS),
            descriptionBy = value.string("descriptionBy")?.takeIf { it == "ai" || it == "hand" },
            ai = value.string("ai")?.takeIf { it in AI_SETTINGS } ?: "inherit",
            descriptionAsks = value.boolean("descriptionAsks") == true,
            properties = (value["properties"] as? JsonArray)?.mapNotNull(::infoProperty).orEmpty(),
            // A list the app can't read whole shows none: an index into it would go astray.
            footnotes = (value["footnotes"] as? JsonArray)
                ?.takeIf { it.size <= MAX_REPORTED_FOOTNOTES }
                ?.map(::infoFootnote)
                ?.takeIf { list -> null !in list }
                ?.filterNotNull()
                .orEmpty(),
        )
        "text" -> FromEditor.Text(
            noteId,
            value.string("text") ?: return null,
            value.string("headings") ?: "",
            // Canonical tags only, as the page's own rules write them.
            (value.strings("tags") ?: emptyList()).filter { it.length <= MAX_TAG_CHARS && app.penmoss.engine.notes.Tags.normalise(it) == it },
        )
        // Only a canonical tag, as the page's own rules write it (A361's limit too).
        "openTag" -> FromEditor.OpenTag(
            noteId,
            value.string("tag")?.takeIf { it.length <= MAX_TAG_CHARS && app.penmoss.engine.notes.Tags.normalise(it) == it } ?: return null,
        )
        // A real calendar day, `2026-12-18` (PEN-367).
        "openDay" -> FromEditor.OpenDay(
            noteId,
            value.string("day")?.takeIf { DAY.matches(it) && runCatching { java.time.LocalDate.parse(it) }.isSuccess } ?: return null,
        )
        // One of NoteUsage's names, with an object of props that names no note or folder.
        "usage" -> FromEditor.Usage(
            noteId,
            value.string("name")?.takeIf { it in USAGE_NAMES } ?: return null,
            (value["props"] as? JsonObject)?.takeIf { "note" !in it && "folder" !in it } ?: return null,
        )
        // A number from 0 to 1 in whole hundredths, never a string or a boolean.
        "scroll" -> FromEditor.Scroll(
            noteId,
            (value["position"] as? JsonPrimitive)?.takeUnless { it.isString || it.booleanOrNull != null }?.doubleOrNull
                ?.takeIf { it.isFinite() && it in 0.0..1.0 && kotlin.math.abs(it * 100 - kotlin.math.round(it * 100)) < 1e-9 }
                ?: return null,
        )
        else -> EditorParity.decodeFromEditor(type, noteId, value)
            ?: CommentsBridge.decodeFromEditor(type, noteId, value)
            ?: DrawingBridge.decodeFromEditor(type, noteId, value)
            ?: ComposerBridge.decodeFromEditor(type, noteId, value)
    }
}

/** A string-or-null field: a [Field] of null for JSON null; null when missing or not a string. */
private fun nullableString(value: JsonObject, key: String): Field<String?>? =
    when (val raw = value[key]) {
        null -> null
        is JsonNull -> Field(null)
        else -> (raw as? JsonPrimitive)?.takeIf { it.isString }?.let { Field(it.content) }
    }

/** A plugin action the page offers: ids as a manifest allows them, a title the menu can show. */
private fun pluginActionOffer(element: JsonElement): PluginActionOffer? {
    val value = element as? JsonObject ?: return null
    return PluginActionOffer(
        value.string("plugin")?.takeIf(PLUGIN_ID::matches) ?: return null,
        value.string("id")?.takeIf(ACTION_ID::matches) ?: return null,
        value.string("title")?.takeIf { it.isNotBlank() && it.length <= MAX_ACTION_TITLE } ?: return null,
    )
}

private val DAY = Regex("^\\d{4}-\\d{2}-\\d{2}$")
private val PLUGIN_ID = Regex("^[a-z0-9][a-z0-9.-]{0,99}$")
private val ACTION_ID = Regex("^[a-z0-9]+(?:-[a-z0-9]+)*$")
private const val MAX_ACTION_TITLE = 200

private fun navTargetOf(element: JsonElement?): FromEditor.NavTarget? {
    val item = element as? JsonObject ?: return null
    return FromEditor.NavTarget(
        item.string("date")?.takeIf(BridgeProtocol.DAY_PATTERN::matches) ?: return null,
        item.string("label")?.takeIf { it.isNotEmpty() } ?: return null,
        item.string("full")?.takeIf { it.isNotEmpty() } ?: return null,
        item.string("period")?.takeIf(BridgeProtocol.PERIOD_PATTERN::matches) ?: return null,
    )
}

private fun navDataOf(element: JsonElement?): FromEditor.PeriodicNavData? {
    if (element == null || element is JsonNull) return null
    val item = element as? JsonObject ?: return null
    val kind = PeriodKind.of(item.string("kind")) ?: return null
    return FromEditor.PeriodicNavData(
        kind,
        item.string("period")?.takeIf(BridgeProtocol.PERIOD_PATTERN::matches) ?: return null,
        item.string("label")?.takeIf { it.isNotEmpty() } ?: return null,
        navTargetOf(item["prev"]) ?: return null,
        navTargetOf(item["next"]) ?: return null,
        navTargetOf(item["week"]?.takeIf { it !is JsonNull }),
        (item["days"] as? JsonArray)
            ?.map { navTargetOf(it) ?: return null }
            ?.takeIf { it.isNotEmpty() },
    )
}

/** A footnote of `noteInfo` (PEN-362), or null when it isn't one the page writes. */
private fun infoFootnote(entry: JsonElement): InfoFootnote? {
    val item = entry as? JsonObject ?: return null
    val number = (item["number"] ?: return null).let { value ->
        if (value is JsonNull) null else (value as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull?.takeIf { it >= 1 } ?: return null
    }
    val label = (nullableString(item, "label") ?: return null).value
        ?.takeIf { it.isNotEmpty() && it.length <= BridgeProtocol.MAX_FOOTNOTE_LABEL }
    if (label == null && item["label"] !is JsonNull) return null
    val text = (nullableString(item, "text") ?: return null).value
        ?.takeIf { it.length <= BridgeProtocol.MAX_FOOTNOTE_TEXT }
    if (text == null && item["text"] !is JsonNull) return null
    return InfoFootnote(number, label, text)
}

/** A property of `noteInfo` (PEN-208 T3); one the app can't read is left out, never guessed. */
private fun infoProperty(entry: JsonElement): InfoProperty? {
    val item = entry as? JsonObject ?: return null
    val type = item.string("propertyType")?.takeIf { it in PropertiesCore.TYPE_NAMES } ?: return null
    return InfoProperty(
        name = item.string("name")?.takeIf(::isPropertyName) ?: return null,
        type = type,
        text = item.string("text") ?: return null,
        items = item.strings("items") ?: return null,
        lossy = item.strings("lossy")?.filter { it in PropertiesCore.TYPES } ?: return null,
    )
}

/** The longest base name or view an embed names (PEN-375). */
internal const val MAX_BASE_TARGET_CHARS = 1000

/** The longest ```base block the page asks about (PEN-375). */
internal const val MAX_BASE_YAML_CHARS = 100_000

/** A layout's id (PEN-375 B6): a whole number the page counts up from 1. */
private fun layoutId(value: JsonObject): Long? =
    (value["id"] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it >= 0 }

/** A layout's box (PEN-375 B6): four whole numbers of CSS pixels, none of the sizes below 0. */
private fun layoutBoxOf(raw: kotlinx.serialization.json.JsonElement): LayoutBox? {
    val box = raw as? JsonObject ?: return null
    fun int(name: String): Int? =
        (box[name] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it in -1_000_000L..1_000_000L }?.toInt()
    val width = int("width")?.takeIf { it >= 0 } ?: return null
    val height = int("height")?.takeIf { it >= 0 } ?: return null
    return LayoutBox(int("x") ?: return null, int("y") ?: return null, width, height)
}
