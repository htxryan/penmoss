package app.penmoss.ui.note

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.editor.ExtractAsk
import app.penmoss.editor.TemplateQuestionsAsk
import app.penmoss.engine.api.TemplateEntry
import app.penmoss.engine.api.TemplateList
import app.penmoss.engine.bridge.ComposerBridge
import app.penmoss.engine.bridge.LeaveBehind
import app.penmoss.ui.bases.folderPathOf
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.Items
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SQUARE
import app.penmoss.ui.common.SegmentLabel
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.sheetOpens
import app.penmoss.ui.folders.FolderPickerFor
import app.penmoss.engine.attempt
import kotlinx.coroutines.flow.map

/*
 * Templates and Note Composer on the phone (PEN-363, PEN-373), as the Mac has them: the template
 * picker (New Note from Template…, Insert Template…), a plugin's Fill in Template questions,
 * Extract to New Note…, and Merge into Note…'s note picker and dialog. The words are the Mac's.
 */

/** Which picker: a new note's template, one to put in at the caret, or a folder's (Settings → Templates). */
enum class TemplatePickerMode(val title: String, val dialog: String, val placeholder: String) {
    NEW("New Note from Template", "newFromTemplate", "New note from template…"),
    INSERT("Insert Template", "insertTemplate", "Insert template…"),
    FOLDER("Folder Template", "folderTemplate", "Template for new notes…"),
}

/** What the picker shows while the notebook's templates are read, and after. */
sealed interface TemplatesLoad {
    data object Loading : TemplatesLoad

    data class Loaded(val list: TemplateList) : TemplatesLoad

    data class Failed(val message: String) : TemplatesLoad
}

/** The notebook's templates, from its engine after this phone's edits are sent. */
internal suspend fun loadTemplates(graph: NotebookGraph): TemplatesLoad =
    attempt { TemplatesLoad.Loaded(graph.api.templates()) }.getOrElse { error ->
        TemplatesLoad.Failed("Couldn’t read the templates: ${error.message?.trimEnd('.') ?: "the notebook didn’t answer"}.")
    }

/**
 * The notebook's templates to choose from (PEN-363), found as you type. Without a Templates
 * folder, it offers to choose one ([onChooseFolder], Settings → Templates).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TemplatePickerSheet(
    graph: NotebookGraph,
    mode: TemplatePickerMode,
    onPick: (TemplateEntry) -> Unit,
    onChooseFolder: () -> Unit,
    onDismiss: () -> Unit,
    title: String = mode.title,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog(mode.dialog)
    var load by remember { mutableStateOf<TemplatesLoad>(TemplatesLoad.Loading) }
    LaunchedEffect(Unit) { load = loadTemplates(graph) }
    var query by rememberSaveable { mutableStateOf("") }
    if (!sheetOpens(ready = load != TemplatesLoad.Loading)) return
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().testTag("templatePicker")) {
            SheetTitle(title)
            when (val now = load) {
                TemplatesLoad.Loading -> PickerNote("Reading the templates…")
                is TemplatesLoad.Failed -> PickerNote(now.message)
                is TemplatesLoad.Loaded -> if (now.list.folderId == null) {
                    PickerNote("No Templates folder yet.")
                    TextButton(
                        onClick = trackedClick("template-picker.choose-folder") {
                            tracked.done()
                            onChooseFolder()
                        },
                        modifier = Modifier.padding(horizontal = 12.dp).testTag("templateChooseFolder"),
                    ) { Text("Choose Templates Folder…") }
                } else {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it.replace("\n", " ").take(ComposerBridge.MAX_TITLE) },
                        placeholder = { Text(mode.placeholder) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).testTag("templateFilter")
                            .typedLength(mode.dialog, "query", query),
                    )
                    val shown = now.list.templates.filter { query.isBlank() || it.title.contains(query.trim(), ignoreCase = true) }
                    when {
                        now.list.templates.isEmpty() -> PickerNote("No templates yet: add a note to the Templates folder.")
                        shown.isEmpty() -> PickerNote("No template matches “${query.trim()}”")
                        else -> LazyColumn(
                            Modifier.fillMaxWidth().weight(1f, fill = false),
                            contentPadding = PaddingValues(vertical = 8.dp),
                        ) {
                            items(shown, key = { it.id }) { template ->
                                PickerRow(
                                    title = template.title.ifBlank { "Untitled" },
                                    detail = template.folder.ifBlank { null },
                                    tag = "templateOption:${template.id}",
                                    event = "template-picker.choose",
                                    onPick = {
                                        tracked.done()
                                        onPick(template)
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PickerNote(text: String) {
    Text(
        text,
        Modifier.padding(horizontal = 24.dp, vertical = 12.dp).testTag("pickerNote"),
        style = MaterialTheme.roles.help,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun PickerRow(title: String, detail: String?, tag: String, event: String, onPick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClickLabel = "Choose", onClick = trackedClick(event, onPick))
            .padding(horizontal = 24.dp, vertical = 8.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(title, Modifier.weight(1f), style = MaterialTheme.roles.rowLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (detail != null) {
            Text(detail, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** A plugin's questions before it fills a template (Templater's `{{prompt:…}}`); Cancel puts nothing in. */
