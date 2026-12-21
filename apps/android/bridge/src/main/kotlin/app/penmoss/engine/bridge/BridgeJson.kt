package app.penmoss.engine.bridge

import app.penmoss.engine.api.string
import app.penmoss.engine.sync.StoredUpdate
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonArrayBuilder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

// The JSON helpers both codecs use.
internal fun parse(raw: String): JsonObject? {
    val value = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(raw) }.getOrNull() as? JsonObject
        ?: return null
    val version = (value["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
    return value.takeIf { version == BRIDGE_VERSION }
}

internal fun JsonObjectBuilder.type(type: String, noteId: String) {
    put("type", type)
    put("noteId", noteId)
}

internal fun JsonObjectBuilder.note(note: PageNote) {
    putJsonObject("note") {
        put("id", note.id)
        put("title", note.title)
        put("update", note.update)
    }
}

internal fun JsonObjectBuilder.navTargetFields(target: FromEditor.NavTarget) {
    put("date", target.date)
    put("label", target.label)
    put("full", target.full)
    put("period", target.period)
}

internal fun JsonObjectBuilder.navTarget(key: String, target: FromEditor.NavTarget) {
    putJsonObject(key) { navTargetFields(target) }
}

internal fun JsonObject.base64(key: String): String? = string(key)?.takeIf(BridgeProtocol.BASE64::matches)

internal fun JsonObject.boolean(key: String): Boolean? =
    (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

internal fun JsonObject.strings(key: String): List<String>? =
    (this[key] as? JsonArray)?.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull ?: return null }

internal fun JsonArrayBuilder.stored(updates: List<StoredUpdate>) {
    for (stored in updates) {
        addJsonObject {
            put("id", stored.id.toString())
            put("update", stored.update)
        }
    }
}

internal fun storedOf(element: JsonElement?): List<StoredUpdate>? {
    val array = element as? JsonArray ?: return null
    return array.map { entry ->
        val item = entry as? JsonObject ?: return null
        val id = item.string("id")?.toLongOrNull() ?: return null
        val update = item.base64("update") ?: return null
        StoredUpdate(id, update)
    }
}

internal fun noteOf(element: JsonElement?): PageNote? {
    val item = element as? JsonObject ?: return null
    return PageNote(
        item.string("id")?.takeIf(BridgeProtocol.NOTE_ID::matches) ?: return null,
        item.string("title") ?: return null,
        item.base64("update") ?: return null,
    )
}

internal fun compacted(value: Compacted?): JsonElement = value?.let {
    buildJsonObject {
        putJsonArray("replaces") { it.replaces.forEach { id -> add(id.toString()) } }
        put("update", it.update)
    }
} ?: JsonNull

/** A field that may hold null; the field itself being null means it was malformed or missing. */
internal class Field<T>(val value: T)

internal fun compactedOf(element: JsonElement?): Field<Compacted?>? {
    if (element is JsonNull) return Field(null)
    val item = element as? JsonObject ?: return null
    val replaces = item.strings("replaces")?.map { it.toLongOrNull() ?: return null } ?: return null
    val update = item.base64("update") ?: return null
    return Field(Compacted(replaces, update))
}
