@file:Suppress("ForbiddenImport") // The one place Material's dialog is imported: to be the app's.

package app.penmoss.ui.common

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AlertDialogDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.window.DialogProperties
import app.penmoss.analytics.trackedClick

/**
 * The app's dialog (PEN-230): every dialog with a title and answers is one of these, never a raw
 * `AlertDialog` (`PenmossDialogTest`). Its [title] is a string, in Title Case
 * (`DialogTitleCaseTest`); its [content] is in the body role; its answers are [DialogButton]s,
 * [confirm] last and [dismiss] before it, as Material lays them out. The caller tracks it by name
 * (`rememberTrackedDialog`, checked by `ControlScan`) and calls `done` on the answer that
 * finishes it.
 *
 * While [busy] (an answer at work), a tap outside or Back leaves it open. [clearOfKeyboard] keeps
 * it above the keyboard, its body scrolling, for a dialog that is typed into while its answers
 * must stay in reach.
 */
@Composable
fun PenmossDialog(
    title: String,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    busy: Boolean = false,
    clearOfKeyboard: Boolean = false,
    shape: Shape = AlertDialogDefaults.shape,
    dismiss: (@Composable () -> Unit)? = null,
    confirm: @Composable () -> Unit = {},
    content: @Composable () -> Unit,
) {
    // untracked: each caller tracks its own dialog by name
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        confirmButton = confirm,
        modifier = if (clearOfKeyboard) modifier.windowInsetsPadding(WindowInsets.safeDrawing) else modifier,
        dismissButton = dismiss,
        title = { Text(title) },
        text = { ProvideTextStyle(MaterialTheme.roles.body, content) },
        shape = shape,
        properties = if (clearOfKeyboard) DialogProperties(decorFitsSystemWindows = false) else DialogProperties(),
    )
}

/**
 * One of a [PenmossDialog]'s answers: [label], counted as [event] when pressed. A [destructive]
 * answer (a delete, a discard, a forget, a reset) is in the error colour while it is [enabled].
 */
@Composable
fun DialogButton(
    label: String,
    event: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    destructive: Boolean = false,
) {
    TextButton(onClick = trackedClick(event, onClick), modifier = modifier, enabled = enabled) {
        Text(label, color = if (destructive && enabled) MaterialTheme.colorScheme.error else Color.Unspecified)
    }
}
