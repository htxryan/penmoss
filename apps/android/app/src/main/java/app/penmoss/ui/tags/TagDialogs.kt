package app.penmoss.ui.tags

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import app.penmoss.ai.AiDescriptionCopy
import app.penmoss.ai.TAG_DESCRIPTION_MAX
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedToggle
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.ApiException
import app.penmoss.engine.api.TagsToDescribe
import app.penmoss.engine.notes.Tags
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.ItemIconSheetActions
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.noteCount
import app.penmoss.ui.common.roles
import java.io.IOException
import kotlinx.coroutines.launch

// Tags' sheets and dialogs: the tag's menu, its description, Generate All and Rename.
/**
 * What a long press on a tag offers (A1677, PEN-216), in the Mac row menu's order: Rename… (TG3)
 * and Merge Into…, then its description as the Mac's row has it (Add or Edit Description…,
 * Generate AI Description, and Clear Description once it has one), then Delete… last.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TagMenuSheet(
    tag: String,
    described: Boolean,
    onRename: () -> Unit,
    onEditDescription: () -> Unit,
    onGenerate: () -> Unit,
    onClear: () -> Unit,
    onDismiss: () -> Unit,
    /** Merge Into… and Delete… (PEN-216); none offered when null. */
    onMerge: (() -> Unit)? = null,
    onDelete: (() -> Unit)? = null,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("tagMenu")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle("#$tag")
        Column(Modifier.fillMaxWidth().padding(bottom = 24.dp).testTag("tagMenu")) {
            SheetAction("Rename…", "tagAction-rename", "tags.pane.rename", tracked.done(onRename))
            ItemIconSheetActions("tag", tag, "#$tag", "tagAction", done = { tracked.done(it) })
            onMerge?.let { SheetAction("Merge Into…", "tagAction-merge", "tags.row.merge", tracked.done(it)) }
            SheetAction(if (described) "Edit Description…" else "Add Description…", "tagAction-describe", "tags.description.edit", tracked.done(onEditDescription))
            SheetAction("Generate AI Description", "tagAction-generate", "tags.row.generate", tracked.done(onGenerate))
            if (described) SheetAction("Clear Description", "tagAction-clear", "tags.row.clear-description", tracked.done(onClear))
            onDelete?.let { SheetAction("Delete…", "tagAction-delete", "tags.row.delete", tracked.done(it)) }
        }
    }
}

/** What a tag means, written or changed by hand (A1364's limit); blank text clears it. */
@Composable
fun TagDescriptionDialog(tag: String, initial: String, onSave: (String) -> Unit, onDismiss: () -> Unit) {
    var text by rememberSaveable(tag) { mutableStateOf(initial) }
    val tracked = rememberTrackedDialog("tagDescription")
    PenmossDialog(
        onDismiss = onDismiss,
        title = "Description of #$tag",
        content = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it.take(TAG_DESCRIPTION_MAX) },
                placeholder = { Text("Add a description") },
                minLines = 3,
                modifier = Modifier.fillMaxWidth().testTag("tagDescriptionField").typedLength("tagDescription", "description", text),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
        },
        confirm = {
            DialogButton("Save", event = "tags.description.save", onClick = tracked.done { onSave(text) }, enabled = text != initial, modifier = Modifier.testTag("tagDescriptionSave"))
        },
        dismiss = { DialogButton("Cancel", event = "tags.description.cancel", onClick = onDismiss) },
    )
}

/**
 * Generate All… (A1677): how many tags it describes and that each goes to the AI provider
 * (core's words), asked before anything is sent. Replace Existing Descriptions takes in the tags
 * described already. [covers] is the engine page's count, by core's set, so the number asked
 * about is the number described.
 */
@Composable
fun GenerateAllTagsDialog(covers: TagsToDescribe, onGenerate: (replace: Boolean) -> Unit, onDismiss: () -> Unit) {
    var replace by rememberSaveable { mutableStateOf(false) }
    val tracked = rememberTrackedDialog("tagsGenerate")
    val going = covers.count(replace)
    PenmossDialog(
        onDismiss = onDismiss,
        title = "Generate All Tag Descriptions?",
        content = {
            Column {
                Text(AiDescriptionCopy.generateAllWords(going, replace), Modifier.testTag("tagsGenerateCount"), style = MaterialTheme.roles.body)
                Row(
                    Modifier.fillMaxWidth().padding(top = 12.dp)
                        .toggleable(value = replace, role = Role.Checkbox, onValueChange = trackedToggle("tags.generate.replace") { replace = it })
                        .testTag("tagsGenerateReplace"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = replace, onCheckedChange = null)
                    Text("Replace Existing Descriptions", Modifier.padding(start = 12.dp), style = MaterialTheme.roles.body)
                }
            }
        },
        confirm = {
            DialogButton("Generate ${counted(going, "Description")}", event = "tags.generate.start", onClick = tracked.done { onGenerate(replace) }, enabled = going > 0, modifier = Modifier.testTag("tagsGenerateStart"))
        },
        dismiss = { DialogButton("Cancel", event = "tags.generate.cancel", onClick = onDismiss) },
    )
}

