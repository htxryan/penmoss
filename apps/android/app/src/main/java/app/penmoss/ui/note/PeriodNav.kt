package app.penmoss.ui.note

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AssistChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.trackedClick
import app.penmoss.editor.PeriodicNoteRequest
import app.penmoss.engine.bridge.FromEditor
import app.penmoss.engine.bridge.PeriodKind
import app.penmoss.ui.common.FixedWidthText
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.journal.JournalMarks

// A daily or weekly note's row: the period, and the days or weeks either side.
/** What a periodic screen makes: "Today", "This week", or the explicit day (T40 P5). */
internal fun periodicTitle(periodic: PeriodicNoteRequest?): String {
    if (periodic == null) return ""
    if (periodic.day != null) return periodic.day
    return if (periodic.kind == PeriodKind.DAILY) "Today" else "This Week"
}

/**
 * On a periodic note, the row under the top bar (T40 P5, JR4): the previous and next period,
 * the period's name, and the week (or the week's seven days), as the web shows them. Buttons
 * rather than swipes, so swiping never fights text selection. Every target names an explicit
 * day, so the app never computes a period.
 */
@Composable
internal fun PeriodNavRow(
    nav: FromEditor.PeriodicNavData,
    onOpenPeriodic: (PeriodKind, String) -> Unit,
    /** The days and weeks whose notes the phone holds (T40 P9, P5 review N4): their chips are marked. */
    marks: JournalMarks = JournalMarks(),
) {
    val kind = if (nav.kind == PeriodKind.DAILY) PeriodKind.DAILY else PeriodKind.WEEKLY
    // One column of its own: the two rows stack wherever the row is placed, so the chips never
    // sit over the previous and next buttons (a bare test host stacked them at the origin).
    Column(Modifier.fillMaxWidth()) {
        FixedWidthText {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(
                    onClick = trackedClick("journal.period-nav.previous") { onOpenPeriodic(kind, nav.prev.date) },
                    modifier = Modifier.testTag("periodPrev").semantics { contentDescription = nav.prev.full },
                ) { Text(nav.prev.label, maxLines = 1) }
                Text(
                    nav.label,
                    Modifier.weight(1f).testTag("periodLabel"),
                    textAlign = TextAlign.Center,
                    style = MaterialTheme.roles.item,
                    maxLines = 2,
                )
                TextButton(
                    onClick = trackedClick("journal.period-nav.next") { onOpenPeriodic(kind, nav.next.date) },
                    modifier = Modifier.testTag("periodNext").semantics { contentDescription = nav.next.full },
                ) { Text(nav.next.label, maxLines = 1) }
            }
        }
        val week = nav.week
        val days = nav.days
        if (week != null || days != null) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (week != null) {
                    PeriodChip(week, held = week.period in marks.weeks, tag = "periodWeek", event = "journal.period-nav.week") {
                        onOpenPeriodic(PeriodKind.WEEKLY, week.date)
                    }
                }
                days?.forEach { day ->
                    PeriodChip(day, held = day.period in marks.days, tag = "periodDay-${day.date}", event = "journal.period-nav.day") {
                        onOpenPeriodic(PeriodKind.DAILY, day.date)
                    }
                }
            }
        }
    }
}

/**
 * A Week or day chip of the period row (T40 P5, JR4). One whose note the phone holds is marked
 * as the web marks it (`data-has-note`, P5 review N4): a dot before its label, and "has a note"
 * in its spoken name, in the calendar's words (A454).
 */
@Composable
internal fun PeriodChip(target: FromEditor.NavTarget, held: Boolean, tag: String, event: String, onClick: () -> Unit) {
    AssistChip(
        onClick = trackedClick(event, onClick),
        label = { Text(target.label, maxLines = 1) },
        leadingIcon = if (held) {
            {
                Box(
                    Modifier.size(6.dp).background(MaterialTheme.colorScheme.primary, CircleShape).testTag("$tag-held"),
                )
            }
        } else {
            null
        },
        modifier = Modifier.testTag(tag).semantics {
            contentDescription = if (held) "${target.full}, has a note" else target.full
        },
    )
}
