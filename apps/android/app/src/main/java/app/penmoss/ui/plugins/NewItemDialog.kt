package app.penmoss.ui.plugins

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.ui.text.input.KeyboardCapitalization
import app.penmoss.ui.common.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.NotebookApi
import app.penmoss.engine.api.PluginKindSummary
import app.penmoss.engine.api.CommentTarget
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.roles
import app.penmoss.ui.note.SendToDialog
import app.penmoss.ui.note.SendToModel

/** What New <Kind>… makes: its name, and what it should be and who builds it (A1874). */
data class NewItemChoice(val title: String, val describe: String, val target: CommentTarget?)

/** The longest description New <Kind>… takes, as the Mac's. */
private const val MAX_DESCRIBE = 4000

/**
 * New Page… (PEN-297 T6), and New <Kind>… for any plugin's kind, as the Mac's dialog: a name,
 * and for a kind agents can build, what it should be in your own words and the agent session to
 * send it to (A1874). The page is made blank; what you described goes on it as a comment sent
 * to that session, which builds it.
 */
@Composable
fun NewItemDialog(
    kind: PluginKindSummary,
    /** Where it goes, as the Mac says it: the folder's path, or the notebook's top level. */
    goesIn: String,
    sessions: NotebookApi,
    onDismiss: () -> Unit,
    onCreate: (NewItemChoice) -> Unit,
) {
    val own = kind.kind == PAGES_KIND
    val dialog = if (own) "newPage" else "newItem"
    val tracked = rememberTrackedDialog(dialog)
    var name by remember { mutableStateOf("") }
    var describe by remember { mutableStateOf("") }
    var target by remember { mutableStateOf<CommentTarget?>(null) }
    var picking by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val sendTo = remember { SendToModel(sessions, scope) }
    val sendToUi by sendTo.ui.collectAsStateWithLifecycle()
    val noun = kind.name.lowercase()
    PenmossDialog(
        title = "New ${kind.name}",
        onDismiss = onDismiss,
        clearOfKeyboard = true,
        modifier = Modifier.testTag("newItemDialog"),
        confirm = {
            DialogButton(
                "Create ${kind.name}",
                event = if (own) "page.new.create" else "plugin.new-item.create",
                onClick = tracked.done {
                    onDismiss()
                    onCreate(NewItemChoice(name.trim(), describe.trim(), target))
                },
                modifier = Modifier.testTag("newItemCreate"),
            )
        },
        dismiss = { DialogButton("Cancel", event = if (own) "page.new.cancel" else "plugin.new-item.cancel", onClick = onDismiss) },
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it.replace("\n", " ").take(200) },
                label = { Text("Name") },
                placeholder = { Text("Untitled ${kind.name}") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                modifier = Modifier.fillMaxWidth().testTag("newItemName").typedLength(if (own) "newPage" else "newItem", "name", name),
            )
            if (kind.describable) {
                OutlinedTextField(
                    value = describe,
                    onValueChange = { describe = it.take(MAX_DESCRIBE) },
                    label = { Text("Describe It") },
                    placeholder = {
                        Text(
                            if (own) "A five-day weather forecast for Austin, or a reading list from my Books base"
                            else "What this $noun should be",
                        )
                    },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 112.dp).testTag("newItemDescribe")
                        .typedLength(if (own) "newPage" else "newItem", "describe", describe),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                TextButton(
                    onClick = trackedClick("comments.send-to") {
                        sendTo.load()
                        picking = true
                    },
                    modifier = Modifier.testTag("newItemSendTo"),
                ) {
                    Text(target?.let { "Send to ${it.label}" } ?: "Send To…", maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            Text(
                "In $goesIn." +
                    if (kind.describable) " Leave it empty for a blank $noun, or describe it and send it to an agent to build." else "",
                style = MaterialTheme.roles.help,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("newItemWhere"),
            )
        }
    }
    if (picking) {
        SendToDialog(
            ui = sendToUi,
            current = target,
            sent = false,
            now = System.currentTimeMillis(),
            onRetry = sendTo::load,
            onPick = { picked ->
                picking = false
                target = picked
            },
            onDismiss = { picking = false },
        )
    }
}
