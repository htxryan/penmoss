package app.penmoss.ui.bases

import app.penmoss.ui.common.noteCount
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/**
 * Shared bulk property rules across Mac and Android (PEN-352, PEN-409, A1985), matching
 * `packages/core/src/bases/bulk.ts` and verified against `contract/bulk-property-v1.json`.
 */
internal fun isBulkListPropertyType(type: String): Boolean = type == "multiselect" || type == "list"

internal fun bulkPropertyOps(type: String): List<Pair<String, String>> =
    if (isBulkListPropertyType(type)) BulkPropertyCore.LIST_OPS else BulkPropertyCore.SCALAR_OPS

internal fun effectiveBulkPropertyOp(type: String, op: String): String =
    if (!isBulkListPropertyType(type) && (op == "add" || op == "remove")) "set" else op

/**
 * Computes the next value for one row's property under a bulk action (PEN-352, A1985).
 * List / Multi-select results that become empty return [JsonNull] (cleared) on both Mac and Android.
 */
internal fun computeBulkPropertyValue(
    current: JsonElement?,
    op: String,
    value: JsonElement?,
    type: String,
): JsonElement {
    val effective = effectiveBulkPropertyOp(type, op)
    if (effective == "clear") return JsonNull
    if (!isBulkListPropertyType(type)) return value ?: JsonNull
    val existing = valueTexts(current)
    val incoming = valueTexts(value).distinct()
    val merged = when (effective) {
        "add" -> (existing + incoming).distinct()
        "remove" -> existing.filterNot { it in incoming }
        else -> incoming
    }
    return if (merged.isEmpty()) JsonNull else JsonArray(merged.map(::JsonPrimitive))
}

internal fun bulkPropertySummary(op: String, name: String, count: Int): String {
    val template = if (op == "clear") BulkPropertyCore.CLEARED else BulkPropertyCore.UPDATED
    return template.replace("{name}", name).replace("{notes}", noteCount(count))
}

internal fun bulkPropertyRestored(name: String): String =
    BulkPropertyCore.RESTORED.replace("{name}", name)
