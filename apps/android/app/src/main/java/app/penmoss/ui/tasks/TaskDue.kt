package app.penmoss.ui.tasks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.engine.api.DueChoice
import app.penmoss.engine.api.TaskItem
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.KindIcons
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.SheetTitle
import app.penmoss.ui.common.roles
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** A task's due date at its row's end (PEN-434), late or today marked; a calendar alone without one. */
@Composable
internal fun TaskDueButton(task: TaskItem, onClick: () -> Unit) {
    val colour = when {
        task.late -> MaterialTheme.colorScheme.error
        task.dueToday -> MaterialTheme.colorScheme.primary
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    val said = task.dueLabel?.let { "Due $it, “${task.shown}”" } ?: "Add Date to “${task.shown}”"
    Row(
        Modifier
            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
            .clickable(role = Role.Button, onClick = trackedClick("tasks.due", onClick))
            .semantics { contentDescription = said }
            .padding(horizontal = 12.dp)
            .testTag("taskDue-${task.noteId}-${task.index}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        Icon(KindIcons.of("calendar"), contentDescription = null, Modifier.size(18.dp), tint = colour)
        task.dueLabel?.let {
            Text(it, Modifier.clearAndSetSemantics {}, style = MaterialTheme.roles.meta, color = colour, maxLines = 1)
        }
    }
}

/**
 * A task's due date sheet: today, tomorrow and next week, any day in the calendar, and Remove Date,
 * as the due date menu on the Mac. [today] opens the calendar on the notebook's day.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TaskDueSheet(task: TaskItem, choices: List<DueChoice>, today: String, onPick: (String?) -> Unit, onDismiss: () -> Unit) {
    var picking by remember { mutableStateOf(false) }
    if (picking) {
        DueDayDialog(task.due ?: today, onPick = { onDismiss(); onPick(it) }, onDismiss = onDismiss)
        return
    }
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tracked = rememberTrackedDialog("taskDue")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        SheetTitle(task.shown)
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp).testTag("taskDueSheet")) {
            for (choice in choices) {
                SheetAction(
                    choice.title,
                    "taskDueChoice-${choice.date}",
                    "due.choice",
                    tracked.done { onDismiss(); onPick(choice.date) },
                    checked = choice.date == task.due,
                    detail = choice.detail,
                )
            }
            val other = task.due != null && choices.none { it.date == task.due }
            SheetAction(
                "Pick a Date…",
                "taskDuePick",
                "due.pick",
                tracked.done { picking = true },
                checked = other,
                detail = task.dueLabel.takeIf { other },
            )
            if (task.due != null) {
                SheetAction("Remove Date", "taskDueRemove", "due.remove", tracked.done { onDismiss(); onPick(null) }, checked = false)
            }
        }
    }
}

/** Pick a Date…: the system's calendar, open on [day]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DueDayDialog(day: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val start = runCatching { LocalDate.parse(day) }.getOrNull()
    val state = rememberDatePickerState(start?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli())
    val tracked = rememberTrackedDialog("taskDueDate")
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            DialogButton(
                "Set",
                event = "due.day",
                enabled = state.selectedDateMillis != null,
                onClick = tracked.done {
                    state.selectedDateMillis?.let { onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
                },
                modifier = Modifier.testTag("taskDueSet"),
            )
        },
        dismissButton = { DialogButton("Cancel", event = "due.cancel", onClick = onDismiss) },
    ) { DatePicker(state, Modifier.verticalScroll(rememberScrollState())) }
}
