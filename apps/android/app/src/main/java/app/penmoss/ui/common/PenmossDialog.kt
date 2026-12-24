@file:Suppress("ForbiddenImport") // The one place Material's dialog is imported: to be the app's.

package app.penmoss.ui.common

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialogDefaults
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.layout.MultiContentMeasurePolicy
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import app.penmoss.analytics.trackedClick
import app.penmoss.capture.SHORT_SCREEN_DP

/**
 * The app's dialog (PEN-230): every dialog with a title and answers is one of these, never a raw
 * `AlertDialog` (`PenmossDialogTest`). Its [title] is a string, in Title Case
 * (`DialogTitleCaseTest`); its [content] is in the body role; its answers are [DialogButton]s,
 * [confirm] last and [dismiss] before it, as Material lays them out. The caller tracks it by name
 * (`rememberTrackedDialog`, checked by `ControlScan`) and calls `done` on the answer that
 * finishes it.
 *
 * It fits the window however short (A2058): on a phone on its side, with large text or above the
 * keyboard its [content] scrolls and its answers stay in reach ([DialogPolicy]), so a list inside
 * it has a `heightIn(max)`. While [busy] (an answer at work), a tap outside or Back leaves it open.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PenmossDialog(
    title: String,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    busy: Boolean = false,
    shape: Shape = AlertDialogDefaults.shape,
    dismiss: (@Composable () -> Unit)? = null,
    confirm: @Composable () -> Unit = {},
    content: @Composable () -> Unit,
) {
    // Wider in a window that is short whatever the keyboard does: there is room beside it, not under it.
    val width = if (LocalConfiguration.current.screenHeightDp < SHORT_SCREEN_DP) WIDE else WIDTH
    // untracked: each caller tracks its own dialog by name
    BasicAlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        modifier = modifier.windowInsetsPadding(WindowInsets.safeDrawing).padding(horizontal = SIDE).widthIn(max = width),
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Surface(shape = shape, color = AlertDialogDefaults.containerColor, tonalElevation = AlertDialogDefaults.TonalElevation) {
            Layout(
                contents = listOf(
                    { Text(title, color = AlertDialogDefaults.titleContentColor, style = MaterialTheme.roles.dialogTitle) },
                    {
                        CompositionLocalProvider(LocalContentColor provides AlertDialogDefaults.textContentColor) {
                            Box(Modifier.verticalScroll(rememberScrollState())) { ProvideTextStyle(MaterialTheme.roles.body, content) }
                        }
                    },
                    {
                        dismiss?.invoke()
                        confirm()
                    },
                ),
                measurePolicy = DialogPolicy,
            )
        }
    }
}

/** A dialog's width, as Android gives its own; on a phone on its side, Material's widest. */
private val WIDTH = 320.dp
private val WIDE = 560.dp

/** The least between a dialog and the window's sides. */
private val SIDE = 16.dp

/** A dialog's edge, as Material's. */
private val EDGE = 24.dp

/** Between the title and the body. */
private val TITLE_GAP = 16.dp

/** Between two lines of answers. */
private val LINE_GAP = 12.dp

/** Between two answers side by side, and under the body of a dialog laid out tight. */
private val ANSWER_GAP = 8.dp

/** With less than this for its body, about a field and its label, a dialog is laid out tight. */
private val BODY_ROOM = 96.dp

/**
 * A [PenmossDialog]'s layout: Material's, with the title, the body and the answers one under the
 * other; or, with no room left for the body that way (a phone on its side with the keyboard up),
 * the answers beside the title and the body under both. It is one layout measured two ways, not
 * two, so the keyboard opening never loses the field that opened it.
 */
private object DialogPolicy : MultiContentMeasurePolicy {
    override fun MeasureScope.measure(measurables: List<List<Measurable>>, constraints: Constraints): MeasureResult {
        val (titles, bodies, buttons) = measurables
        val title = titles.single()
        val edge = EDGE.roundToPx()
        val gap = ANSWER_GAP.roundToPx()
        val inner = (constraints.maxWidth - 2 * edge).coerceAtLeast(0)
        val answers = Answers(buttons.map { it.measure(Constraints(maxWidth = inner)) }, inner, gap, LINE_GAP.roundToPx())

        val above = title.maxIntrinsicHeight(inner) + TITLE_GAP.roundToPx()
        val below = if (answers.height > 0) edge + answers.height else 0
        val room = constraints.maxHeight - 2 * edge - above - below
        val beside = (inner - answers.width - edge).coerceAtLeast(0)
        // No edge above: an answer's own touch area leaves enough. About 70dp of the 125 there are goes to the body.
        val head = maxOf(title.maxIntrinsicHeight(beside), answers.height)
        val tightRoom = constraints.maxHeight - head - gap
        val tight = answers.width > 0 && room < BODY_ROOM.roundToPx() && tightRoom > room

        val heading = title.measure(Constraints(maxWidth = if (tight) beside else inner))
        val body = bodies.single().measure(Constraints(maxWidth = inner, maxHeight = (if (tight) tightRoom else room).coerceAtLeast(0)))
        val top = if (tight) heading.width + edge + answers.width else maxOf(heading.width, answers.width)
        val width = constraints.constrainWidth(maxOf(top, body.width) + 2 * edge)
        val height = constraints.constrainHeight(if (tight) head + body.height + gap else 2 * edge + above + body.height + below)
        return layout(width, height) {
            if (tight) {
                heading.placeRelative(edge, (head - heading.height) / 2)
                body.placeRelative(edge, head)
                answers.place(this, width - edge, (head - answers.height) / 2)
            } else {
                heading.placeRelative(edge, edge)
                body.placeRelative(edge, edge + above)
                answers.place(this, width - edge, height - edge - answers.height)
            }
        }
    }
}

/** A dialog's answers: side by side while they fit in [room], or the last of them on top. */
private class Answers(buttons: List<Placeable>, room: Int, private val gap: Int, private val lineGap: Int) {
    private val lines: List<List<Placeable>> = buildList {
        for (button in buttons) {
            val line = firstOrNull()
            if (line != null && widthOf(line) + gap + button.width <= room) set(0, line + button) else add(0, listOf(button))
        }
    }
    val width = lines.maxOfOrNull(::widthOf) ?: 0
    val height = lines.sumOf(::heightOf) + lineGap * (lines.size - 1).coerceAtLeast(0)

    private fun widthOf(line: List<Placeable>) = line.sumOf { it.width } + gap * (line.size - 1)

    private fun heightOf(line: List<Placeable>) = line.maxOf { it.height }

    /** Places them against [end], their top at [top]. */
    fun place(scope: Placeable.PlacementScope, end: Int, top: Int) = with(scope) {
        var y = top
        for (line in lines) {
            var x = end - widthOf(line)
            for (button in line) {
                button.placeRelative(x, y)
                x += button.width + gap
            }
            y += heightOf(line) + lineGap
        }
    }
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