@Composable
fun TemplateQuestionsDialog(ask: TemplateQuestionsAsk, onAnswer: (Map<String, String>?) -> Unit) {
    val tracked = rememberTrackedDialog("templateQuestions")
    val answers = remember(ask.request) { mutableStateMapOf<String, String>().apply { ask.questions.forEach { put(it.name, it.value) } } }
    PenmossDialog(
        title = "Fill in Template",
        onDismiss = { onAnswer(null) },
        clearOfKeyboard = true,
        modifier = Modifier.testTag("templateQuestions"),
        confirm = {
            DialogButton(
                "Fill In",
                event = "template-questions.done",
                onClick = tracked.done { onAnswer(ask.questions.associate { it.name to (answers[it.name] ?: "") }) },
                modifier = Modifier.testTag("templateQuestionsDone"),
            )
        },
        dismiss = { DialogButton("Cancel", event = "template-questions.cancel", onClick = { onAnswer(null) }) },
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("${ask.plugin} asks:", style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
            for ((index, question) in ask.questions.withIndex()) {
                OutlinedTextField(
                    value = answers[question.name] ?: "",
                    onValueChange = { answers[question.name] = it.take(ComposerBridge.MAX_TEXT) },
                    label = { Text(question.label) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = if (index == ask.questions.lastIndex) ImeAction.Done else ImeAction.Next),
                    modifier = Modifier.fillMaxWidth().testTag("templateQuestion:${question.name}")
                        .typedLength("templateQuestions", "other", answers[question.name] ?: ""),
                )
            }
        }
    }
}

/**
 * Extract to New Note… (PEN-373): the new note's title (the selection's first line or the
 * section's heading), its folder (this note's, to start), and what stays where the text was.
 */
