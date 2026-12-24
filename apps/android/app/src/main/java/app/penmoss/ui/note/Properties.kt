package app.penmoss.ui.note

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.InputChip
import androidx.compose.material3.InputChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SuggestionChip
import androidx.compose.material3.Text
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.PropertyName
import app.penmoss.engine.api.PropertySchemaEntry
import app.penmoss.engine.attempt
import app.penmoss.engine.bridge.InfoProperty
import app.penmoss.engine.bridge.PropertiesCore
import app.penmoss.engine.bridge.PropertyNames
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.NameField
import app.penmoss.ui.common.OutlinedButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.rememberTypedText
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.typedNumber
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * The Metadata sheet's Properties (PEN-208 T3), as the Mac's section has them (A1758): each
 * property in the note's order with its type's control; its name opens a sheet with Rename…, the
 * types and Remove Property; a type change that would lose the value asks first; Add Property…
 * names one (suggesting the names the notebook's other notes use) and picks its type. A Select or
 * Multi-select picks from the notebook's options, and its sheet has Edit Options… (PEN-267, B6).
 */
data class PropertiesUi(
    /** The note's properties, or null while the page hasn't said. */
    val properties: List<InfoProperty>?,
    val editable: Boolean,
    /** The names the notebook's notes use, read when Add Property… opens. */
    val known: suspend () -> List<PropertyName>,
    val onSet: (name: String, type: String, input: String, items: List<String>) -> Unit,
    val onRename: (from: String, to: String) -> Unit,
    val onRetype: (name: String, type: String) -> Unit,
    val onRemove: (name: String) -> Unit,
    /** The notebook's property schema: each name's type and a choice's options (PEN-267). */
    val schema: Map<String, PropertySchemaEntry> = emptyMap(),
    /** The notebook's name, which Edit Options… says the options belong to. */
    val notebook: String = "This Notebook",
    /** How many notes hold each of [name]'s options, read when Edit Options… opens. */
    val uses: suspend (name: String) -> Map<String, Int> = { emptyMap() },
    /** A new option, made in the picker; it is set too. */
    val onCreateOption: (name: String, value: String) -> Unit = { _, _ -> },
    /** Edit Options…'s Save: the options in order, renamed and deleted ones changed in every note. */
    val onEditOptions: (name: String, edit: OptionsEdit) -> Unit = { _, _ -> },
)

/** A choice type: Select or Multi-select (PEN-267). */
internal fun isChoice(type: String?): Boolean = type == "select" || type == "multiselect"

/**
 * The type a property shows as: the schema's for its name when its value fits it (a Select's
 * text, a Multi-select's list, or empty), else the type its value reads as, as core's
 * `propertyTypeOf` decides on the Mac.
 */
internal fun shownType(property: InfoProperty, schema: Map<String, PropertySchemaEntry>): String {
    val given = schema[property.name]?.type ?: return property.type
    val empty = property.text.isEmpty() && property.items.isEmpty()
    val fits = when (given) {
        "select" -> property.type == "text" || property.type == "select"
        "multiselect" -> property.type == "list" || property.type == "multiselect"
        else -> given == property.type
    }
    return if (empty && property.type != "other" || fits) given else property.type
}

/** The options a choice holds now: a Select's text, a Multi-select's items. */
internal fun chosenOf(property: InfoProperty): List<String> =
    if (property.items.isNotEmpty()) property.items else listOfNotNull(property.text.takeIf { it.isNotBlank() })

/** A property's value as one line, as its questions name it: a list's items joined. */
private fun shownValue(property: InfoProperty): String = property.text.ifEmpty { property.items.joinToString(", ") }

/** A type's name, as the apps show it. */
internal fun propertyTypeName(type: String): String = PropertiesCore.TYPE_NAMES[type] ?: type

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PropertiesSection(ui: PropertiesUi) {
    var menu by remember { mutableStateOf<InfoProperty?>(null) }
    var renaming by remember { mutableStateOf<InfoProperty?>(null) }
    var retyping by remember { mutableStateOf<Pair<InfoProperty, String>?>(null) }
    var removing by remember { mutableStateOf<InfoProperty?>(null) }
    var adding by remember { mutableStateOf(false) }
    var choosing by remember { mutableStateOf<String?>(null) }
    var editingOptions by remember { mutableStateOf<String?>(null) }
    val properties = ui.properties.orEmpty()
    Column(Modifier.fillMaxWidth().testTag("infoProperties")) {
        Text(
            "Properties",
            Modifier.padding(horizontal = 24.dp, vertical = 12.dp).semantics { heading() },
            style = MaterialTheme.roles.listHead,
        )
        for (property in properties) {
            PropertyRow(property, ui, onMenu = { menu = property }, onChoose = { choosing = property.name })
        }
        if (ui.editable && ui.properties != null) {
            AssistChip(
                onClick = trackedClick("note.properties.add") { adding = true },
                label = { Text("Add Property…") },
                leadingIcon = { Icon(Icons.Default.Add, contentDescription = null, Modifier.size(18.dp)) },
                modifier = Modifier.padding(horizontal = 24.dp).testTag("propertyAdd"),
            )
        }
    }
    menu?.let { property ->
        PropertyMenuSheet(
            property,
            type = shownType(property, ui.schema),
            onEditOptions = { editingOptions = property.name },
            onRename = { renaming = property },
            onType = { to ->
                if (to in property.lossy) retyping = property to to else ui.onRetype(property.name, to)
            },
            // One with a value asks first (it goes with it); an empty one goes at once.
            onRemove = { if (shownValue(property).isEmpty()) ui.onRemove(property.name) else removing = property },
            onDismiss = { menu = null },
        )
    }
    renaming?.let { property ->
        PropertyNameDialog(
            dialog = "propertyRename",
            title = "Rename “${property.name}”",
            confirm = "Rename",
            initial = property.name,
            taken = properties.map { it.name }.filter { it != property.name },
            known = emptyList(),
            pickType = false,
            onDone = { name, _ -> if (name != property.name) ui.onRename(property.name, name) },
            onDismiss = { renaming = null },
        )
    }
    removing?.let { property ->
        val value = shownValue(property)
        ConfirmDialog(
            title = "Remove “${property.name}”?",
            body = "Its value, “$value”, goes with it.",
            confirmLabel = "Remove Property",
            confirmEvent = "note.properties.remove-confirm",
            cancelEvent = "note.properties.remove-cancel",
            onConfirm = { ui.onRemove(property.name) },
            onDismiss = { removing = null },
            destructive = true,
            confirmTag = "propertyRemoveConfirm",
            cancelTag = "propertyRemoveCancel",
            dialog = "propertyRemove",
        )
    }
    retyping?.let { (property, to) ->
        val value = shownValue(property)
        val typeName = propertyTypeName(to).lowercase()
        ConfirmDialog(
            title = "Change “${property.name}” to ${propertyTypeName(to)}?",
            body = "Its value, “$value”, can’t be kept as $typeName and will be cleared.",
            confirmLabel = "Change Type",
            confirmEvent = "note.properties.retype-confirm",
            cancelEvent = "note.properties.retype-cancel",
            onConfirm = { ui.onRetype(property.name, to) },
            onDismiss = { retyping = null },
            destructive = true,
            confirmTag = "propertyRetypeConfirm",
            cancelTag = "propertyRetypeCancel",
            dialog = "propertyRetype",
        )
    }
    choosing?.let { name ->
        val property = properties.firstOrNull { it.name == name }
        if (property == null) {
            choosing = null
            return@let
        }
        val type = shownType(property, ui.schema)
        val chosen = chosenOf(property)
        val multiple = type == "multiselect"
        val save = { values: List<String> ->
            if (multiple) ui.onSet(name, type, "", values) else ui.onSet(name, type, values.firstOrNull().orEmpty(), emptyList())
        }
        OptionPickerSheet(
            name = name,
            multiple = multiple,
            options = ui.schema[name]?.options.orEmpty(),
            chosen = chosen,
            onPick = { value ->
                save(if (!multiple) listOf(value) else if (value in chosen) chosen - value else chosen + value)
            },
            onCreate = { value ->
                ui.onCreateOption(name, value)
                save(if (multiple) chosen.filter { it != value } + value else listOf(value))
            },
            onClear = { save(emptyList()) },
            onEditOptions = { editingOptions = name },
            onDismiss = { choosing = null },
        )
    }
    editingOptions?.let { name ->
        val entry = ui.schema[name]
        if (entry == null || !isChoice(entry.type)) {
            editingOptions = null
            return@let
        }
        var uses by remember(name) { mutableStateOf<Map<String, Int>>(emptyMap()) }
        LaunchedEffect(name) { uses = attempt { ui.uses(name) }.getOrDefault(emptyMap()) }
        EditOptionsSheet(
            name = name,
            notebook = ui.notebook,
            options = entry.options,
            uses = uses,
            onSave = { edit -> ui.onEditOptions(name, edit) },
            onDismiss = { editingOptions = null },
        )
    }
    if (adding) {
        var known by remember { mutableStateOf(emptyList<PropertyName>()) }
        LaunchedEffect(Unit) { known = attempt { ui.known() }.getOrDefault(emptyList()) }
        val own = properties.map { it.name }
        PropertyNameDialog(
            dialog = "propertyAdd",
            title = "Add Property",
            confirm = "Add",
            initial = "",
            taken = own,
            known = known.filter { it.name !in own && it.type in PropertiesCore.TYPES },
            pickType = true,
            onDone = { name, type -> ui.onSet(name, type, "", emptyList()) },
            onDismiss = { adding = false },
        )
    }
}

/** One property: its name (opening its sheet) and its value's control. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PropertyRow(property: InfoProperty, ui: PropertiesUi, onMenu: () -> Unit, onChoose: () -> Unit) {
    val type = shownType(property, ui.schema)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag("property-${property.name}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            property.name,
            Modifier
                .fillMaxWidth(0.35f)
                .clickable(enabled = ui.editable, onClick = trackedClick("note.properties.menu", onMenu))
                .padding(vertical = 8.dp)
                .testTag("propertyName-${property.name}"),
            style = MaterialTheme.roles.body,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            overflow = TextOverflow.Ellipsis,
            maxLines = 2,
        )
        Column(Modifier.weight(1f)) {
            val set = { input: String, items: List<String> -> ui.onSet(property.name, property.type, input, items) }
            when (type) {
                "select", "multiselect" -> ChoiceValue(
                    property.name,
                    chosenOf(property),
                    ui.schema[property.name]?.options.orEmpty(),
                    ui.editable,
                    onChoose,
                )
                "checkbox" -> Checkbox(
                    checked = property.text == "true",
                    onCheckedChange = trackedToggle("note.properties.edit") { set(it.toString(), emptyList()) },
                    enabled = ui.editable,
                    modifier = Modifier.semantics { contentDescription = property.name }.testTag("propertyValue-${property.name}"),
                )
                "list" -> ListValue(property, ui.editable) { items -> set("", items) }
                "date", "datetime" -> DateValue(property, ui.editable) { set(it, emptyList()) }
                "other" -> Text(
                    property.text,
                    Modifier.testTag("propertyValue-${property.name}"),
                    style = MaterialTheme.roles.code,
                )
                else -> FieldValue(property, ui.editable) { set(it, emptyList()) }
            }
        }
    }
}

/** Text or a number, saved on Done or when the field loses focus. */
@Composable
private fun FieldValue(property: InfoProperty, editable: Boolean, onSave: (String) -> Unit) {
    val number = property.type == "number"
    val draft = rememberTypedText(property.name, property.text, { !number || it.isBlank() || typedNumber(it) != null }, onSave)
    OutlinedTextField(
        value = draft.text,
        onValueChange = { draft.type(it.take(PropertiesCore.VALUE_MAX)) },
        enabled = editable,
        singleLine = true,
        keyboardOptions = KeyboardOptions(
            keyboardType = if (number) KeyboardType.Decimal else KeyboardType.Text,
            imeAction = ImeAction.Done,
        ),
        keyboardActions = KeyboardActions(onDone = { draft.save() }),
        modifier = Modifier.fillMaxWidth().testTag("propertyValue-${property.name}")
            .onFocusChanged { focus -> if (!focus.isFocused) draft.save() },
    )
}

/** A list's items as chips, each removed by a tap, and a field that adds one on Done. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ListValue(property: InfoProperty, editable: Boolean, onSave: (List<String>) -> Unit) {
    var typed by rememberSaveable(property.name) { mutableStateOf("") }
    FlowRow(Modifier.testTag("propertyValue-${property.name}"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (item in property.items) {
            InputChip(
                selected = false,
                enabled = editable,
                onClick = trackedClick("note.properties.list-remove") { onSave(property.items - item) },
                label = { Text(item, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                trailingIcon = { Icon(Icons.Default.Close, contentDescription = null, Modifier.size(InputChipDefaults.IconSize)) },
                modifier = Modifier
                    .semantics { onClick(label = "Remove “$item”") { onSave(property.items - item); true } }
                    .testTag("propertyItem-$item"),
            )
        }
    }
    if (editable) {
        val add = {
            val item = typed.trim()
            typed = ""
            if (item.isNotEmpty() && item !in property.items) onSave(property.items + item)
        }
        OutlinedTextField(
            value = typed,
            onValueChange = { typed = it.take(PropertiesCore.VALUE_MAX) },
            placeholder = { Text("Add…") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { trackedClick("note.properties.list-add", add)() }),
            modifier = Modifier.fillMaxWidth().testTag("propertyListAdd-${property.name}"),
        )
    }
}

/** A date, or a date and time, picked with the system's pickers. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateValue(property: InfoProperty, editable: Boolean, onSave: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    var pickedDate by remember { mutableStateOf<String?>(null) }
    OutlinedButton(
        onClick = trackedClick("note.properties.edit") { picking = true },
        enabled = editable,
        modifier = Modifier.fillMaxWidth().testTag("propertyValue-${property.name}"),
    ) {
        Text(property.text.ifEmpty { propertyTypeName(property.type) }, Modifier.weight(1f), maxLines = 1)
        Icon(Icons.Default.DateRange, contentDescription = null, Modifier.size(18.dp))
    }
    if (picking) {
        val start = runCatching { LocalDate.parse(property.text.take(10)) }.getOrNull()
        val state = rememberDatePickerState(start?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli())
        val tracked = rememberTrackedDialog("propertyDate")
        DatePickerDialog(
            onDismissRequest = { picking = false },
            confirmButton = {
                DialogButton(
                    if (property.type == "datetime") "Next" else "Set",
                    event = "note.properties.edit",
                    enabled = state.selectedDateMillis != null,
                    onClick = tracked.done {
                        val day = Instant.ofEpochMilli(state.selectedDateMillis ?: return@done).atZone(ZoneOffset.UTC).toLocalDate().toString()
                        picking = false
                        if (property.type == "datetime") pickedDate = day else onSave(day)
                    },
                    modifier = Modifier.testTag("propertyDateSet"),
                )
            },
            dismissButton = { DialogButton("Cancel", event = "note.properties.form-cancel", onClick = { picking = false }) },
        ) { DatePicker(state, Modifier.verticalScroll(rememberScrollState())) }
    }
    pickedDate?.let { day ->
        val time = property.text.substringAfter('T', "").take(5).split(':')
        val state = rememberTimePickerState(time.getOrNull(0)?.toIntOrNull() ?: 9, time.getOrNull(1)?.toIntOrNull() ?: 0)
        val tracked = rememberTrackedDialog("propertyTime")
        // "Date and Time", core's name for the type (the key isn't the title).
        val heading = propertyTypeName("datetime")
        PenmossDialog(
            title = heading,
            onDismiss = { pickedDate = null },
            confirm = {
                DialogButton("Set", event = "note.properties.edit", onClick = tracked.done {
                    pickedDate = null
                    onSave("%sT%02d:%02d".format(day, state.hour, state.minute))
                }, modifier = Modifier.testTag("propertyTimeSet"))
            },
            dismiss = { DialogButton("Cancel", event = "note.properties.form-cancel", onClick = { pickedDate = null }) },
        ) { TimePicker(state) }
    }
}

/** A property's sheet (as a tag's long press has one): Rename…, its type, Remove Property. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PropertyMenuSheet(
    property: InfoProperty,
    type: String,
    onEditOptions: () -> Unit,
    onRename: () -> Unit,
    onType: (String) -> Unit,
    onRemove: () -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("propertyMenu")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle(property.name)
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp).testTag("propertyMenu")) {
            SheetAction("Rename…", "propertyAction-rename", "note.properties.rename", tracked.done { onDismiss(); onRename() })
            if (isChoice(type)) {
                SheetAction("Edit Options…", "propertyAction-options", "note.properties.edit-options", tracked.done { onDismiss(); onEditOptions() })
            }
            for (each in PropertiesCore.TYPES) {
                val current = each == type
                SheetAction(
                    propertyTypeName(each),
                    "propertyType-$each",
                    "note.properties.type",
                    tracked.done { onDismiss(); if (!current) onType(each) },
                    checked = current,
                )
            }
            SheetAction("Remove Property", "propertyAction-remove", "note.properties.remove", tracked.done { onDismiss(); onRemove() })
        }
    }
}

/** Add Property's or Rename's dialog: a name (with the names other notes use) and, to add, a type. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PropertyNameDialog(
    dialog: String,
    title: String,
    confirm: String,
    initial: String,
    taken: List<String>,
    known: List<PropertyName>,
    pickType: Boolean,
    onDone: (name: String, type: String) -> Unit,
    onDismiss: () -> Unit,
) {
    var name by rememberSaveable { mutableStateOf(initial) }
    var type by rememberSaveable { mutableStateOf("text") }
    var typed by rememberSaveable { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var types by remember { mutableStateOf(false) }
    val tracked = rememberTrackedDialog(dialog)
    val choose = { chosen: String ->
        name = chosen
        error = null
        // A name other notes use brings its type, until a type is picked here.
        if (!typed) known.firstOrNull { it.name == chosen }?.let { type = it.type }
    }
    val submit = {
        val clean = name.trim()
        val problem = if (clean == initial && initial.isNotEmpty()) null else PropertyNames.problem(clean, taken)
        if (problem != null) {
            error = problem
        } else {
            onDone(clean, type)
            tracked.done(onDismiss)()
        }
    }
    PenmossDialog(
        title = title,
        onDismiss = onDismiss,
        confirm = { DialogButton(confirm, event = "note.properties.form-confirm", onClick = submit, enabled = name.isNotBlank(), modifier = Modifier.testTag("propertyFormSubmit")) },
        dismiss = { DialogButton("Cancel", event = "note.properties.form-cancel", onClick = onDismiss) },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            NameField(
                value = name,
                onValueChange = { choose(it.take(PropertiesCore.NAME_MAX * 2)) },
                label = { Text("Name") },
                isError = error != null,
                supportingText = error?.let { message -> { Text(message, Modifier.testTag("propertyFormError")) } },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                modifier = Modifier.fillMaxWidth().testTag("propertyFormName").typedLength(dialog, "name", name),
            )
            val matching = known.filter { it.name.contains(name.trim(), ignoreCase = true) && it.name != name.trim() }.take(8)
            if (matching.isNotEmpty()) {
                FlowRow(Modifier.testTag("propertySuggestions"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (each in matching) {
                        SuggestionChip(
                            onClick = trackedClick("note.properties.suggestion") { choose(each.name) },
                            label = { Text(each.name) },
                            modifier = Modifier.testTag("propertySuggestion-${each.name}"),
                        )
                    }
                }
            }
            if (pickType) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Type", style = MaterialTheme.roles.body)
                    Column {
                        OutlinedButton(onClick = trackedClick("note.properties.add-type") { types = true }, modifier = Modifier.testTag("propertyFormType")) {
                            Text(propertyTypeName(type))
                        }
                        DropdownMenu(expanded = types, onDismissRequest = { types = false }) {
                            for (each in PropertiesCore.TYPES) {
                                DropdownMenuItem(
                                    text = { Text(propertyTypeName(each)) },
                                    onClick = trackedClick("note.properties.add-type") {
                                        type = each
                                        typed = true
                                        types = false
                                    },
                                    modifier = Modifier.testTag("propertyFormType-$each"),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
