package app.penmoss.ui.bases

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.BaseScreenProperty
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.NameField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SQUARE
import app.penmoss.ui.common.SegmentLabel
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.history.HistoryRoute
import kotlinx.coroutines.delay

/** A sheet's title with its Done. */
@Composable
internal fun SheetHead(title: String, onDone: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        SheetTitle(title, Modifier.weight(1f))
        TextButton(onClick = trackedClick("base.sheet.done", onDone), modifier = Modifier.testTag("baseSheetDone")) { Text("Done") }
    }
}

/** A heading over a group of a sheet's rows. */
@Composable
internal fun SheetLabel(text: String) {
    Text(
        text,
        Modifier.padding(start = 24.dp, end = 24.dp, top = 16.dp, bottom = 4.dp),
        style = MaterialTheme.roles.listHead,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** A sheet's help line. */
@Composable
internal fun SheetHelp(text: String) {
    Text(
        text,
        Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
        style = MaterialTheme.roles.help,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** Equal answers in a segmented row, filling it: each `value to label`. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Segments(choices: List<Pair<String, String>>, selected: String?, event: String, tag: String, onPick: (String) -> Unit) {
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp).testTag(tag)) {
        choices.forEachIndexed { index, (value, label) ->
            SegmentedButton(
                selected = selected == value,
                onClick = trackedClick(event) { onPick(value) },
                shape = SegmentedButtonDefaults.itemShape(index, choices.size, SQUARE),
                icon = {},
                modifier = Modifier.testTag("$tag-$value"),
            ) { SegmentLabel(label) }
        }
    }
}

/** The scrolling body of a sheet. */
@Composable
internal fun SheetBody(tag: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp).testTag(tag), content = content)
}

/** Why a name can't name a view of the base (`except`: the view being renamed), or null, as core's `viewNameProblem`. */
internal fun viewNameProblem(reply: BaseScreenReply, name: String, except: String? = null): String? {
    val wanted = name.trim()
    return when {
        wanted.isEmpty() -> "Give the view a name."
        wanted.length > 80 -> "Use 80 characters or fewer."
        reply.definition.views.any { it.id != except && it.name.trim().equals(wanted, ignoreCase = true) } ->
            "This base already has a view with that name."
        else -> null
    }
}

/** A rename: Rename Base, Rename View, a property's display name. */
@Composable
internal fun RenameDialog(
    title: String,
    current: String,
    onDismiss: () -> Unit,
    problem: (String) -> String? = { if (it.isBlank()) "Give it a name." else null },
    onSave: (String) -> Unit,
) {
    val tracked = rememberTrackedDialog("baseRename")
    var text by remember { mutableStateOf(current) }
    val wrong = problem(text)
    val save = { if (wrong == null) tracked.done { onDismiss(); onSave(text.trim()) }() }
    PenmossDialog(
        title = title,
        onDismiss = onDismiss,
        confirm = { DialogButton("Save", event = "base.rename.save", onClick = save, enabled = wrong == null, modifier = Modifier.testTag("baseRenameSave")) },
        dismiss = { DialogButton("Cancel", event = "base.rename.cancel", onClick = onDismiss) },
    ) {
        Column {
            NameField(
                value = text,
                onValueChange = { text = it.replace("\n", " ") },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                modifier = Modifier.fillMaxWidth().testTag("baseRenameField").typedLength("baseRename", "name", text),
            )
            if (wrong != null && text != current) {
                Text(wrong, Modifier.padding(top = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.error)
            }
        }
    }
}

/** The base's history, as a note's: its versions, restored or reverted. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun HistorySheet(graph: NotebookGraph, baseId: String, onDismiss: () -> Unit) {
    // untracked: HistoryRoute records the history dialog itself
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        // Its list scrolls by itself.
        Column(Modifier.fillMaxWidth().height(600.dp)) {
            HistoryRoute(graph, baseId, flushEditor = {}, exchangeNow = { graph.sync.syncNote(baseId) }, onBack = onDismiss, embedded = true)
        }
    }
}

/** A choice of property as a column of radio rows, the chosen one checked. */
@Composable
internal fun PropertyMenu(properties: List<BaseScreenProperty>, selected: String?, event: String, tag: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val label = selected?.let { id -> properties.firstOrNull { it.id == id || it.id == noteProperty(id) }?.label } ?: "Choose…"
    TextButton(onClick = trackedClick(event) { open = !open }, modifier = Modifier.padding(horizontal = 12.dp).testTag(tag)) {
        Text(label)
        Spacer(Modifier.size(4.dp))
        Icon(Icons.Default.ArrowDropDown, contentDescription = null)
    }
    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
        for (property in properties) {
            DropdownMenuItem(
                text = { Text(property.label) },
                onClick = trackedClick(event) {
                    open = false
                    onPick(property.id)
                },
                modifier = Modifier.testTag("$tag-${property.id}"),
            )
        }
    }
}

/**
 * Saves what is typed in a sheet's field a moment after the last change, so the `.base` file
 * isn't written on every key, and at once when the sheet closes sooner.
 */
@Composable
internal fun SaveTyped(text: String, saved: String, save: (String) -> Unit) {
    val typed by rememberUpdatedState(text)
    val held by rememberUpdatedState(saved)
    val keep by rememberUpdatedState(save)
    LaunchedEffect(text) {
        if (typed == held) return@LaunchedEffect
        delay(TYPED_SAVE_MS)
        keep(typed)
    }
    DisposableEffect(Unit) { onDispose { if (typed != held) keep(typed) } }
}

/** How long typing rests before a sheet's field is saved. */
internal const val TYPED_SAVE_MS = 400L
