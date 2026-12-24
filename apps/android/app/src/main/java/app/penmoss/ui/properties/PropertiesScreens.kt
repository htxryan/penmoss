package app.penmoss.ui.properties

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.PropertyNote
import app.penmoss.engine.api.PropertyRow
import app.penmoss.engine.bridge.PropertiesCore
import app.penmoss.engine.bridge.PropertyNames
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.EmptyMessage
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.ListFilterField
import app.penmoss.ui.common.NameField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.PenmossSnackbar
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import kotlinx.coroutines.launch

/** A type's name as the apps show it (Text, Multi-select, …). */
internal fun typeName(type: String): String = PropertiesCore.TYPE_NAMES[type] ?: PropertiesCore.TYPE_NAMES.getValue("other")

/** A row's second line: its type and how many notes have it, as the Mac's table's columns. */
internal fun propertyLine(row: PropertyRow): String = "${typeName(row.type)} · ${noteCount(row.notes)}"

internal fun isChoice(type: String) = type == "select" || type == "multiselect"

/** Properties' empty state, as the Mac's page says it. */
internal const val NO_PROPERTIES = "No properties in this notebook yet."

/** What stands there when the notebook did not answer: never that it has none. */
internal const val PROPERTIES_UNREAD = "This notebook’s properties couldn’t be read. They show here once it answers."

