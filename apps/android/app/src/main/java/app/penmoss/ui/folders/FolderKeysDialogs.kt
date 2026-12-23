package app.penmoss.ui.folders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedToggle
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.MigrateFolderKeysReply
import app.penmoss.engine.attempt
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.KeyChip
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.roles

private val PREFIX_RE = Regex("^[A-Z][A-Z0-9]{0,9}$")
private val NOTE_KEY_RE = Regex("^([A-Z][A-Z0-9]{0,9})-([1-9][0-9]{0,7})$")

/** Configures or disables a folder's auto-incrementing sequential key counter. */
@Composable
fun FolderKeysDialog(
    folderName: String,
    currentPrefix: String?,
    currentFloor: Int,
    currentInherit: Boolean,
    busy: Boolean,
    onSave: (prefix: String?, floor: Int, inherit: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("folderKeys", open = true)
    var prefix by remember(currentPrefix) { mutableStateOf(currentPrefix.orEmpty()) }
    var floorText by remember(currentFloor) { mutableStateOf(currentFloor.toString()) }
    var inherit by remember(currentInherit) { mutableStateOf(currentInherit) }

    val cleanPrefix = prefix.trim().uppercase()
    val prefixValid = cleanPrefix.isNotEmpty() && PREFIX_RE.matches(cleanPrefix)
    val parsedFloor = floorText.trim().ifEmpty { "0" }.toIntOrNull()
    val floorValid = parsedFloor != null && parsedFloor >= 0
    val canSave = !busy && prefixValid && floorValid

    PenmossDialog(
        title = "Key Counter",
        onDismiss = onDismiss,
        busy = busy,
        clearOfKeyboard = true,
        modifier = Modifier.testTag("folderKeysDialog"),
        dismiss = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (currentPrefix != null) {
                    DialogButton(
                        label = "Turn Off",
                        event = "folder.keys.disable",
                        enabled = !busy,
                        onClick = {
                            tracked.done()
                            onSave(null, currentFloor, true)
                        },
                    )
                }
                DialogButton(
                    label = "Cancel",
                    event = "folder.keys.cancel",
                    enabled = !busy,
                    onClick = onDismiss,
                )
            }
        },
        confirm = {
            DialogButton(
                label = "Save Counter",
                event = "folder.keys.save",
                enabled = canSave,
                onClick = {
                    tracked.done()
                    onSave(cleanPrefix, parsedFloor ?: 0, inherit)
                },
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                "New notes created in “$folderName” receive sequential keys automatically (for example PEN-1, PEN-2).",
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedTextField(
                value = prefix,
                onValueChange = { prefix = it.uppercase() },
                label = { Text("Prefix") },
                placeholder = { Text("PEN") },
                singleLine = true,
                isError = cleanPrefix.isNotEmpty() && !prefixValid,
                supportingText = if (cleanPrefix.isNotEmpty() && !prefixValid) {
                    { Text("1–10 uppercase letters or digits, starting with a letter.") }
                } else {
                    null
                },
                modifier = Modifier.fillMaxWidth().testTag("folderKeyPrefixInput").typedLength("folderKeys", "name", prefix),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
            )
            OutlinedTextField(
                value = floorText,
                onValueChange = { floorText = it.filter(Char::isDigit) },
                label = { Text("Highest Issued Number (Floor)") },
                singleLine = true,
                isError = !floorValid,
                modifier = Modifier.fillMaxWidth().testTag("folderKeyFloorInput").typedLength("folderKeys", "other", floorText),
            )
            Row(
                Modifier
                    .fillMaxWidth()
                    .toggleable(
                        value = inherit,
                        role = Role.Checkbox,
                        onValueChange = trackedToggle("folder.keys.inherit") { inherit = it },
                    )
                    .padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Checkbox(checked = inherit, onCheckedChange = null)
                Text("Inherit Counter in Subfolders", style = MaterialTheme.roles.item)
            }
            if (canSave && parsedFloor != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        "Next key:",
                        style = MaterialTheme.roles.help,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    KeyChip("$cleanPrefix-${parsedFloor + 1}")
                }
            }
        }
    }
}

