package app.penmoss.ui.bases

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.typedNumber
import app.penmoss.ui.note.EditOptionsSheet
import app.penmoss.ui.note.OptionChip
import app.penmoss.ui.note.OptionPickerSheet
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseCardSheet(
    state: BaseScreenState,
    reply: BaseScreenReply,
    noteId: String,
    selected: Boolean,
    onToggleSelect: () -> Unit,
    onOpenNote: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("baseCard")
    val lanes = reply.lanes.orEmpty()
    val here = lanes.indexOfFirst { noteId in it.rows }
    val row = reply.rows.firstOrNull { it.id == noteId } ?: return onDismiss()
    val options = reply.shownView?.groupBy?.property?.let { choiceOptions(reply, it) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseCardSheet") {
            SheetTitle(rowTitle(reply, row))
            if (reply.laneKind != "fixed") {
                SheetLabel("Move To")
                lanes.forEachIndexed { index, lane ->
                    if (index == here) return@forEachIndexed
                    val name = laneName(reply, lane)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 24.dp, vertical = 12.dp)
                            .semantics { contentDescription = name },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(
                            onClick = trackedClick("base.board.move-to") {
                                tracked.done(onDismiss)()
                                state.moveCard(noteId, lane.key)
                            },
                            modifier = Modifier.testTag("baseMoveTo-${lane.label}"),
                        ) {
                            if (lane.key !is JsonNull && options != null) OptionChip(lane.label, options) else Text(name)
                        }
                    }
                }
                HorizontalDivider()
            }
            SheetAction(if (selected) "Deselect" else "Select", "baseCardSelect", "base.card.select", {
                tracked.done(onDismiss)()
                onToggleSelect()
            })
            SheetAction("Open Note", "baseCardOpen", "base.board.open", {
                tracked.done(onDismiss)()
                onOpenNote(noteId)
            })
        }
    }
}

