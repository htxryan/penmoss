package app.penmoss.ui.note

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PlainTooltip
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TooltipAnchorPosition
import androidx.compose.material3.TooltipBox
import androidx.compose.material3.TooltipDefaults
import androidx.compose.material3.rememberTooltipState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.editor.NoteEditorController
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.IconButton
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.SettingsIcons

// What the note's screen says above the note: its sync state, pictures that failed and a copy.
/** The note's sync icon (PL10, A429): what it shows is said in its content description. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun NoteSyncIcon(sync: NoteSync, onClick: () -> Unit) {
    val icon = when (sync.state) {
        NoteSyncState.SYNCED -> SettingsIcons.CloudDone
        NoteSyncState.SYNCING -> SettingsIcons.CloudSync
        NoteSyncState.WAITING -> SettingsIcons.CloudUpload
        NoteSyncState.OFFLINE -> SettingsIcons.CloudOff
        NoteSyncState.FAILING, NoteSyncState.PICTURES_FAILED -> SettingsIcons.CloudAlert
    }
    val alarming = sync.state == NoteSyncState.FAILING || sync.state == NoteSyncState.PICTURES_FAILED
    // The save status in words on a long press (T40 P8, NT24): the web's status bar says it.
    TooltipBox(
        positionProvider = TooltipDefaults.rememberTooltipPositionProvider(TooltipAnchorPosition.Below),
        tooltip = { PlainTooltip { Text(sync.label, Modifier.testTag("noteSyncTooltip")) } },
        state = rememberTooltipState(),
    ) {
        IconButton(onClick = trackedClick("note.status.save-status", onClick), modifier = Modifier.testTag("noteSync")) {
            Icon(
                icon,
                contentDescription = "Sync: ${sync.label}",
                tint = if (alarming) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** What the sync icon means, with a way to the notebook's Sync tab, and Retry for failed pictures (PL10, AC8). */
@Composable
internal fun NoteSyncExplanation(sync: NoteSync, onSyncStorage: () -> Unit, onRetryPictures: () -> Unit, onDismiss: () -> Unit) {
    val failed = sync.state == NoteSyncState.PICTURES_FAILED
    val tracked = rememberTrackedDialog("noteSync")
    PenmossDialog(
        title = sync.label,
        onDismiss = onDismiss,
        confirm = {
            if (failed) {
                DialogButton("Retry", event = "note.status.retry-pictures", onClick = tracked.done {
                    onDismiss()
                    onRetryPictures()
                }, modifier = Modifier.testTag("retryNotePictures"))
            } else {
                DialogButton("OK", event = "dialog.close", onClick = onDismiss)
            }
        },
        dismiss = {
            DialogButton("Notebook Sync", event = "note.status.notebook-sync", onClick = tracked.done {
                onDismiss()
                onSyncStorage()
            }, modifier = Modifier.testTag("openSyncStorage"))
        },
    ) {
        Text(sync.explanation, Modifier.testTag("noteSyncExplanation"))
    }
}

/**
 * Says so when one more of this note's pictures fails for good (AC8, A428), with Retry. [failed]
 * is null until Room has answered: the first count is where it starts, so a note opened with a
 * picture already failed says nothing (its sync icon does).
 */
@Composable
internal fun PicturesFailedNotice(failed: Int?, snackbar: SnackbarHostState, onRetry: () -> Unit) {
    val before = remember { intArrayOf(-1) }
    LaunchedEffect(failed) {
        failed ?: return@LaunchedEffect
        val grew = before[0] >= 0 && failed > before[0]
        before[0] = failed
        if (!grew) return@LaunchedEffect
        val shown = snackbar.showSnackbar(
            "A picture in this note could not be uploaded, so other devices show it as missing.",
            actionLabel = "Retry",
            duration = SnackbarDuration.Long,
        )
        if (shown == SnackbarResult.ActionPerformed) onRetry()
    }
}

/**
 * This note's own edits are kept in a conflict copy (T40 P3a, NT21, A434), as the web's note says
 * since T39 (A525): what happened, **Open the copy** and **Dismiss**, until dismissed or the note
 * is left. The server's copy changed under this phone's edits (a restore, most often), so what
 * the phone had that it lacks is in the copy.
 */
@Composable
internal fun CopyNotice(copyTitle: String, onOpen: () -> Unit, onDismiss: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.fillMaxWidth().testTag("copyNotice")) {
        Column(Modifier.padding(start = 16.dp, end = 8.dp, top = 10.dp)) {
            Text(
                "This note was restored or replaced in its notebook. What this phone had that it lacks is kept in a conflict copy, “$copyTitle”.",
                style = MaterialTheme.roles.body,
                color = MaterialTheme.colorScheme.onSecondaryContainer,
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = trackedClick("note.copy-notice.dismiss", onDismiss), modifier = Modifier.testTag("dismissCopyNotice")) { Text("Dismiss") }
                TextButton(onClick = trackedClick("note.copy-notice.open", onOpen), modifier = Modifier.testTag("openCopy")) { Text("Open the Copy") }
            }
        }
    }
}

/** What to tell Ryan when a tag change was not sent (T38 review). */
internal fun tagRefused(change: NoteEditorController.TagChange): String? = when (change) {
    NoteEditorController.TagChange.SENT -> null
    NoteEditorController.TagChange.OPENING -> "Still opening the note. Try again in a moment."
    NoteEditorController.TagChange.READ_ONLY -> "This note can’t be changed here."
}