/** Dry-run preview and opt-in migration of legacy `<PREFIX>-<n>: <title>` titles in a folder. */
@Composable
fun MigrateKeysDialog(
    folderName: String,
    defaultPrefix: String?,
    preview: suspend (prefix: String?) -> MigrateFolderKeysReply,
    busy: Boolean,
    onApply: (prefix: String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("migrateKeys", open = true)
    var prefixInput by remember(defaultPrefix) { mutableStateOf(defaultPrefix.orEmpty()) }
    var plan by remember { mutableStateOf<MigrateFolderKeysReply?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    val cleanPrefix = prefixInput.trim().uppercase()
    val prefixValid = cleanPrefix.isEmpty() || PREFIX_RE.matches(cleanPrefix)
    val filterPrefix = cleanPrefix.takeIf { it.isNotEmpty() && prefixValid }

    LaunchedEffect(filterPrefix, prefixValid) {
        if (!prefixValid) {
            plan = null
            return@LaunchedEffect
        }
        error = null
        attempt { preview(filterPrefix) }
            .onSuccess { plan = it }
            .onFailure { error = it.message ?: "Could not preview migration." }
    }

    val items = plan?.items.orEmpty()
    val canApply = !busy && prefixValid && items.isNotEmpty()

    PenmossDialog(
        title = "Migrate Keys from Titles",
        onDismiss = onDismiss,
        busy = busy,
        clearOfKeyboard = true,
        modifier = Modifier.testTag("migrateKeysDialog"),
        dismiss = {
            DialogButton(
                label = "Cancel",
                event = "folder.migrate-keys.cancel",
                enabled = !busy,
                onClick = onDismiss,
            )
        },
        confirm = {
            DialogButton(
                label = if (busy) "Migrating…" else "Migrate ${items.size} Note${if (items.size == 1) "" else "s"}",
                event = "folder.migrate-keys.apply",
                enabled = canApply,
                onClick = {
                    tracked.done()
                    onApply(filterPrefix)
                },
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                "Extracts leading keys such as PEN-12: Fix Sync in “$folderName” into each note’s Key field.",
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedTextField(
                value = prefixInput,
                onValueChange = { prefixInput = it.uppercase() },
                label = { Text("Prefix Filter (Optional)") },
                placeholder = { Text("Auto-detect (e.g. PEN)") },
                singleLine = true,
                isError = !prefixValid,
                modifier = Modifier.fillMaxWidth().testTag("migrateKeyPrefixInput").typedLength("migrateKeys", "name", prefixInput),
            )
            if (error != null) {
                Text(error!!, style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.error)
            } else if (plan != null) {
                if (items.isEmpty()) {
                    Text(
                        "No unkeyed notes with matching title prefixes were found.",
                        style = MaterialTheme.roles.help,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            "${items.size} note${if (items.size == 1) "" else "s"} under ${plan!!.prefix} · Next:",
                            style = MaterialTheme.roles.help,
                        )
                        KeyChip("${plan!!.prefix}-${plan!!.floor + 1}")
                    }
                    LazyColumn(
                        Modifier.fillMaxWidth().heightIn(max = 220.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        items(items, key = { it.id }) { item ->
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                KeyChip(item.key)
                                Text(item.newTitle, style = MaterialTheme.roles.item, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Inline dialog to edit or clear a note's sequential key. */
@Composable
fun EditNoteKeyDialog(
    currentKey: String?,
    busy: Boolean,
    onSave: (String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val tracked = rememberTrackedDialog("noteKey", open = true)
    var draft by remember(currentKey) { mutableStateOf(currentKey.orEmpty()) }
    val clean = draft.trim().uppercase()
    val valid = clean.isEmpty() || NOTE_KEY_RE.matches(clean)

    PenmossDialog(
        title = "Edit Note Key",
        onDismiss = onDismiss,
        busy = busy,
        clearOfKeyboard = true,
        modifier = Modifier.testTag("editNoteKeyDialog"),
        dismiss = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (currentKey != null) {
                    DialogButton(
                        label = "Clear",
                        event = "note.info.key-clear",
                        enabled = !busy,
                        onClick = {
                            tracked.done()
                            onSave(null)
                        },
                    )
                }
                DialogButton(
                    label = "Cancel",
                    event = "note.info.key-cancel",
                    enabled = !busy,
                    onClick = onDismiss,
                )
            }
        },
        confirm = {
            DialogButton(
                label = "Save",
                event = "note.info.key-save",
                enabled = !busy && valid,
                onClick = {
                    tracked.done()
                    onSave(clean.takeIf { it.isNotEmpty() })
                },
            )
        },
    ) {
        OutlinedTextField(
            value = draft,
            onValueChange = { draft = it.uppercase() },
            label = { Text("Note Key") },
            placeholder = { Text("PEN-1") },
            singleLine = true,
            isError = !valid,
            textStyle = MaterialTheme.roles.body.copy(fontFamily = FontFamily.Monospace),
            supportingText = if (!valid) {
                { Text("Use PREFIX-NUMBER (for example PEN-42).") }
            } else {
                null
            },
            modifier = Modifier.fillMaxWidth().testTag("editNoteKeyInput").typedLength("noteKey", "name", draft),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
        )
    }
}