/** Move all selected Board cards to a chosen lane (PEN-352). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseBulkMoveLaneSheet(
    state: BaseScreenState,
    reply: BaseScreenReply,
    selectedIds: List<String>,
    onClearSelection: () -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("baseBulkMoveLane")
    val lanes = reply.lanes.orEmpty()
    val options = reply.shownView?.groupBy?.property?.let { choiceOptions(reply, it) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseBulkMoveLaneSheet") {
            SheetTitle("Move ${counted(selectedIds.size, "Note")} to Lane")
            for (lane in lanes) {
                val name = laneName(reply, lane)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 24.dp, vertical = 12.dp)
                        .semantics { contentDescription = name },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(
                        onClick = trackedClick("base.bulk.move-lane-pick") {
                            tracked.done(onDismiss)()
                            onClearSelection()
                            state.moveCards(selectedIds, lane.key, done = "Moved ${noteCount(selectedIds.size)} to $name.")
                        },
                        modifier = Modifier.testTag("baseBulkMoveTo-${lane.label}"),
                    ) {
                        if (lane.key !is JsonNull && options != null) OptionChip(lane.label, options) else Text(name)
                    }
                }
            }
        }
    }
}

/** Set, clear, add or remove a property across all selected rows (PEN-352). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BaseBulkPropertySheet(
    state: BaseScreenState,
    reply: BaseScreenReply,
    selectedIds: List<String>,
    onDismiss: () -> Unit,
) {
    val editable = remember(reply.properties, reply.schema) {
        reply.properties.filter { noteProperty(it.id) != null }
    }
    // Kept while a sync brings the view another property, so a value never goes to one nobody chose (A2034).
    var chosen by remember { mutableStateOf(editable.firstOrNull()?.id) }
    val chosenId = chosen ?: editable.firstOrNull()?.id.orEmpty()
    var op by remember { mutableStateOf("set") }
    var text by remember { mutableStateOf("") }
    var checked by remember { mutableStateOf(true) }
    var chosenOptions by remember { mutableStateOf<List<String>>(emptyList()) }

    val propName = noteProperty(chosenId) ?: chosenId
    val entry = reply.schema[propName]
    val type = entry?.type ?: reply.property(chosenId)?.type ?: "text"
    val options = if (type == "select" || type == "multiselect") entry?.options.orEmpty() else emptyList()
    val ops = bulkPropertyOps(type)
    val effectiveOp = effectiveBulkPropertyOp(type, op)
    val rowsById = remember(reply.rows) { reply.rows.associateBy { it.id } }

    // The value to set, or null until there is one: Clear is how a property is emptied (A2042).
    val incomingValue: JsonElement? = when {
        effectiveOp == "clear" -> null
        type == "checkbox" -> JsonPrimitive(checked)
        type == "select" -> chosenOptions.firstOrNull()?.let(::JsonPrimitive) ?: cellValue(type, text)
        type == "multiselect" -> JsonArray((chosenOptions.map(::JsonPrimitive) + (cellValue("list", text) as JsonArray)).distinct())
        else -> cellValue(type, text)
    }?.takeUnless { it is JsonNull || it is JsonArray && it.isEmpty() }
    val canApply = propName.isNotBlank() && selectedIds.isNotEmpty() && (effectiveOp == "clear" || incomingValue != null)

    val apply = {
        val values = LinkedHashMap<String, JsonElement>()
        val prior = LinkedHashMap<String, JsonElement>()
        for (noteId in selectedIds) {
            val row = rowsById[noteId]
            val current = row?.values?.get(chosenId) ?: row?.values?.get("note.$propName") ?: row?.values?.get(propName)
            prior[noteId] = current ?: JsonNull
            values[noteId] = computeBulkPropertyValue(current, effectiveOp, incomingValue, type)
        }
        val label = bulkPropertySummary(effectiveOp, propName, selectedIds.size)
        onDismiss()
        state.setCells(selectedIds, propName, values, done = label, prior = prior)
    }

    val tracked = rememberTrackedDialog("baseBulkProperty")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetBody("baseBulkPropertySheet") {
            SheetTitle("Set Property on ${counted(selectedIds.size, "Note")}")
            if (editable.isEmpty()) {
                SheetHelp("No note properties are in this view yet.")
            } else {
                SheetLabel("Property")
                PropertyMenu(editable, chosenId, "base.bulk.property-pick", "baseBulkPropertyName") { id ->
                    chosen = id
                    chosenOptions = emptyList()
                    text = ""
                }
                SheetLabel("Action")
                Segments(ops, effectiveOp, "base.bulk.property-op", "baseBulkPropertyOp") { op = it }
                if (effectiveOp != "clear") {
                    SheetLabel("Value")
                    when {
                        type == "checkbox" -> {
                            SheetAction(
                                if (checked) "Checked" else "Unchecked",
                                "baseBulkPropertyCheck",
                                "base.bulk.property-value",
                                { checked = !checked },
                                checked = checked,
                            )
                        }
                        options.isNotEmpty() -> {
                            for (option in options) {
                                val picked = option.value in chosenOptions
                                SheetAction(
                                    option.value,
                                    "baseBulkOption-${option.value}",
                                    "base.bulk.property-choice",
                                    {
                                        chosenOptions = if (type == "select") {
                                            listOf(option.value)
                                        } else if (picked) {
                                            chosenOptions - option.value
                                        } else {
                                            chosenOptions + option.value
                                        }
                                    },
                                    checked = picked,
                                )
                            }
                        }
                        else -> {
                            OutlinedTextField(
                                value = text,
                                onValueChange = { text = it },
                                singleLine = type != "text",
                                placeholder = { Text(cellHint(type).ifEmpty { "Value" }) },
                                keyboardOptions = KeyboardOptions(
                                    keyboardType = if (type == "number") KeyboardType.Decimal else KeyboardType.Text,
                                    imeAction = ImeAction.Done,
                                ),
                                keyboardActions = KeyboardActions(onDone = { if (canApply) apply() }),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 24.dp)
                                    .testTag("baseBulkPropertyValue")
                                    .typedLength("baseBulkProperty", "other", text),
                            )
                            if (cellValue(type, text) == null) CellProblem(type, Modifier.padding(horizontal = 24.dp))
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = trackedClick("base.bulk.property-cancel", onDismiss)) { Text("Cancel") }
                TextButton(
                    onClick = tracked.done(trackedClick("base.bulk.property-apply", apply)),
                    enabled = canApply,
                    modifier = Modifier.testTag("baseBulkPropertyApply"),
                ) { Text("Apply") }
            }
        }
    }
}

/** A cell's value: a Select's picker, or a field for anything else, with Clear. */
@Composable
internal fun BaseCellSheet(graph: NotebookGraph, state: BaseScreenState, reply: BaseScreenReply, noteId: String, property: String, onDismiss: () -> Unit) {
    val name = noteProperty(property) ?: return onDismiss()
    val row = reply.rows.firstOrNull { it.id == noteId } ?: return onDismiss()
    val entry = reply.schema[name]
    val type = entry?.type ?: reply.property(property)?.type ?: "text"
    val label = reply.property(property)?.label ?: name
    val title = "$label of ${rowTitle(reply, row)}"
    val now = valueTexts(row.values[property])
    if (type == "select" || type == "multiselect") {
        val multiple = type == "multiselect"
        var editing by remember { mutableStateOf(false) }
        if (editing) {
            var uses by remember(name) { mutableStateOf<Map<String, Int>>(emptyMap()) }
            LaunchedEffect(name) {
                uses = state.propertyUses(name)
            }
            EditOptionsSheet(
                name = name,
                notebook = graph.name,
                options = entry?.options.orEmpty(),
                uses = uses,
                onSave = { edit ->
                    state.savePropertyOptions(name, type, edit.options, edit.renames)
                },
                onDismiss = onDismiss,
            )
            return
        }
        val put = { values: List<String> ->
            state.setCell(noteId, name, if (values.isEmpty()) JsonNull else if (multiple) JsonArray(values.map(::JsonPrimitive)) else JsonPrimitive(values.first()))
        }
        OptionPickerSheet(
            name = title,
            multiple = multiple,
            options = entry?.options.orEmpty(),
            chosen = now,
            onPick = { value -> put(if (!multiple) listOf(value) else if (value in now) now - value else now + value) },
            onCreate = { value -> put(if (multiple) now + value else listOf(value)) },
            onClear = { put(emptyList()) },
            onEditOptions = { editing = true },
            onDismiss = onDismiss,
        )
        return
    }
    val tracked = rememberTrackedDialog("baseCell")
    var text by remember { mutableStateOf(now.joinToString(", ")) }
    val parsed = cellValue(type, text)
    val save = { if (parsed != null) tracked.done { onDismiss(); state.setCell(noteId, name, parsed) }() }
    PenmossDialog(
        title = title,
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        confirm = { DialogButton("Save", event = "base.cell.save", onClick = save, enabled = parsed != null, modifier = Modifier.testTag("baseCellSave")) },
        dismiss = {
            Row {
                DialogButton("Clear", event = "base.cell.clear", onClick = tracked.done { onDismiss(); state.setCell(noteId, name, JsonNull) }, modifier = Modifier.testTag("baseCellClear"))
                DialogButton("Cancel", event = "base.cell.cancel", onClick = onDismiss)
            }
        },
    ) {
        Column {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                singleLine = type != "text",
                placeholder = { Text(cellHint(type)) },
                keyboardOptions = KeyboardOptions(keyboardType = if (type == "number") KeyboardType.Decimal else KeyboardType.Text, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                modifier = Modifier.fillMaxWidth().testTag("baseCellField").typedLength("baseCell", "other", text),
            )
            if (parsed == null) CellProblem(type)
        }
    }
}

