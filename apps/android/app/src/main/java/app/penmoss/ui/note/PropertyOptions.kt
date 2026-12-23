package app.penmoss.ui.note

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.ui.text.input.KeyboardCapitalization
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.PropertyOption
import app.penmoss.engine.bridge.PropertiesCore
import app.penmoss.engine.settings.NotebookBadges
import app.penmoss.ui.common.Button
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.OutlinedButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.badgeColour
import app.penmoss.ui.common.roles

/**
 * Select and Multi-select on Android (PEN-267, B6), as the Mac's picker and Edit Options… have
 * them: an option as a chip tinted with its colour, a sheet that finds or creates an option with
 * the chosen ones checked, Clear and Edit Options…, and Edit Options… itself.
 */

/** An option colour's hex, from the notebook badges' palette (Slate for one it doesn't know). */
internal fun optionHex(colour: String?): String =
    NotebookBadges.PRESETS.firstOrNull { it.id == colour }?.hex
        ?: NotebookBadges.PRESETS.first { it.id == "slate" }.hex

/** A colour's name, as the palette says it (Moss, Teal …). */
internal fun optionColourName(colour: String): String =
    NotebookBadges.PRESETS.firstOrNull { it.id == colour }?.label ?: colour

/** The option among [options] with this text, matched without regard to case. */
internal fun findOption(options: List<PropertyOption>, value: String): PropertyOption? =
    options.firstOrNull { it.value.equals(value, ignoreCase = true) }

