package app.penmoss.ui.note

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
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
 * On a periodic note, the rows under the top bar (T40 P5, JR4), as the Mac's narrow bar has them
 * (A2040): a day's week between the previous and next day, with its full date on a line of its own;
 * a week between its neighbours, with its seven days on one line. Buttons rather than swipes, so
 * swiping never fights text selection. Every target names an explicit day, so the app never
 * computes a period.
 */
@Composable
internal fun PeriodNavRow(
    nav: FromEditor.PeriodicNavData,
    onOpenPeriodic: (PeriodKind, String) -> Unit,
    /** The days and weeks whose notes the phone holds (T40 P9, P5 review N4): they are marked. */
    marks: JournalMarks = JournalMarks(),
) {
    val kind = if (nav.kind == PeriodKind.DAILY) PeriodKind.DAILY else PeriodKind.WEEKLY
    // One column of its own: the rows stack wherever it is placed (a bare test host stacked them at the origin).
    Column(Modifier.fillMaxWidth().padding(bottom = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        val week = nav.week
        FixedWidthText {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(
                    onClick = trackedClick("journal.period-nav.previous") { onOpenPeriodic(kind, nav.prev.date) },
                    modifier = Modifier.testTag("periodPrev").semantics { contentDescription = nav.prev.full },
                    contentPadding = NEIGHBOUR_PADDING,
                ) { Text(nav.prev.label, maxLines = 1) }
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    if (week != null) {
                        WeekCell(week, held = week.period in marks.weeks) { onOpenPeriodic(PeriodKind.WEEKLY, week.date) }
                    } else {
                        PeriodLabel(nav.label)
                    }
                }
                TextButton(
                    onClick = trackedClick("journal.period-nav.next") { onOpenPeriodic(kind, nav.next.date) },
                    modifier = Modifier.testTag("periodNext").semantics { contentDescription = nav.next.full },
                    contentPadding = NEIGHBOUR_PADDING,
                ) { Text(nav.next.label, maxLines = 1) }
            }
        }
        if (week != null) PeriodLabel(nav.label, Modifier.padding(horizontal = 16.dp))
        nav.days?.let { days ->
            FixedWidthText {
                Row(
                    Modifier.widthIn(max = WEEK_MAX_WIDTH).fillMaxWidth().padding(horizontal = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    days.forEach { day ->
                        DayCell(day, held = day.period in marks.days, Modifier.weight(1f)) { onOpenPeriodic(PeriodKind.DAILY, day.date) }
                    }
                }
            }
        }
    }
}

/** Beside the period, its neighbours leave it the room on a narrow phone with large text. */
private val NEIGHBOUR_PADDING = PaddingValues(horizontal = 8.dp, vertical = 8.dp)

/** The widest a week's days spread, as on the Mac: on a tablet they stay a week, not seven far buttons. */
private val WEEK_MAX_WIDTH = 480.dp

@Composable
private fun PeriodLabel(label: String, modifier: Modifier = Modifier) {
    Text(label, modifier.testTag("periodLabel"), textAlign = TextAlign.Center, style = MaterialTheme.roles.item, maxLines = 2)
}

/** One of a week's seven days: its name over its number, and a dot when the phone holds its note. */
@Composable
private fun DayCell(day: FromEditor.NavTarget, held: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val tag = "periodDay-${day.date}"
    PeriodCell(day, held, tag, "journal.period-nav.day", modifier, onClick) {
        Column(Modifier.padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(day.label.replaceFirst(' ', '\n'), textAlign = TextAlign.Center, style = MaterialTheme.roles.meta, maxLines = 2)
            Box(Modifier.size(6.dp)) { if (held) HeldDot(tag) }
        }
    }
}

/** A day's week, on more lines where large text leaves too little room between the days beside it. */
@Composable
private fun WeekCell(week: FromEditor.NavTarget, held: Boolean, onClick: () -> Unit) {
    PeriodCell(week, held, "periodWeek", "journal.period-nav.week", Modifier, onClick) {
        Row(
            Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (held) HeldDot("periodWeek")
            Text(week.label, textAlign = TextAlign.Center, style = MaterialTheme.roles.item, maxLines = 3)
        }
    }
}

/**
 * A week or a day to open (T40 P5, JR4). One whose note the phone holds is marked as the web marks
 * it (`data-has-note`, P5 review N4): a dot, and "has a note" in its spoken name, in the
 * calendar's words (A454).
 */
@Composable
private fun PeriodCell(
    target: FromEditor.NavTarget,
    held: Boolean,
    tag: String,
    event: String,
    modifier: Modifier,
    onClick: () -> Unit,
    content: @Composable () -> Unit,
) {
    Surface(
        onClick = trackedClick(event, onClick),
        modifier = modifier.testTag(tag).semantics { contentDescription = if (held) "${target.full}, has a note" else target.full },
        color = Color.Transparent,
        shape = MaterialTheme.shapes.small,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        content = content,
    )
}

@Composable
private fun HeldDot(tag: String) {
    Box(Modifier.size(6.dp).background(MaterialTheme.colorScheme.primary, CircleShape).testTag("$tag-held"))
}
