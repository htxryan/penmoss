package app.penmoss.ui.bases

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.engine.api.BaseQueryRow
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.PropertyOption
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.roles
import app.penmoss.ui.note.OptionChip
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import java.text.NumberFormat

/*
 * A base's cells as the phone shows them (PEN-271): each value as the Mac's `displayText` writes
 * it (numbers with at most two decimals, Yes and No, a list joined), a Select's as its chips, and
 * a row's name as its note's title.
 */

/** A bare note property's name (`note.status` → `status`); null for a file fact or a formula. */
internal fun noteProperty(id: String): String? = when {
    id.startsWith("file.") || id.startsWith("formula.") -> null
    id.startsWith("note.") -> id.removePrefix("note.")
    else -> id
}

/** Whether a column is the row's name, which shows its note's title and opens it. */
internal fun isNameColumn(id: String): Boolean = id == "file.name" || id == "file.basename"

/** A value as a cell shows it. */
internal fun displayText(value: JsonElement?): String = when (value) {
    null, JsonNull -> ""
    is JsonArray -> value.joinToString(", ") { displayText(it) }
    is JsonObject -> (value["display"] ?: value["path"] ?: value["value"])?.let(::displayText) ?: value.toString()
    is JsonPrimitive -> when {
        value.isString -> value.content
        value.booleanOrNull != null -> if (value.booleanOrNull == true) "Yes" else "No"
        else -> value.doubleOrNull?.let { number ->
            if (number % 1.0 == 0.0 && kotlin.math.abs(number) < 1e15) number.toLong().toString()
            else NumberFormat.getInstance().apply { maximumFractionDigits = 2 }.format(number)
        } ?: value.content
    }
}

/** The texts of a value: one, or each of a list's. */
internal fun valueTexts(value: JsonElement?): List<String> = when (value) {
    null, JsonNull -> emptyList()
    is JsonArray -> value.map { displayText(it) }.filter { it.isNotEmpty() }
    else -> listOf(displayText(value)).filter { it.isNotEmpty() }
}

/** A row's name: its note's title. */
internal fun rowTitle(reply: BaseScreenReply, row: BaseQueryRow): String = Items.noteTitle(reply.titles[row.id].orEmpty())

/** A Select's or Multi-select's options for a column, when it is one; null otherwise. */
internal fun choiceOptions(reply: BaseScreenReply, id: String): List<PropertyOption>? {
    val entry = noteProperty(id)?.let { reply.schema[it] } ?: return null
    return if (entry.type == "select" || entry.type == "multiselect") entry.options else null
}

/** A cell's value: a Select's as its chips, anything else as its text. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CellValue(reply: BaseScreenReply, row: BaseQueryRow, id: String, modifier: Modifier = Modifier, maxLines: Int = 1) {
    if (isNameColumn(id)) {
        val inlineKey = row.key?.takeIf { it.isNotEmpty() }
            ?.takeIf { reply.columns.none { col -> col.id == "file.key" } }
        if (inlineKey != null) {
            Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                KeyChip(inlineKey)
                Text(rowTitle(reply, row), style = MaterialTheme.roles.rowLabel, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
            }
        } else {
            Text(rowTitle(reply, row), modifier, style = MaterialTheme.roles.rowLabel, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
        }
        return
    }
    if (id == "file.key") {
        val text = row.key?.takeIf { it.isNotEmpty() } ?: displayText(row.values[id])
        if (text.isNotEmpty()) KeyChip(text, modifier)
        return
    }
    val value = row.values[id]
    val error = row.errors[id]
    val options = choiceOptions(reply, id)
    when {
        error != null -> Text("Error", modifier, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.error, maxLines = 1)
        options != null -> FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp), maxLines = maxLines) {
            for (each in valueTexts(value)) OptionChip(each, options)
        }
        else -> Text(displayText(value), modifier, style = MaterialTheme.roles.body, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
    }
}
