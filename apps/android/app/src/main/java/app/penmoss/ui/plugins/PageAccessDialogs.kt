package app.penmoss.ui.plugins

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedToggle
import app.penmoss.engine.bridge.PageAccessEntry
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.roles

/** Where a page's answer holds, as the Mac says it of the Mac. */
private const val THIS_PAGE_HERE = "Only this page, and only on this phone."

/**
 * A page asks for what it was never answered (PEN-297 T7), as the Mac's prompt: what its
 * page.json asks, with Allow and Don't Allow as equal answers. Dismissed, it is Don't Allow.
 */
@Composable
internal fun PageAccessDialog(title: String, items: List<PageAccessEntry>, onAnswer: (Boolean) -> Unit) {
    val tracked = rememberTrackedDialog("pageAccess")
    PenmossDialog(
        title = "Allow ${title.ifBlank { "Untitled Page" }} To…",
        onDismiss = { onAnswer(false) },
        modifier = Modifier.testTag("pageAccess"),
        dismiss = {
            DialogButton(
                "Don’t Allow",
                event = "page.access.deny",
                onClick = tracked.done { onAnswer(false) },
                modifier = Modifier.testTag("pageAccessDeny"),
            )
        },
        confirm = {
            DialogButton(
                "Allow",
                event = "page.access.allow",
                onClick = tracked.done { onAnswer(true) },
                modifier = Modifier.testTag("pageAccessAllow"),
            )
        },
    ) {
        Column {
            for (item in items) {
                Text("• ${item.label}", Modifier.padding(start = 8.dp, top = 2.dp).testTag("pageAccessAsk"))
            }
            Text(
                THIS_PAGE_HERE,
                Modifier.padding(top = 8.dp),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** Page Permissions… (PEN-297 T7), as the Mac's: each thing the page asks, on or off here. */
@Composable
internal fun PagePermissionsDialog(items: List<PageAccessEntry>, onSave: (List<String>) -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("pagePermissions")
    var on by remember(items) { mutableStateOf(items.filter { it.on }.map { it.id }.toSet()) }
    PenmossDialog(
        title = "Page Permissions",
        onDismiss = onDismiss,
        modifier = Modifier.testTag("pagePermissions"),
        dismiss = { DialogButton("Cancel", event = "page.permissions.cancel", onClick = onDismiss) },
        confirm = {
            DialogButton(
                "Save",
                event = "page.permissions.save",
                enabled = items.isNotEmpty(),
                onClick = tracked.done {
                    onDismiss()
                    onSave(items.map { it.id }.filter { it in on })
                },
                modifier = Modifier.testTag("pagePermissionsSave"),
            )
        },
    ) {
        Column {
            if (items.isEmpty()) {
                Text(
                    "This page asks for nothing beyond its own files. A page asks in its page.json.",
                    Modifier.testTag("pagePermissionsNone"),
                )
            }
            for (item in items) {
                val checked = item.id in on
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .toggleable(
                            value = checked,
                            role = Role.Checkbox,
                            onValueChange = trackedToggle("page.permissions.toggle") { now -> on = if (now) on + item.id else on - item.id },
                        )
                        .testTag("pagePermission:${item.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = checked, onCheckedChange = null)
                    Text(item.label, Modifier.padding(start = 12.dp), style = MaterialTheme.roles.body)
                }
            }
            Text(
                THIS_PAGE_HERE,
                Modifier.padding(top = 8.dp),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
