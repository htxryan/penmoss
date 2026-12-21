package app.penmoss.engine.bridge

import app.penmoss.engine.api.string
import app.penmoss.engine.notes.Tags
import app.penmoss.engine.sync.StoredUpdate
import java.time.LocalDate
import java.time.format.DateTimeParseException
import kotlin.math.abs
import kotlin.math.round
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonArrayBuilder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/** A field that may hold null; the [Field] itself being null means it was malformed or missing. */
internal class Field<T>(val value: T)

internal fun parseVersioned(raw: String, expectedVersion: Int): JsonObject? {
    val value = runCatching { Json.parseToJsonElement(raw) }.getOrNull() as? JsonObject ?: return null
    val version = (value["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
    return value.takeIf { version == expectedVersion }
}

internal fun JsonElement?.asStr(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

internal fun JsonElement?.asBool(): Boolean? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

internal fun JsonElement?.asInt(): Int? =
    (this as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull?.takeIf { it in Int.MIN_VALUE..Int.MAX_VALUE }?.toInt()

internal fun JsonElement?.asLong(): Long? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull

internal fun JsonElement?.asDouble(): Double? =
    (this as? JsonPrimitive)?.takeUnless { it.isString || it.booleanOrNull != null }?.doubleOrNull?.takeIf { it.isFinite() }

internal fun JsonObject.reqStr(key: String): String? = string(key)

internal fun JsonObject.nullableStr(key: String): Field<String?>? = when (val raw = this[key]) {
    null -> null
    is JsonNull -> Field(null)
    else -> raw.asStr()?.let { Field(it) }
}

internal fun JsonObject.nullableOrAbsentStr(key: String): Field<String?>? = when (val raw = this[key]) {
    null, is JsonNull -> Field(null)
    else -> raw.asStr()?.let { Field(it) }
}

internal fun JsonObject.optStr(key: String): Field<String?>? = when (val raw = this[key]) {
    null -> Field(null)
    else -> raw.asStr()?.let { Field(it) }
}

internal fun JsonObject.reqBool(key: String): Boolean? = this[key].asBool()

internal fun JsonObject.optBool(key: String): Field<Boolean?>? = when (val raw = this[key]) {
    null -> Field(null)
    else -> raw.asBool()?.let { Field(it) }
}

internal fun JsonObject.reqInt(key: String): Int? = this[key].asInt()

internal fun JsonObject.reqLong(key: String): Long? = this[key].asLong()

internal fun JsonObject.reqDouble(key: String): Double? = this[key].asDouble()

internal fun JsonArrayBuilder.putStoredUpdates(updates: List<StoredUpdate>) {
    for (stored in updates) {
        addJsonObject {
            put("id", stored.id.toString())
            put("update", stored.update)
        }
    }
}

internal fun decodeStoredUpdates(element: JsonElement?): List<StoredUpdate>? {
    val array = element as? JsonArray ?: return null
    return array.map { entry ->
        val item = entry as? JsonObject ?: return null
        val id = item.reqStr("id")?.toLongOrNull() ?: return null
        val update = item.reqStr("update")?.takeIf(BridgePatterns.BASE64::matches) ?: return null
        StoredUpdate(id, update)
    }
}

internal fun JsonObjectBuilder.putScrollPosition(key: String, position: Double) {
    when (position) {
        0.0 -> put(key, 0)
        1.0 -> put(key, 1)
        else -> put(key, position)
    }
}

internal fun isHundredths(value: Double): Boolean = abs(value * 100 - round(value * 100)) < 1e-9

internal fun isValidIsoDate(value: String): Boolean {
    if (!BridgePatterns.DAY_PATTERN.matches(value)) return false
    return try {
        LocalDate.parse(value)
        true
    } catch (_: DateTimeParseException) {
        false
    }
}

internal fun isHttpUrl(value: String): Boolean =
    value.startsWith("https://", ignoreCase = true) || value.startsWith("http://", ignoreCase = true)

internal fun isCanonicalTag(value: String): Boolean =
    value.length <= BridgeProtocol.MAX_TAG_CHARS && Tags.normalise(value) == value

internal fun isBundleFiles(value: JsonArray): Boolean {
    if (value.size > BridgePatterns.MAX_FILES) return false
    var size = 0L
    for (entry in value) {
        val pair = entry as? JsonArray ?: return false
        if (pair.size != 2) return false
        val path = pair[0].asStr() ?: return false
        val data = pair[1].asStr() ?: return false
        if (path.length > 500) return false
        size += data.length
        if (size > BridgePatterns.MAX_BUNDLE_CHARS) return false
    }
    return true
}

internal fun bundleFilesSize(value: JsonArray): Long {
    var size = 0L
    for (entry in value) {
        val pair = entry as? JsonArray ?: continue
        val data = pair.getOrNull(1).asStr() ?: continue
        size += data.length
    }
    return size
}

internal fun decodePluginSettings(value: JsonObject): Map<String, JsonPrimitive>? {
    if (value.size > 50) return null
    return value.mapValues { (key, raw) ->
        if (key.length > 64 || !BridgePatterns.SETTING_ID.matches(key)) return null
        val primitive = raw as? JsonPrimitive ?: return null
        when {
            primitive is JsonNull -> return null
            primitive.isString -> primitive.takeIf { it.content.length <= 200 } ?: return null
            primitive.booleanOrNull != null -> primitive
            else -> return null
        }
    }
}

internal fun isLayoutState(value: JsonObject): Boolean =
    value["view"] is JsonObject && value["rows"] is JsonArray