@Composable
fun ExtractDialog(
    graph: NotebookGraph,
    ask: ExtractAsk,
    startFolder: String?,
    onExtract: (title: String, folderId: String?, leave: LeaveBehind) -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("extract")
    var title by rememberSaveable(ask.request) { mutableStateOf(ask.title) }
    var folder by rememberSaveable(ask.request) { mutableStateOf(startFolder) }
    var leave by rememberSaveable(ask.request) { mutableStateOf(LeaveBehind.LINK) }
    var choosing by remember { mutableStateOf(false) }
    val folders by remember { graph.store.folders.observeFolders() }.collectAsStateWithLifecycle(emptyList())
    val folderName = remember(folders, folder) { folderPathOf(folders, folder) ?: Items.TOP_LEVEL }
    PenmossDialog(
        title = "Extract to New Note",
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        modifier = Modifier.testTag("extractDialog"),
        confirm = {
            DialogButton(
                "Extract",
                event = "extract.submit",
                onClick = tracked.done { onExtract(title, folder, leave) },
                modifier = Modifier.testTag("extractSubmit"),
            )
        },
        dismiss = { DialogButton("Cancel", event = "extract.cancel", onClick = onDismiss) },
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = title,
                onValueChange = { title = it.replace("\n", " ").take(ComposerBridge.MAX_TITLE) },
                label = { Text("Title") },
                placeholder = { Text("Untitled") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().testTag("extractTitle").typedLength("extract", "title", title),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            Text("Folder", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
            TextButton(
                onClick = trackedClick("extract.folder") { choosing = true },
                modifier = Modifier.testTag("extractFolder"),
            ) { Text(folderName, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            Text("Leave Behind", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val choices = listOf(LeaveBehind.LINK to "Link", LeaveBehind.EMBED to "Embed", LeaveBehind.NOTHING to "Nothing")
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().testTag("extractLeave")) {
                choices.forEachIndexed { index, (value, label) ->
                    SegmentedButton(
                        selected = leave == value,
                        onClick = trackedClick("extract.leave") { leave = value },
                        shape = SegmentedButtonDefaults.itemShape(index, choices.size, SQUARE),
                        icon = {},
                        modifier = Modifier.testTag("extractLeave:${value.wire}"),
                    ) { SegmentLabel(label) }
                }
            }
        }
    }
    if (choosing) {
        FolderPickerFor(
            graph,
            title = "Extract To…",
            current = folder,
            onPick = {
                folder = it
                choosing = false
            },
            onDismiss = { choosing = false },
        )
    }
}

/** A note to merge into (PEN-373): the notebook's notes by title, found as you type, this one left out. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MergePickerSheet(graph: NotebookGraph, noteId: String, title: String, onPick: (id: String, title: String) -> Unit, onDismiss: () -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("mergePicker")
    var query by rememberSaveable { mutableStateOf("") }
    val read by remember(noteId) {
        graph.store.editor.observeList().map { rows -> rows.filter { it.id != noteId && it.kind == "note" } }
    }.collectAsStateWithLifecycle(null)
    if (!sheetOpens(ready = read != null)) return
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().testTag("mergePicker")) {
            SheetTitle("Merge “${title.ifBlank { "Untitled" }}” into a Note")
            OutlinedTextField(
                value = query,
                onValueChange = { query = it.replace("\n", " ").take(ComposerBridge.MAX_TITLE) },
                placeholder = { Text("Merge into note…") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp).testTag("mergeFilter").typedLength("mergePicker", "query", query),
            )
            val wanted = query.trim()
            val shown = read?.filter { wanted.isEmpty() || it.title.contains(wanted, ignoreCase = true) }?.take(MAX_PICKER_ROWS)
            if (shown == null) {
                PickerNote("Reading the notes…")
            } else if (shown.isEmpty()) {
                PickerNote(if (wanted.isEmpty()) "No other notes yet." else "No note matches “$wanted”")
            } else {
                LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false), contentPadding = PaddingValues(vertical = 8.dp)) {
                    items(shown, key = { it.id }) { row ->
                        PickerRow(
                            title = row.title.ifBlank { "Untitled" },
                            detail = null,
                            tag = "mergeOption:${row.id}",
                            event = "merge-picker.choose",
                            onPick = {
                                tracked.done()
                                onPick(row.id, row.title.ifBlank { "Untitled" })
                            },
                        )
                    }
                }
            }
        }
    }
}

/** Merge into Note…'s confirmation (PEN-373): where the text goes, then Merge. */
@Composable
fun MergeDialog(title: String, into: String, busy: Boolean, onMerge: (start: Boolean) -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("merge")
    var start by rememberSaveable { mutableStateOf(false) }
    val from = title.ifBlank { "Untitled" }
    PenmossDialog(
        title = "Merge “$from” into “$into”?",
        onDismiss = onDismiss,
        busy = busy,
        modifier = Modifier.testTag("mergeDialog"),
        confirm = {
            DialogButton(
                "Merge",
                event = "merge.submit",
                onClick = tracked.done { onMerge(start) },
                enabled = !busy,
                destructive = true,
                modifier = Modifier.testTag("mergeSubmit"),
            )
        },
        dismiss = { DialogButton("Cancel", event = "merge.cancel", onClick = onDismiss, enabled = !busy) },
    ) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                "Its text, tags and properties go into “$into”, and links to it will point there. “$from” moves to Trash; " +
                    "restoring it doesn’t take the text back out.",
            )
            Text("Put It At", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val choices = listOf(false to "End of Note", true to "Start of Note")
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().testTag("mergePlace")) {
                choices.forEachIndexed { index, (value, label) ->
                    SegmentedButton(
                        selected = start == value,
                        onClick = trackedClick("merge.place") { start = value },
                        shape = SegmentedButtonDefaults.itemShape(index, choices.size, SQUARE),
                        icon = {},
                        modifier = Modifier.testTag(if (value) "mergePlace:start" else "mergePlace:end"),
                    ) { SegmentLabel(label) }
                }
            }
        }
    }
}

/** A picker lists this many notes at most; typing narrows it. */
private const val MAX_PICKER_ROWS = 200