/** Generating needs an AI provider on this phone: where to choose one, as a note's Describe Now says. */
@Composable
fun ChooseAiProviderDialog(onOpenSettings: () -> Unit, onDismiss: () -> Unit) {
    ConfirmDialog(
        title = "Choose an AI Provider",
        body = AiDescriptionCopy.text("chooseProvider.body"),
        confirmLabel = "Open Settings",
        confirmEvent = "tags.generate.open-settings",
        cancelEvent = "tags.generate.cancel",
        onConfirm = onOpenSettings,
        onDismiss = onDismiss,
        confirmTag = "tagsOpenAiSettings",
        dialog = "aiProvider",
    )
}

/** What a rename's new name means, checked as the web's tag pane checks it before asking. */
internal sealed interface TagRenameCheck {
    data class Invalid(val message: String) : TagRenameCheck
    data object Same : TagRenameCheck
    data class Ready(val to: String, val merge: Boolean) : TagRenameCheck
}

internal fun checkTagRename(from: String, value: String, known: Set<String>): TagRenameCheck {
    val to = Tags.normalise(value) ?: return TagRenameCheck.Invalid(Tags.INVALID)
    if (to == from) return TagRenameCheck.Same
    if (to.startsWith("$from/")) return TagRenameCheck.Invalid("#$from cannot move inside itself.")
    return TagRenameCheck.Ready(to, merge = to in known)
}

/** What the tag pane's status line says once a rename has started. */
internal fun tagRenamedMessage(from: String, to: String, merge: Boolean, notes: Int): String =
    if (merge) "Merged #$from into #$to in ${noteCount(notes)}" else "Renamed #$from to #$to in ${noteCount(notes)}"

/** The words for a rename that did not start: the engine's own for a refusal. */
internal fun tagRenameError(error: Throwable): String = when (error) {
    is ApiException -> error.message ?: "Could not rename (${error.code})"
    is IOException -> "The notebook didn’t answer. Try renaming again."
    else -> "Could not rename: ${error.message}"
}

/**
 * Rename or merge a tag (T40 P6, TG3, A468): the new name, saying when it merges into a tag that
 * exists, as the web's. Online only: the engine renames it in every note. While this phone has
 * edits it has not sent, to any note ([unsent], review S4), the rename waits ("Sync first"), so
 * an edit made offline cannot bring the old tag back after the engine renamed it.
 */
@Composable
fun RenameTagDialog(
    from: String,
    known: Set<String>,
    unsent: Int,
    onRename: suspend (to: String, merge: Boolean) -> String?,
    onSyncNow: () -> Unit,
    onDone: (String?) -> Unit,
) {
    var value by rememberSaveable(from) { mutableStateOf(from) }
    var error by remember(from) { mutableStateOf<String?>(null) }
    var busy by remember(from) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val check = checkTagRename(from, value, known)
    val merge = (check as? TagRenameCheck.Ready)?.merge == true
    val tracked = rememberTrackedDialog("tagRename")
    val submit: () -> Unit = {
        when (check) {
            is TagRenameCheck.Invalid -> error = check.message
            TagRenameCheck.Same -> onDone(null)
            is TagRenameCheck.Ready -> {
                tracked.done()
                busy = true
                scope.launch {
                    val failed = onRename(check.to, check.merge)
                    busy = false
                    // Done: the route has closed the dialog and said so; else the engine's words.
                    if (failed != null) error = failed
                }
            }
        }
    }
    PenmossDialog(
        onDismiss = { onDone(null) },
        busy = busy,
        title = "Rename #$from",
        content = {
            Column {
                OutlinedTextField(
                    value = value,
                    onValueChange = {
                        error = null
                        value = it
                    },
                    label = { Text("New name for #$from") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("tagRenameField").typedLength("tagRename", "name", value),
                )
                if (merge && check is TagRenameCheck.Ready) {
                    Text("#${check.to} exists: its notes and these will share it.", Modifier.padding(top = 8.dp), style = MaterialTheme.roles.body)
                }
                if (unsent > 0) {
                    Text(
                        "Sync first: this phone has ${if (unsent == 1) "an edit" else "$unsent edits"} not sent yet.",
                        Modifier.padding(top = 8.dp).testTag("tagRenameSyncFirst"),
                        style = MaterialTheme.roles.body,
                    )
                }
                error?.let {
                    Text(
                        it,
                        Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("tagRenameError"),
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.roles.body,
                    )
                }
            }
        },
        confirm = {
            if (unsent > 0) {
                DialogButton("Sync Now", event = "tags.pane.rename.sync-now", onClick = onSyncNow, modifier = Modifier.testTag("tagRenameSync"))
            } else {
                DialogButton(if (merge) "Merge" else "Rename", event = "tags.pane.rename.submit", onClick = submit, enabled = !busy, modifier = Modifier.testTag("tagRenameConfirm"))
            }
        },
        dismiss = { DialogButton("Cancel", event = "tags.pane.rename.cancel", onClick = { onDone(null) }, enabled = !busy) },
    )
}