/**
 * Properties (PEN-377): every property the notebook's notes have, with its type and how many
 * notes have it, as the Mac's Properties page, with its filter and count. A tap opens its menu: Change Type…, Show Notes,
 * Edit Options… (a Select's), Rename… and Delete…. [rows] null: still reading, or [unread].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PropertiesScreen(
    rows: List<PropertyRow>?,
    onBack: () -> Unit,
    onMenu: (PropertyRow) -> Unit,
    snackbar: SnackbarHostState = remember { SnackbarHostState() },
    unread: Boolean = false,
) {
    var query by rememberSaveable { mutableStateOf("") }
    val key = query.trim()
    val shown = remember(rows, key) { rows.orEmpty().filter { it.name.contains(key, ignoreCase = true) } }
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) { PenmossSnackbar(it) } },
        topBar = { TopAppBar(title = { Text("Properties") }, navigationIcon = { BackButton(onBack) }) },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (!rows.isNullOrEmpty()) {
                ListFilterField(query, { query = it }, hint = "Filter properties", tag = "propertiesFilter")
                Text(
                    (if (key.isEmpty()) "" else "${shown.size} of ") + counted(rows.size, "Property", "Properties"),
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("propertiesCount"),
                    style = MaterialTheme.roles.meta,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                HorizontalDivider()
            }
            when {
                rows == null -> if (unread) EmptyMessage(PROPERTIES_UNREAD, Modifier.testTag("propertiesUnread"))
                rows.isEmpty() -> EmptyMessage(NO_PROPERTIES, Modifier.testTag("propertiesEmpty"))
                shown.isEmpty() -> EmptyMessage("No property matches “$key”.", Modifier.testTag("propertiesNone"))
                else -> LazyColumn(Modifier.fillMaxWidth().testTag("propertyList")) {
                    items(shown, key = { it.name }) { row ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clickable(role = Role.Button, onClickLabel = "More Actions", onClick = trackedClick("properties.menu") { onMenu(row) })
                                .semantics(mergeDescendants = true) { contentDescription = "${row.name}, ${propertyLine(row)}" }
                                .padding(horizontal = 16.dp, vertical = 12.dp)
                                .testTag("property-${row.name}"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(row.name, style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (isChoice(row.type) && row.options.isNotEmpty()) {
                                    Text(
                                        row.options.joinToString(", ") { it.value },
                                        style = MaterialTheme.roles.help,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(propertyLine(row), Modifier.testTag("propertyLine-${row.name}"), style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

/** A property's menu, as the Mac's row's buttons. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PropertyMenuSheet(
    row: PropertyRow,
    onChangeType: () -> Unit,
    onShowNotes: () -> Unit,
    onEditOptions: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("propertiesMenu")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle(row.name)
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp).testTag("propertyMenu")) {
            SheetAction("Change Type…", "propertyAction-type", "properties.change-type", tracked.done(onChangeType))
            if (row.notes > 0) SheetAction("Show Notes", "propertyAction-notes", "properties.notes", tracked.done(onShowNotes))
            if (isChoice(row.type)) SheetAction("Edit Options…", "propertyAction-options", "properties.edit-options", tracked.done(onEditOptions))
            SheetAction("Rename…", "propertyAction-rename", "properties.rename", tracked.done(onRename))
            SheetAction("Delete…", "propertyAction-delete", "properties.delete", tracked.done(onDelete), danger = true)
        }
    }
}

/** Change Type…: the types the apps set, the property's own checked. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PropertyTypeSheet(row: PropertyRow, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("propertiesType")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle("Type of ${row.name}")
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp).testTag("propertyTypes")) {
            PropertiesCore.TYPES.forEach { type ->
                SheetAction(typeName(type), "propertyType-$type", "properties.type", tracked.done { onPick(type) }, checked = type == row.type)
            }
        }
    }
}

/** Show Notes: the notes that have the property, by title; a tap opens one. [notes] null: reading. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PropertyNotesSheet(row: PropertyRow, notes: List<PropertyNote>?, onOpen: (String) -> Unit, onDismiss: () -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("propertiesNotes")
    ModalBottomSheet(onDismissRequest = trackedClick("properties.notes.close", onDismiss), sheetState = sheet) {
        SheetTitle("Notes with ${row.name}")
        LazyColumn(Modifier.fillMaxWidth().padding(bottom = 24.dp).testTag("propertyNotes")) {
            items(notes.orEmpty(), key = { it.id }) { note ->
                SheetAction(note.title.ifBlank { Items.UNTITLED }, "propertyNote-${note.id}", "properties.notes.open", tracked.done { onOpen(note.id) })
            }
        }
    }
}

/** Rename…: in every note that has it and every base that names it. */
@Composable
internal fun RenamePropertyDialog(row: PropertyRow, taken: Set<String>, onRename: suspend (String) -> String?, onDismiss: () -> Unit) {
    var value by rememberSaveable(row.name) { mutableStateOf(row.name) }
    var error by remember(row.name) { mutableStateOf<String?>(null) }
    var busy by remember(row.name) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val tracked = rememberTrackedDialog("propertiesRename")
    val clean = value.trim()
    val problem = PropertyNames.problem(clean)
    // Renaming into a property that exists merges the two (B4); Undo puts them back.
    val merges = problem == null && clean != row.name && clean in taken
    val submit: () -> Unit = {
        when {
            clean == row.name -> onDismiss()
            problem != null -> error = problem
            else -> {
                tracked.done()
                busy = true
                scope.launch {
                    val failed = onRename(clean)
                    busy = false
                    if (failed != null) error = failed
                }
            }
        }
    }
    PenmossDialog(
        onDismiss = onDismiss,
        busy = busy,
        title = "Rename ${row.name}",
        content = {
            Column {
                NameField(
                    value = value,
                    onValueChange = {
                        error = null
                        value = it
                    },
                    label = { Text("New name for ${row.name}") },
                    isError = error != null,
                    modifier = Modifier.fillMaxWidth().testTag("propertyRenameField").typedLength("propertiesRename", "name", value),
                )
                error?.let { Text(it, Modifier.padding(top = 8.dp).testTag("propertyRenameError"), style = MaterialTheme.roles.body, color = MaterialTheme.colorScheme.error) }
                if (error == null && merges) {
                    Text("$clean exists already: renaming merges the two.", Modifier.padding(top = 8.dp).testTag("propertyRenameMerges"), style = MaterialTheme.roles.body)
                }
            }
        },
        confirm = { DialogButton("Rename", event = "properties.rename.save", onClick = submit, enabled = !busy && clean.isNotEmpty(), modifier = Modifier.testTag("propertyRenameSave")) },
        dismiss = { DialogButton("Cancel", event = "properties.rename.cancel", onClick = onDismiss) },
    )
}
