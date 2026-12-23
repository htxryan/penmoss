package app.penmoss.ui.settings

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.penmoss.ai.AiDescriptionCopy
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.counted

/** How many notes Describe Notes Now would send: being counted, counted, or not to be had. */
internal sealed interface NotesToDescribe {
    data object Counting : NotesToDescribe
    data class Counted(val count: Int) : NotesToDescribe
    data object Unknown : NotesToDescribe
}

/** What the dialog says: core's words, as the Mac's, or that there is no provider to send to. */
internal fun describeNotesBody(notes: NotesToDescribe, ready: Boolean): String = when {
    !ready -> "No AI provider on this phone. Set one up in Settings → AI Descriptions."
    notes is NotesToDescribe.Counted -> AiDescriptionCopy.describeNotesWords(notes.count)
    notes is NotesToDescribe.Counting -> AiDescriptionCopy.text("describeAll.counting")
    else -> "Couldn’t count the notes. Try again once the notebook is open."
}

/**
 * Describe Notes Now asks first (PEN-161), as the Mac's: how many notes have no description, and
 * that each goes to the AI provider. For a folder or a notebook by its [name], or every notebook's
 * notes with none. The phone then describes them in the background, so nothing here waits.
 */
@Composable
fun DescribeNotesDialog(name: String?, ready: Boolean, count: suspend () -> Int?, onStart: () -> Unit, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("confirm")
    val notes by produceState<NotesToDescribe>(NotesToDescribe.Counting, ready) {
        if (ready) value = count()?.let { NotesToDescribe.Counted(it) } ?: NotesToDescribe.Unknown
    }
    val going = (notes as? NotesToDescribe.Counted)?.count ?: 0
    PenmossDialog(
        onDismiss = onDismiss,
        title = if (name == null) "Describe All Notes?" else "Describe Notes in “$name”?",
        confirm = {
            DialogButton(
                if (going > 0) "Describe ${counted(going, "Note")}" else "Describe",
                event = "describe-all.start",
                onClick = tracked.done(onStart),
                enabled = going > 0,
                modifier = Modifier.testTag("describeNotesStart"),
            )
        },
        dismiss = { DialogButton("Cancel", event = "describe-all.stop", onClick = onDismiss) },
    ) {
        Text(describeNotesBody(notes, ready), Modifier.testTag("describeNotesCount"))
    }
}
