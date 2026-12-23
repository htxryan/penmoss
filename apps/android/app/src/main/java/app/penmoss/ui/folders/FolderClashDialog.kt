package app.penmoss.ui.folders

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.roles

/** What to do when a folder moves beside one of its name (PEN-311 item 10). */
sealed interface ClashChoice {
    data object Merge : ClashChoice
    data class RenameMoving(val name: String) : ClashChoice
    data class RenameThere(val name: String) : ClashChoice
}

/** A folder move held for the person's choice: the folder moving, the one there, and where. */
data class FolderClash(
    val movingId: String,
    val movingName: String,
    val existingId: String,
    val existingName: String,
    val parentId: String?,
    /** The destination's name, or null for the top level. */
    val destination: String?,
    /** The names of the folders already there, the clashing one among them. */
    val taken: List<String>,
)

/** The first "Name 2", "Name 3"… that no folder in [taken] has, case aside (the Mac's `freeName`). */
internal fun freeName(name: String, taken: List<String>): String {
    val used = taken.map { it.trim().lowercase() }.toSet()
    var n = 2
    while ("$name $n".lowercase() in used) n++
    return "$name $n"
}

private enum class ClashKind { MERGE, RENAME_MOVING, RENAME_THERE }

/**
 * The Mac's name-clash dialog (PEN-311 item 10): a folder moved beside one of its name merges
 * into it, or one of the two is renamed first; nothing moves until the person picks.
 */
@Composable
fun FolderClashDialog(clash: FolderClash, onChoose: (ClashChoice) -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("confirm")
    var kind by rememberSaveable(clash) { mutableStateOf(ClashKind.MERGE) }
    var moving by rememberSaveable(clash) { mutableStateOf(freeName(clash.movingName, clash.taken)) }
    var there by rememberSaveable(clash) { mutableStateOf(freeName(clash.movingName, clash.taken)) }
    val where = clash.destination ?: "The Top Level"
    val typed = when (kind) {
        ClashKind.RENAME_MOVING -> moving
        ClashKind.RENAME_THERE -> there
        ClashKind.MERGE -> null
    }
    val problem = when {
        typed == null -> null
        typed.isBlank() -> "Type a name."
        clash.taken.any { it.trim().equals(typed.trim(), ignoreCase = true) } -> "${clash.destination ?: "The top level"} has a folder named “${typed.trim()}” already."
        else -> null
    }
    PenmossDialog(
        onDismiss = onDismiss,
        title = "$where Has a Folder Named “${clash.existingName}”",
        content = {
            Column(Modifier.selectableGroup()) {
                Text("Merge the two folders, or rename one of them, to move it.", style = MaterialTheme.roles.body)
                Option("Merge Them: Its Notes and Folders Go Into the Other", kind == ClashKind.MERGE, "folderClash-merge", "tree.folder-clash.merge") { kind = ClashKind.MERGE }
                Option("Rename the Folder Moving", kind == ClashKind.RENAME_MOVING, "folderClash-renameMoving", "tree.folder-clash.rename-moving") { kind = ClashKind.RENAME_MOVING }
                if (kind == ClashKind.RENAME_MOVING) {
                    OutlinedTextField(moving, { moving = it }, Modifier.fillMaxWidth().testTag("folderClashMovingName").typedLength("confirm", "name", moving), singleLine = true, label = { Text("New Name for the Folder Moving") }, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
                }
                Option("Rename the Folder Already There", kind == ClashKind.RENAME_THERE, "folderClash-renameThere", "tree.folder-clash.rename-there") { kind = ClashKind.RENAME_THERE }
                if (kind == ClashKind.RENAME_THERE) {
                    OutlinedTextField(there, { there = it }, Modifier.fillMaxWidth().testTag("folderClashThereName").typedLength("confirm", "name", there), singleLine = true, label = { Text("New Name for the Folder Already There") }, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
                }
                problem?.let { Text(it, Modifier.padding(top = 8.dp).testTag("folderClashProblem"), color = MaterialTheme.colorScheme.error, style = MaterialTheme.roles.body) }
            }
        },
        confirm = {
            DialogButton(
                if (kind == ClashKind.MERGE) "Merge Folders" else "Rename and Move",
                event = "tree.folder-clash.submit",
                onClick = tracked.done {
                    onChoose(
                        when (kind) {
                            ClashKind.MERGE -> ClashChoice.Merge
                            ClashKind.RENAME_MOVING -> ClashChoice.RenameMoving(moving.trim())
                            ClashKind.RENAME_THERE -> ClashChoice.RenameThere(there.trim())
                        },
                    )
                },
                enabled = problem == null,
                modifier = Modifier.testTag("folderClashSubmit"),
            )
        },
        dismiss = { DialogButton("Cancel", event = "tree.folder-clash.cancel", onClick = onDismiss, modifier = Modifier.testTag("folderClashCancel")) },
    )
}

@Composable
private fun Option(label: String, selected: Boolean, tag: String, event: String, onPick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .selectable(selected = selected, role = Role.RadioButton, onClick = trackedClick(event, onPick))
            .padding(vertical = 6.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        Text(label, Modifier.padding(start = 8.dp), style = MaterialTheme.roles.rowLabel)
    }
}