private const val DAY = """\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])"""
private val DATE = Regex(DAY)
private val DATE_TIME = Regex("""$DAY[T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)?""")

/**
 * A cell's text as the value its type stores, or null when it can't be one, read as core's
 * `propertyFromInput` reads every app's fields: nothing typed empties it, and a time may follow
 * its day after a space.
 */
internal fun cellValue(type: String, text: String): JsonElement? {
    val value = text.trim()
    return when {
        type == "list" || type == "tags" -> JsonArray(value.split(",").map { it.trim() }.filter { it.isNotEmpty() }.distinct().map(::JsonPrimitive))
        value.isEmpty() -> JsonNull
        type == "number" -> typedNumber(value)?.let { if (it % 1.0 == 0.0 && abs(it) < WHOLE_MAX) JsonPrimitive(it.toLong()) else JsonPrimitive(it) }
        type == "date" -> value.takeIf(DATE::matches)?.let(::JsonPrimitive)
        type == "datetime" -> value.takeIf(DATE_TIME::matches)?.let { JsonPrimitive(it.replace(' ', 'T')) }
        else -> JsonPrimitive(value)
    }
}

/** Above this a whole number is no longer exact, so it stays as it was read. */
private const val WHOLE_MAX = 9e15

private fun cellHint(type: String) = when (type) {
    "number" -> "Such as 4.5"
    "date" -> "Such as 2026-12-03"
    "datetime" -> "Such as 2026-12-03 09:30"
    "list", "tags" -> "Such as Fiction, Climate"
    else -> ""
}

/** Why what is typed can't be saved, under its field. */
@Composable
private fun CellProblem(type: String, modifier: Modifier = Modifier) =
    Text(cellProblem(type), modifier.padding(top = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.error)

private fun cellProblem(type: String) = when (type) {
    "number" -> "Write a number, such as 4.5."
    "datetime" -> "Write a date and time as YYYY-MM-DD HH:MM."
    else -> "Write a date as YYYY-MM-DD."
}