/** An option as a chip: its text on a tint of its colour, as the Mac's chip. */
@Composable
internal fun OptionChip(value: String, options: List<PropertyOption>, modifier: Modifier = Modifier) {
    val hex = badgeColour(optionHex(findOption(options, value)?.colour))
    val surface = MaterialTheme.colorScheme.surface
    Text(
        value,
        modifier
            .background(hex.copy(alpha = 0.16f).compositeOver(surface), RectangleShape)
            .border(1.dp, hex.copy(alpha = 0.45f), RectangleShape)
            .padding(horizontal = 8.dp, vertical = 2.dp),
        style = MaterialTheme.roles.badge,
        color = MaterialTheme.colorScheme.onSurface,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** A Select's or Multi-select's value in its row: its chips, or Empty, opening the picker. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChoiceValue(
    name: String,
    chosen: List<String>,
    options: List<PropertyOption>,
    editable: Boolean,
    onOpen: () -> Unit,
) {
    val said = if (chosen.isEmpty()) "Empty" else chosen.joinToString(", ")
    FlowRow(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(enabled = editable, role = Role.Button, onClick = trackedClick("note.properties.choose", onOpen))
            .semantics { contentDescription = "$name: $said" }
            .padding(vertical = 8.dp)
            .testTag("propertyValue-$name"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        if (chosen.isEmpty()) {
            Text("Empty", style = MaterialTheme.roles.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            for (each in chosen) OptionChip(each, options, Modifier.testTag("propertyChip-$each"))
        }
    }
}

/**
 * The option picker: a field that finds an option or creates one, the options with the chosen
 * ones checked, then Clear and Edit Options…. A Select closes on a pick; a Multi-select stays.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun OptionPickerSheet(
    name: String,
    multiple: Boolean,
    options: List<PropertyOption>,
    chosen: List<String>,
    onPick: (String) -> Unit,
    onCreate: (String) -> Unit,
    onClear: () -> Unit,
    onEditOptions: () -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("propertyChoose")
    var query by remember { mutableStateOf("") }
    val text = query.trim()
    val shown = options.filter { text.isEmpty() || it.value.contains(text, ignoreCase = true) }
    val canCreate = text.isNotEmpty() && findOption(options, text) == null
    val create = {
        onCreate(text.take(PropertiesCore.OPTION_MAX))
        query = ""
        if (!multiple) tracked.done(onDismiss)()
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Row(Modifier.fillMaxWidth().padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            SheetTitle(name, Modifier.weight(1f))
            TextButton(onClick = trackedClick("note.properties.option-done", tracked.done(onDismiss)), modifier = Modifier.testTag("optionDone")) { Text("Done") }
        }
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp).testTag("optionSheet")) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it.take(PropertiesCore.OPTION_MAX) },
                placeholder = { Text("Find or Create an Option") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = {
                    when {
                        canCreate -> trackedClick("note.properties.option-create", create)()
                        shown.size == 1 -> trackedClick("note.properties.option") { onPick(shown[0].value); if (!multiple) tracked.done(onDismiss)() }()
                    }
                }),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 24.dp, vertical = 4.dp)
                    .testTag("optionFind")
                    .semantics { contentDescription = "Find or Create an Option" }
                    .typedLength("propertyChoose", "name", query),
            )
            for (option in shown) {
                val checked = option.value in chosen
                Row(
                    Modifier
                        .fillMaxWidth()
                        .selectable(
                            selected = checked,
                            role = if (multiple) Role.Checkbox else Role.RadioButton,
                            onClick = trackedClick("note.properties.option") {
                                onPick(option.value)
                                if (!multiple) tracked.done(onDismiss)()
                            },
                        )
                        .padding(horizontal = 24.dp, vertical = 12.dp)
                        .testTag("option-${option.value}"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.weight(1f)) { OptionChip(option.value, options) }
                    if (checked) Icon(Icons.Default.Check, contentDescription = null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
                }
            }
            if (canCreate) {
                SheetAction("Create “$text”", "optionCreate", "note.properties.option-create", create)
            }
            if (options.isEmpty() && !canCreate) {
                Text(
                    "No options yet.",
                    Modifier.padding(horizontal = 24.dp, vertical = 12.dp),
                    style = MaterialTheme.roles.body,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            HorizontalDivider(Modifier.padding(vertical = 4.dp))
            if (chosen.isNotEmpty()) {
                SheetAction("Clear", "optionClear", "note.properties.option-clear", tracked.done { onClear(); onDismiss() })
            }
            SheetAction("Edit Options…", "optionEdit", "note.properties.edit-options", tracked.done { onDismiss(); onEditOptions() })
        }
    }
}

/** One row of Edit Options…'s draft: its text, the text it had when the sheet opened (null: added). */
internal data class OptionDraft(val key: Int, val value: String, val original: String?, val colour: String)

/** What Save hands over: the options in order, renames (old → new) and the options deleted. */
data class OptionsEdit(val options: List<PropertyOption>, val renames: Map<String, String>, val deleted: Set<String>)

/** The edit Save makes of the draft, as the Mac's `optionsEdit`: blank rows left out. */
internal fun optionsEdit(before: List<PropertyOption>, rows: List<OptionDraft>): OptionsEdit {
    val options = mutableListOf<PropertyOption>()
    val renames = linkedMapOf<String, String>()
    for (row in rows) {
        val value = cleanOption(row.value) ?: continue
        options += PropertyOption(value, row.colour)
        if (row.original != null && row.original != value) renames[row.original] = value
    }
    val kept = rows.mapNotNull { it.original }.toSet()
    val deleted = before.map { it.value }.filter { it !in kept }.toMutableSet()
    for (row in rows) if (row.original != null && cleanOption(row.value) == null) deleted += row.original
    return OptionsEdit(options, renames, deleted)
}

/** An option's text as kept: one line, trimmed, at most the limit; null when none is left. */
internal fun cleanOption(value: String): String? =
    value.replace(Regex("[\\r\\n]+"), " ").trim().takeIf { it.isNotEmpty() }?.take(PropertiesCore.OPTION_MAX)

/** Why the draft can't be saved (two options alike), or null. */
internal fun draftProblem(rows: List<OptionDraft>): String? {
    val seen = mutableSetOf<String>()
    for (row in rows) {
        val value = cleanOption(row.value) ?: continue
        if (!seen.add(value.lowercase())) return "There are two options called “$value”."
    }
    return null
}

/**
 * Edit Options…: every option of [name] for the whole notebook, in order, each with its colour
 * and how many notes hold it. Rename, recolour, reorder and delete (asked first); nothing changes
 * until Save, which renames the option in those notes and clears a deleted one.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun EditOptionsSheet(
    name: String,
    notebook: String,
    options: List<PropertyOption>,
    uses: Map<String, Int>,
    onSave: (OptionsEdit) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("propertyOptions")
    val rows = remember { mutableStateListOf(*options.mapIndexed { i, it -> OptionDraft(i, it.value, it.value, it.colour) }.toTypedArray()) }
    var next by remember { mutableStateOf(options.size) }
    var adding by remember { mutableStateOf("") }
    var palette by remember { mutableStateOf<Int?>(null) }
    var deleting by remember { mutableStateOf<OptionDraft?>(null) }
    val problem = draftProblem(rows)
    val addText = cleanOption(adding)
    val canAdd = addText != null && rows.none { cleanOption(it.value)?.equals(addText, ignoreCase = true) == true } &&
        rows.size < PropertiesCore.OPTION_COUNT_MAX
    val add = {
        if (canAdd) {
            rows += OptionDraft(next++, addText!!, null, PropertiesCore.OPTION_COLOURS[rows.size % PropertiesCore.OPTION_COLOURS.size])
            adding = ""
        }
    }
    fun move(from: Int, to: Int) {
        if (to !in rows.indices) return
        val row = rows.removeAt(from)
        rows.add(to, row)
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle("$name Options")
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 24.dp).testTag("editOptions"),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                "Every note in $notebook with a $name uses these options and colours. Boards and groups follow this order.",
                Modifier.padding(horizontal = 8.dp),
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            for ((index, row) in rows.withIndex()) {
                val label = row.value.ifBlank { "Option ${index + 1}" }
                val used = row.original?.let { uses[it] } ?: 0
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("editOption-$index"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Box {
                        Box(
                            Modifier
                                .size(44.dp)
                                .clickable(role = Role.Button, onClick = trackedClick("property-options.colour") { palette = row.key })
                                .semantics { contentDescription = "Colour of $label: ${optionColourName(row.colour)}" }
                                .testTag("editOptionColour-$index"),
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(Modifier.size(20.dp).background(badgeColour(optionHex(row.colour)), RectangleShape))
                        }
                        DropdownMenu(expanded = palette == row.key, onDismissRequest = { palette = null }) {
                            FlowRow(
                                Modifier.width(236.dp).padding(8.dp),
                                maxItemsInEachRow = 5,
                            ) {
                                for (colour in PropertiesCore.OPTION_COLOURS) {
                                    val current = colour == row.colour
                                    Box(
                                        Modifier
                                            .size(44.dp)
                                            .selectable(selected = current, role = Role.RadioButton, onClick = trackedClick("property-options.swatch") {
                                                rows[rows.indexOfFirst { it.key == row.key }] = row.copy(colour = colour)
                                                palette = null
                                            })
                                            .semantics { contentDescription = optionColourName(colour) }
                                            .testTag("editOptionSwatch-$colour"),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Box(
                                            Modifier
                                                .size(28.dp)
                                                .background(badgeColour(optionHex(colour)), RectangleShape)
                                                .border(2.dp, if (current) MaterialTheme.colorScheme.onSurface else Color.Transparent, RectangleShape),
                                        )
                                    }
                                }
                            }
                        }
                    }
                    OutlinedTextField(
                        value = row.value,
                        onValueChange = { text -> rows[rows.indexOfFirst { it.key == row.key }] = row.copy(value = text.take(PropertiesCore.OPTION_MAX)) },
                        singleLine = true,
                        modifier = Modifier
                            .weight(1f)
                            .testTag("editOptionName-$index")
                            .semantics { contentDescription = "Name of Option ${index + 1}" }
                            .typedLength("propertyOptions", "other", row.value),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    )
                    Text(
                        "$used ${if (used == 1) "note" else "notes"}",
                        style = MaterialTheme.roles.meta,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    IconButton(onClick = trackedClick("property-options.up") { move(index, index - 1) }, enabled = index > 0) {
                        Icon(Icons.Default.KeyboardArrowUp, contentDescription = "Move $label Up")
                    }
                    IconButton(onClick = trackedClick("property-options.down") { move(index, index + 1) }, enabled = index < rows.size - 1) {
                        Icon(Icons.Default.KeyboardArrowDown, contentDescription = "Move $label Down")
                    }
                    IconButton(onClick = trackedClick("property-options.delete") { deleting = row }, modifier = Modifier.testTag("editOptionDelete-$index")) {
                        Icon(Icons.Default.Delete, contentDescription = "Delete $label")
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = adding,
                    onValueChange = { adding = it.take(PropertiesCore.OPTION_MAX) },
                    placeholder = { Text("New Option") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { trackedClick("property-options.add", add)() }),
                    modifier = Modifier.weight(1f).testTag("editOptionNew").typedLength("propertyOptions", "name", adding),
                )
                OutlinedButton(onClick = trackedClick("property-options.add", add), enabled = canAdd, modifier = Modifier.testTag("editOptionAdd")) {
                    Icon(Icons.Default.Add, contentDescription = null, Modifier.size(18.dp))
                    Text("Add Option")
                }
            }
            problem?.let {
                Text(it, Modifier.padding(horizontal = 8.dp).testTag("editOptionsProblem"), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.error)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = trackedClick("property-options.cancel", onDismiss), modifier = Modifier.weight(1f).testTag("editOptionsCancel")) {
                    Text("Cancel")
                }
                Button(
                    onClick = trackedClick("property-options.save", tracked.done {
                        onSave(optionsEdit(options, rows))
                        onDismiss()
                    }),
                    enabled = problem == null,
                    modifier = Modifier.weight(1f).testTag("editOptionsSave"),
                ) { Text("Save") }
            }
        }
    }
    deleting?.let { row ->
        val label = row.value.ifBlank { "This Option" }
        val used = row.original?.let { uses[it] } ?: 0
        ConfirmDialog(
            title = "Delete “$label”?",
            body = if (used > 0) {
                "$used ${if (used == 1) "note loses" else "notes lose"} this $name when you save; their files keep everything else."
            } else {
                "No note uses it."
            },
            confirmLabel = "Delete Option",
            confirmEvent = "property-options.delete-confirm",
            cancelEvent = "property-options.delete-cancel",
            onConfirm = { rows.removeAll { it.key == row.key } },
            onDismiss = { deleting = null },
            destructive = true,
            confirmTag = "editOptionDeleteConfirm",
            cancelTag = "editOptionDeleteCancel",
        )
    }
}
